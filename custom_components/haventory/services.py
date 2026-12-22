"""The ``haventory.*`` services.

Each service is a schema plus the name of the ``ops.py`` op it runs, shared with the WebSocket
command. Concrete types let the Actions form refuse a wrong type early. Responses carry ``{"item":
…}`` / ``{"location": …}``.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Coroutine
from datetime import date
from typing import Any

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse

from . import ops
from .const import DOMAIN
from .exceptions import DOMAIN_ERRORS, log_refusal
from .logs import context_logger

LOGGER = context_logger(__name__)


def _date_as_text(value: Any) -> Any:
    """A YAML automation's unquoted ``2027-01-15`` arrives as a date; the ops take ISO text."""

    return value.isoformat() if isinstance(value, date) else value


def _entry_dates_as_text(entry: dict[Any, Any]) -> dict[Any, Any]:
    return {key: _date_as_text(value) for key, value in entry.items()}


_DATE = vol.All(_date_as_text, vol.Any(str, None))
_ENTRIES = vol.Any([vol.All(dict, _entry_dates_as_text)], None)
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
        vol.Optional("quantity", default=1): int,
        vol.Optional("status"): str,
        **_FUNCTION_LISTS,
        vol.Optional("checked_out"): bool,
        vol.Optional("due_date"): vol.All(_date_as_text, str),
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("inspection_date"): vol.All(_date_as_text, str),
        vol.Optional("inspection_note"): vol.Any(str, None),
        # Permissive on purpose: `validate_reminder_rules` names what is wrong.
        vol.Optional("reminder_date"): _DATE,
        vol.Optional("reminder_interval"): vol.Any(dict, None),
        vol.Optional("reminder_note"): vol.Any(str, None),
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("tags", default=[]): [str],
        vol.Optional("category"): vol.Any(str, None),
        vol.Optional("low_stock_threshold"): vol.Any(int, None),
        vol.Optional("custom_fields", default={}): {str: _SCALAR},
        vol.Optional("related_ids"): [str],
    }
)

SCHEMA_ITEM_UPDATE = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("expected_version"): int,
        vol.Optional("name"): str,
        vol.Optional("description"): vol.Any(str, None),
        vol.Optional("quantity"): int,
        vol.Optional("status"): str,
        **_FUNCTION_LISTS,
        vol.Optional("checked_out"): bool,
        vol.Optional("due_date"): _DATE,
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("inspection_date"): _DATE,
        vol.Optional("inspection_note"): vol.Any(str, None),
        vol.Optional("reminder_date"): _DATE,
        vol.Optional("reminder_interval"): vol.Any(dict, None),
        vol.Optional("reminder_note"): vol.Any(str, None),
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("tags"): vol.Any([str], None),
        vol.Optional("category"): vol.Any(str, None),
        vol.Optional("low_stock_threshold"): vol.Any(int, None),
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
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_ITEM_MOVE = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("location_id"): vol.Any(str, None),
        vol.Optional("area_id"): vol.Any(str, None),
        vol.Optional("container_id"): vol.Any(str, None),
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_ITEM_ADJUST_QTY = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Required("delta"): int,
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_ITEM_SET_QTY = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Required("quantity"): int,
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_ITEM_CHECK_OUT = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("quantity"): int,
        vol.Optional("due_date"): _DATE,
        vol.Optional("checkout_note"): vol.Any(str, None),
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_ITEM_CHECK_IN = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("checkout_id"): str,
        vol.Optional("expected_version"): int,
    }
)

SCHEMA_REMINDER_BUMP = vol.Schema(
    {
        vol.Required("item_id"): str,
        vol.Optional("reminder_id"): str,
        vol.Optional("expected_version"): int,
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


# Registration order. `reminder_bump` is separate because it computes where the series goes next.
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


def setup(hass: HomeAssistant) -> None:
    """Register the ``haventory.*`` services; ``async_setup`` calls it once per run."""

    # OPTIONAL, not ONLY: each is a mutation first, so a caller that omits
    # `response_variable` must keep working.
    for name, schema in SERVICES.items():
        hass.services.async_register(
            DOMAIN,
            name,
            _handler(hass, name),
            schema,
            supports_response=SupportsResponse.OPTIONAL,
        )
