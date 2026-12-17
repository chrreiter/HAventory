"""Canonical wire shapes for items and locations.

One serializer per entity, shared by the WebSocket API and the ``haventory.*``
services, so both answer with the shapes `docs/data_shapes.md` specifies.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant

from .models import Item, Location, full_item_row
from .runtime import find_runtime


def effective_area_id_for_item(hass: HomeAssistant, item: Item) -> str | None:
    """The item's area: its location tree's, else its own; ``None`` without a runtime.

    An item inside another reads both off its outermost container. An item in a
    location never carries an area of its own, so the two sources never compete.
    """

    placed_location_id = item.placed_location_id
    if placed_location_id is None:
        return item.placed_area_id
    if (runtime := find_runtime(hass)) is None:
        return None
    return runtime.repository.effective_area_id(str(placed_location_id))


def serialize_item(hass: HomeAssistant, item: Item) -> dict[str, Any]:
    """The saved row with every key, plus what is derived from the location tree.

    The one place a saved form becomes a wire body: the keys the store leaves
    out at their defaults are put back, and ``location_path``,
    ``container_path``, ``content_count`` and ``effective_area_id`` are added
    here. The outer dict is new, but the lists and dicts inside it are the
    record's cached saved form, which the next save writes to the store file,
    and the path's cached dict, which every item in the location shares: no
    caller edits them, and a surface that hands the body to code outside this
    integration copies it first.
    """

    runtime = find_runtime(hass)
    body = full_item_row(item.stored_form())
    body["location_path"] = item.location_path.wire_form()
    body["container_path"] = [{"id": str(ref.id), "name": ref.name} for ref in item.container_path]
    body["content_count"] = runtime.repository.content_count(item.id) if runtime is not None else 0
    body["effective_area_id"] = effective_area_id_for_item(hass, item)
    return body


def serialize_location(loc: Location) -> dict[str, Any]:
    """The stored shape unchanged; a derived location field would be added here."""

    return loc.to_dict()
