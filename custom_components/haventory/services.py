"""The ``haventory.*`` services.

Each write is a schema plus the name of the ``ops.py`` op it runs, shared with the WebSocket
command, and answers ``{"item": …}`` / ``{"location": …}``. ``item_find`` is the one read. Concrete
types let the Actions form refuse a wrong type early.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Coroutine
from datetime import date
from typing import Any

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse

from . import ops
from .const import DOMAIN
from .exceptions import DOMAIN_ERRORS, log_refusal
from .logs import context_logger
from .models import Item
from .query import Sort
from .runtime import loaded_runtime
from .serialization import area_names, effective_area_id_for_item
from .text import normalize_text_for_sort

LOGGER = context_logger(__name__)


def _date_as_text(value: Any) -> Any:
    """A YAML automation's unquoted ``2027-01-15`` arrives as a date; the ops take ISO text."""

    return value.isoformat() if isinstance(value, date) else value


def _whole_as_int(value: Any) -> Any:
    """An `input_number` holding three gives an automation ``3.0``; the ops take an int."""

    return int(value) if isinstance(value, float) and value.is_integer() else value


def _plain_entry(entry: dict[Any, Any]) -> dict[Any, Any]:
    """An entry of a list, or the interval inside it, with its dates and counts made plain."""

    return {
        key: _plain_entry(value) if isinstance(value, dict) else _whole_as_int(_date_as_text(value))
        for key, value in entry.items()
    }


_WHOLE = vol.All(_whole_as_int, int)
_DATE = vol.All(_date_as_text, vol.Any(str, None))
_ENTRY = vol.All(dict, _plain_entry)
_ENTRIES = vol.Any([_ENTRY], None)
_SCALAR = vol.All(_date_as_text, vol.Any(str, int, float, bool))

# Permissive inside on purpose: the `parse_*` readers name what is wrong with an entry.
_FUNCTION_LISTS: dict[Any, Any] = {
    vol.Optional("checkouts"): _ENTRIES,
    vol.Optional("inspections"): _ENTRIES,
    vol.Optional("reminders"): _ENTRIES,
}

# Separate from `ws.py`'s schemas on purpose: these type each field for HA's
# service form. `test_both_surfaces_take_every_item_write_field` keeps them in step.
SCHEMA_ITEM_CREATE = vol.Schema(
    {
        vol.Required("name"): str,
        vol.Optional("description"): vol.Any(str, None),
        vol.Optional("quantity", default=1): _WHOLE,
        vol.Optional("status"): str,
        **_FUNCTION_LISTS,
        vol.Optional("checked_out"): bool,
        vol.Optional("due_date"): vol.All(_date_as_text, str),
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("inspection_date"): vol.All(_date_as_text, str),
        vol.Optional("inspection_note"): vol.Any(str, None),
        # Permissive on purpose: `validate_reminder_rules` names what is wrong.
        vol.Optional("reminder_date"): _DATE,
        vol.Optional("reminder_interval"): vol.Any(_ENTRY, None),
        vol.Optional("reminder_note"): vol.Any(str, None),
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("tags", default=[]): [str],
        vol.Optional("category"): vol.Any(str, None),
        vol.Optional("low_stock_threshold"): vol.Any(_WHOLE, None),
        vol.Optional("custom_fields", default={}): {str: _SCALAR},
        vol.Optional("related_ids"): [str],
    }
)

SCHEMA_ITEM_UPDATE = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("expected_version"): _WHOLE,
        vol.Optional("name"): str,
        vol.Optional("description"): vol.Any(str, None),
        vol.Optional("quantity"): _WHOLE,
        vol.Optional("status"): str,
        **_FUNCTION_LISTS,
        vol.Optional("checked_out"): bool,
        vol.Optional("due_date"): _DATE,
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("inspection_date"): _DATE,
        vol.Optional("inspection_note"): vol.Any(str, None),
        vol.Optional("reminder_date"): _DATE,
        vol.Optional("reminder_interval"): vol.Any(_ENTRY, None),
        vol.Optional("reminder_note"): vol.Any(str, None),
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("tags"): vol.Any([str], None),
        vol.Optional("category"): vol.Any(str, None),
        vol.Optional("low_stock_threshold"): vol.Any(_WHOLE, None),
        vol.Optional("custom_fields_set"): {str: _SCALAR},
        vol.Optional("custom_fields_unset"): [str],
        vol.Optional("related_add"): [str],
        vol.Optional("related_remove"): [str],
    }
)

SCHEMA_ITEM_DELETE = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("contents"): str,
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_ITEM_MOVE = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_ITEM_ADJUST_QTY = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Required("delta"): _WHOLE,
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_ITEM_SET_QTY = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Required("quantity"): _WHOLE,
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_ITEM_CHECK_OUT = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("quantity"): _WHOLE,
        vol.Optional("due_date"): _DATE,
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_ITEM_CHECK_IN = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("checkout_id"): str,
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_REMINDER_BUMP = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("reminder_id"): str,
        vol.Optional("expected_version"): _WHOLE,
    }
)

