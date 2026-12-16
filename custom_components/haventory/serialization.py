"""Canonical wire shapes for items and locations.

One serializer per entity, shared by the WebSocket API and the ``haventory.*``
services, so both answer with the shapes `docs/data_shapes.md` specifies.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant

from .models import Item, Location
from .runtime import find_runtime


def effective_area_id_for_item(hass: HomeAssistant, item: Item) -> str | None:
    """The item's area: its location tree's, else its own; ``None`` without a runtime.

    An item in a location never carries an area of its own, so the two sources
    never compete.
    """

    if item.location_id is None:
        return item.area_id
    if (runtime := find_runtime(hass)) is None:
        return None
    return runtime.repository.effective_area_id(str(item.location_id))


def serialize_item(hass: HomeAssistant, item: Item) -> dict[str, Any]:
    """The saved row plus what is derived from the location tree and never saved.

    The one place a saved form becomes a wire body: ``location_path`` and
    ``effective_area_id`` are added here. The outer dict is new, but the lists
    and dicts inside it are the record's cached saved form, which the next save
    writes to the store file, and the path's cached dict, which every item in
    the location shares: no caller edits them, and a surface that hands the
    body to code outside this integration copies it first.
    """

    return {
        **item.stored_form(),
        "location_path": item.location_path.wire_form(),
        "effective_area_id": effective_area_id_for_item(hass, item),
    }


def serialize_location(loc: Location) -> dict[str, Any]:
    """The stored shape unchanged; a derived location field would be added here."""

    return loc.to_dict()
