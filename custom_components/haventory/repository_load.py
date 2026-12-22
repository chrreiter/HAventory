"""Reading a persisted payload into an ``InventoryIndex``, repairing what it can no longer place.

``load_report.py`` holds the report and the per-row reader.
"""

from __future__ import annotations

import uuid
from dataclasses import replace
from typing import Any

from .exceptions import ValidationError
from .inventory_index import InventoryIndex, derive_containment
from .load_report import LoadReport, PlaceBreak, load_rows
from .location_paths import build_location_path_from_map
from .logs import context_logger
from .models import (
    DEFAULT_ITEM_STATUS,
    Item,
    Location,
    StatusDefinition,
    seed_status_definitions,
    sorted_ids,
    validate_status_definition,
)
from .validation import CONTAINER_MAX_DEPTH

LOGGER = context_logger(__name__)


def load_into(index: InventoryIndex, data: dict[str, Any]) -> LoadReport:
    """Fill an empty index with a persisted payload; the report names what could not be kept."""

    # Statuses first, or the tolerant status read would rewrite every item
    # on a custom status to the default.
    _load_statuses(index, data.get("statuses"))
    # Locations before items, so items can reference them.
    dropped_location_ids = load_rows(
        data.get("locations") or {},
        lambda key, row: index.add_location(Location.from_dict(row, fallback_id=key)),
        op="load_state_locations",
        id_field="location_id",
        what="location",
    )
    # Before the re-root, so a location that loses its parent comes up as a
    # root without an area, like every other location that sat below one.
    _drop_areas_below_roots(index)
    missing_parent = _reroot_locations_missing_parent(index)
    _derive_location_paths(index)
    known_statuses = frozenset(index.statuses_by_slug)
    missing_location: list[tuple[str, str, PlaceBreak]] = []
    loaded: dict[str, Item] = {}

    def load_item(key: str, row: Any) -> None:
        item = Item.from_dict(
            row,
            known_statuses=known_statuses,
            fallback_id=key,
            locations_by_id=index.locations_by_id,
        )
        if item.location_id is not None and str(item.location_id) not in index.locations_by_id:
            # The store holds no path for it to fall back on. Unplaced, it
            # can be edited and moved again once a lossy load lets it in.
            missing_location.append((str(item.id), str(item.location_id), "missing"))
            item = replace(item, location_id=None)
        loaded[str(item.id)] = item

    dropped_item_ids = load_rows(
        data.get("items") or {},
        load_item,
        op="load_state_items",
        id_field="item_id",
        what="item",
    )
    # Containment and links read other items, so they wait for every row.
    missing_location.extend(_cut_broken_containers(loaded))
    _complete_links(loaded)
    for item in loaded.values():
        index.index_item(derive_containment(item, loaded))
    cycle_members, blocked_below = _unrooted_location_ids(index)
    return LoadReport(
        dropped_item_ids=tuple(dropped_item_ids),
        dropped_location_ids=tuple(dropped_location_ids),
        cyclic_location_ids=cycle_members,
        unrooted_location_ids=blocked_below,
        locations_missing_parent=missing_parent,
        items_missing_location=tuple(missing_location),
    )


def _load_statuses(index: InventoryIndex, raw: object) -> None:
    """Read ``statuses`` from the stored map or an export's list. Unreadable entries are
    skipped; ``ok`` is always re-seeded.
    """

    entries: list[object]
    if isinstance(raw, dict):
        entries = list(raw.values())
    elif isinstance(raw, list):
        entries = list(raw)
    else:
        return

    loaded: dict[str, StatusDefinition] = {}
    for entry in entries:
        try:
            definition = validate_status_definition(entry)
        except ValidationError:
            LOGGER.warning(
                "Skipping an unreadable status definition",
                extra={"op": "load_state_statuses"},
            )
            continue
        loaded[definition.slug] = definition

    if loaded:
        index.statuses_by_slug = loaded
    index.statuses_by_slug.setdefault(
        DEFAULT_ITEM_STATUS, seed_status_definitions()[DEFAULT_ITEM_STATUS]
    )