SCHEMA_LOCATION_CREATE = vol.Schema(
    {
        vol.Required("name"): str,
        vol.Optional("parent_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
    }
)

SCHEMA_LOCATION_UPDATE = vol.Schema(
    {
        vol.Required("location_id"): str,
        vol.Optional("name"): str,
        vol.Optional("parent_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
    }
)

SCHEMA_LOCATION_DELETE = vol.Schema({vol.Required("location_id"): str})

# A blank query would match the whole inventory.
SCHEMA_ITEM_FIND = vol.Schema(
    {
        vol.Required("query"): vol.All(str, vol.Strip, vol.Length(min=1)),
        vol.Optional("limit", default=5): vol.All(_WHOLE, vol.Range(min=1, max=50)),
    }
)


#: What each service's refusal names in its log line. `item_name` and
#: `location_name` read the call's `name`, a reserved `LogRecord` key.
_CONTEXT_FIELDS: dict[str, tuple[str, ...]] = {
    "item_create": ("item_name",),
    "item_update": ("item_id",),
    "item_delete": ("item_id",),
    "item_move": ("item_id", "location_id", "area_id", "container_id"),
    "item_adjust_quantity": ("item_id", "delta"),
    "item_set_quantity": ("item_id", "quantity"),
    "item_check_out": ("item_id", "quantity", "due_date"),
    "item_check_in": ("item_id", "checkout_id"),
    "reminder_bump": ("item_id", "reminder_id"),
    "location_create": ("location_name",),
    "location_update": ("location_id",),
    "location_delete": ("location_id",),
}

_DATA_KEY = {"item_name": "name", "location_name": "name"}


def _context(name: str, data: dict[str, Any]) -> dict[str, Any]:
    """The refused call's fields, with `name` logged as `item_name` / `location_name`."""

    fields = ((field, _DATA_KEY.get(field, field)) for field in _CONTEXT_FIELDS[name])
    return {field: data[key] for field, key in fields if key in data}


# The writes, in registration order. `reminder_bump` is separate because it computes where the
# series goes next.
SERVICES: dict[str, vol.Schema] = {
    "item_create": SCHEMA_ITEM_CREATE,
    "item_update": SCHEMA_ITEM_UPDATE,
    "item_delete": SCHEMA_ITEM_DELETE,
    "item_move": SCHEMA_ITEM_MOVE,
    "item_adjust_quantity": SCHEMA_ITEM_ADJUST_QTY,
    "item_set_quantity": SCHEMA_ITEM_SET_QTY,
    "item_check_out": SCHEMA_ITEM_CHECK_OUT,
    "item_check_in": SCHEMA_ITEM_CHECK_IN,
    "reminder_bump": SCHEMA_REMINDER_BUMP,
    "location_create": SCHEMA_LOCATION_CREATE,
    "location_update": SCHEMA_LOCATION_UPDATE,
    "location_delete": SCHEMA_LOCATION_DELETE,
}


def _handler(
    hass: HomeAssistant, name: str
) -> Callable[[ServiceCall], Coroutine[Any, Any, dict[str, Any]]]:
    """The handler for service ``name``.

    Must be a coroutine function: ``HassJob`` runs anything else in the executor, so the coroutine
    would be returned unawaited and the write would never happen.
    """

    async def _handle(call: ServiceCall) -> dict[str, Any]:
        data = dict(call.data)
        try:
            written = await ops.commit(hass, name, data)
            # The whole entity, so the next call has its `version`. Copied because outside code may
            # mutate it and nested values are shared with the store.
            return {written.noun: copy.deepcopy(written.entity)}
        except DOMAIN_ERRORS as exc:
            log_refusal(LOGGER, exc, {"op": name, **_context(name, data)})
            raise

    return _handle


def _found_item(item: Item, *, area: str | None) -> dict[str, Any]:
    """What a sentence about an item needs, and no more: a language model may be reading."""

    return {
        "item_id": str(item.id),
        "name": item.name,
        "quantity": item.quantity,
        "checked_out_quantity": item.quantity_out,
        "location_path": item.location_path.display_path or None,
        "container_path": " / ".join(ref.name for ref in item.container_path) or None,
        "area": area,
    }


def _find_items(hass: HomeAssistant, *, query: str, limit: int) -> dict[str, Any]:
    """The items a search for ``query`` finds, those with it in their name first."""

    by_name: Sort = {"field": "name", "order": "asc"}
    found = loaded_runtime(hass).repository.list_items(flt={"q": query}, sort=by_name)["items"]
    wanted = normalize_text_for_sort(query)
    found.sort(key=lambda item: wanted not in item.name_sort_key())
    areas = area_names(hass)
    return {
        "total": len(found),
        "items": [
            _found_item(item, area=areas.get(effective_area_id_for_item(hass, item) or ""))
            for item in found[:limit]
        ],
    }


def setup(hass: HomeAssistant) -> None:
    """Register the ``haventory.*`` services; ``async_setup`` calls it once per run."""

    async def _find(call: ServiceCall) -> dict[str, Any]:
        try:
            return _find_items(hass, **call.data)
        except DOMAIN_ERRORS as exc:
            log_refusal(LOGGER, exc, {"op": "item_find"})
            raise

    hass.services.async_register(
        DOMAIN, "item_find", _find, SCHEMA_ITEM_FIND, supports_response=SupportsResponse.ONLY
    )

    # OPTIONAL, not ONLY: each of these is a mutation first, so a caller that omits
    # `response_variable` must keep working.
    for name, schema in SERVICES.items():
        hass.services.async_register(
            DOMAIN,
            name,
            _handler(hass, name),
            schema,
            supports_response=SupportsResponse.OPTIONAL,
        )
