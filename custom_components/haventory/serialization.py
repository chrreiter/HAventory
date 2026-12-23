"""Wire shapes for items and locations, shared by the WebSocket API and the services (see
`docs/data_shapes.md`).
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar

from .models import Item, Location, full_item_row
from .runtime import find_runtime


def area_names(hass: HomeAssistant) -> dict[str, str]:
    """Home Assistant's area names by id, as of this read, so a rename shows at once."""

    return {area.id: area.name for area in ar.async_get(hass).async_list_areas()}


def effective_area_id_for_item(hass: HomeAssistant, item: Item) -> str | None:
    """The item's area, from its location tree or else its own (outermost container's when
    contained); ``None`` without a runtime.
    """

    placed_location_id = item.placed_location_id
    if placed_location_id is None:
        return item.placed_area_id
    if (runtime := find_runtime(hass)) is None:
        return None
    return runtime.repository.effective_area_id(str(placed_location_id))


def serialize_item(hass: HomeAssistant, item: Item) -> dict[str, Any]:
    """The wire body: the full saved row plus the flat function fields, ``location_path``,
    ``container_path``, ``content_count`` and ``effective_area_id``.

    Nested values are shared with the record's cache; do not mutate, and copy before handing to
    outside code.
    """

    runtime = find_runtime(hass)
    body = full_item_row(item.stored_form())
    body.update(item.flat_functions())
    body["location_path"] = item.location_path.wire_form()
    body["container_path"] = [{"id": str(ref.id), "name": ref.name} for ref in item.container_path]
    body["content_count"] = runtime.repository.content_count(item.id) if runtime is not None else 0
    body["effective_area_id"] = effective_area_id_for_item(hass, item)
    return body


def serialize_location(loc: Location) -> dict[str, Any]:
    """The stored shape unchanged; a derived location field would be added here."""

    return loc.to_dict()