def _drop_areas_below_roots(index: InventoryIndex) -> None:
    """Clear ``area_id`` on non-root locations; an older build could leave one, and it would
    override the root's.
    """

    dropped = 0
    for key, loc in list(index.locations_by_id.items()):
        if loc.parent_id is not None and loc.area_id is not None:
            index.locations_by_id[key] = replace(loc, area_id=None)
            dropped += 1
    if dropped:
        LOGGER.debug(
            "Dropped areas held below a root",
            extra={"op": "load_state_locations", "count": dropped},
        )


def _reroot_locations_missing_parent(index: InventoryIndex) -> tuple[tuple[str, str], ...]:
    """Make a root of each location whose parent is not loaded, keeping its subtree and
    items. Runs before paths are derived.
    """

    missing: list[tuple[str, str]] = []
    for key, loc in list(index.locations_by_id.items()):
        if loc.parent_id is None or str(loc.parent_id) in index.locations_by_id:
            continue
        missing.append((key, str(loc.parent_id)))
        index.move_child(key, loc.parent_id, None)
        index.locations_by_id[key] = replace(loc, parent_id=None)
    return tuple(missing)


def _derive_location_paths(index: InventoryIndex) -> None:
    """Rebuild every location's path from the loaded parent links; a location with no root
    keeps its saved path.
    """

    for key in list(index.locations_by_id):
        try:
            path = build_location_path_from_map(key, locations_by_id=index.locations_by_id)
        except ValidationError:
            continue
        index.locations_by_id[key] = replace(index.locations_by_id[key], path=path)


def _unrooted_location_ids(index: InventoryIndex) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Split locations that never reach a root into ``(cycle_members, blocked_below)``; only
    members need editing.
    """

    acyclic: set[str] = set()
    members: set[str] = set()
    unrooted: set[str] = set()
    for start in index.locations_by_id:
        if start in acyclic or start in unrooted:
            continue
        chain: list[str] = []
        depth_of: dict[str, int] = {}
        cursor: str | None = start
        # Where in `chain` the loop closes; None means no cycle.
        closes_at: int | None = None
        while cursor is not None:
            if cursor in acyclic:
                break
            if cursor in depth_of:
                closes_at = depth_of[cursor]
                break
            if cursor in unrooted:
                # Runs into a loop already charted: the whole chain is blocked.
                closes_at = len(chain)
                break
            depth_of[cursor] = len(chain)
            chain.append(cursor)
            loc = index.locations_by_id.get(cursor)
            if loc is None:
                break
            cursor = str(loc.parent_id) if loc.parent_id is not None else None
        if closes_at is None:
            acyclic.update(chain)
            continue
        unrooted.update(chain)
        members.update(chain[closes_at:])
    return tuple(sorted(members)), tuple(sorted(unrooted - members))


def _cut_broken_containers(items: dict[str, Item]) -> list[tuple[str, str, PlaceBreak]]:
    """Unplace each item whose container chain is missing, loops or is too deep, cutting the
    first broken link in id order. Returns ``(item id, container id, reason)`` per cut.
    """

    def breaks_at(key: str) -> tuple[str, PlaceBreak] | None:
        seen = [key]
        cursor = items[key]
        while cursor.container_id is not None:
            parent = str(cursor.container_id)
            if parent not in items:
                return seen[-1], "missing"
            if parent in seen:
                return seen[-1], "loop"
            if len(seen) > CONTAINER_MAX_DEPTH:
                return seen[-1], "too_deep"
            seen.append(parent)
            cursor = items[parent]
        return None

    cut: list[tuple[str, str, PlaceBreak]] = []
    while True:
        broken = next(
            (
                at
                for key in sorted(items)
                if items[key].container_id is not None and (at := breaks_at(key)) is not None
            ),
            None,
        )
        if broken is None:
            return cut
        item_id, reason = broken
        item = items[item_id]
        cut.append((item_id, str(item.container_id), reason))
        items[item_id] = replace(item, container_id=None)


def _complete_links(items: dict[str, Item]) -> None:
    """Make every link name another loaded item on both sides: drop links to missing items,
    complete half links.
    """

    partners: dict[str, set[uuid.UUID]] = {key: set() for key in items}
    for key, item in items.items():
        for linked in item.related_ids:
            other = str(linked)
            if other == key or other not in items:
                continue
            partners[key].add(linked)
            partners[other].add(item.id)
    for key, linked_ids in partners.items():
        ordered = sorted_ids(linked_ids)
        if ordered != items[key].related_ids:
            items[key] = replace(items[key], related_ids=ordered)
