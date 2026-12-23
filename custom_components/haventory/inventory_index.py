"""The records a repository holds and every index over them.

Indexes are maintained by hand: a new one goes in ``InventoryIndex.__init__``, ``index_item`` and
``unindex_item``. No refusals here; ``repository.py`` checks a write before it changes a record.
"""

from __future__ import annotations

import uuid
from collections import Counter, deque
from collections.abc import Iterable
from dataclasses import replace
from typing import TypeVar

from .location_paths import build_location_path_from_map, walk_location_chain
from .models import (
    DEFAULT_ITEM_STATUS,
    EMPTY_LOCATION_PATH,
    ContainerRef,
    Containment,
    Item,
    Location,
    StatusDefinition,
    seed_status_definitions,
)
from .query import item_is_low_stock
from .text import category_key
from .validation import CONTAINER_MAX_DEPTH

#: Item indexes are keyed by string; the children index adds ``None`` for roots.
_BucketKey = TypeVar("_BucketKey", str, str | None)


class InventoryIndex:
    """Items, locations and statuses by key, and the ids each index files them under.

    Contained items are indexed under their outermost container's place.
    """

    def __init__(self) -> None:
        self.items_by_id: dict[str, Item] = {}
        self.locations_by_id: dict[str, Location] = {}
        self.statuses_by_slug: dict[str, StatusDefinition] = seed_status_definitions()

        # Item indexes
        self.tags_to_item_ids: dict[str, set[str]] = {}
        self.category_to_item_ids: dict[str, set[str]] = {}
        # Only non-default statuses are bucketed: "ok" would mirror the item map.
        self.status_to_item_ids: dict[str, set[str]] = {}
        self.checked_out_item_ids: set[str] = set()
        self.low_stock_item_ids: set[str] = set()
        # Keyed by the location an item is in directly or through its containers.
        self.items_by_location_id: dict[str, set[str]] = {}
        # Each container's direct contents.
        self.contents_by_container_id: dict[str, set[str]] = {}
        # Area index
        self.items_by_area_id: dict[str, set[str]] = {}
        # Location tree index
        self.children_ids_by_parent_id: dict[str | None, set[str]] = {}

    def index_item(self, item: Item) -> None:
        item_key = str(item.id)
        self.items_by_id[item_key] = item

        for tag in item.tags:
            self._add_to_bucket(self.tags_to_item_ids, tag, item_key)

        cat = category_key(item.category)
        if cat:
            self._add_to_bucket(self.category_to_item_ids, cat, item_key)

        if item.status != DEFAULT_ITEM_STATUS:
            self._add_to_bucket(self.status_to_item_ids, item.status, item_key)

        if item.checked_out:
            self.checked_out_item_ids.add(item_key)

        if item_is_low_stock(item):
            self.low_stock_item_ids.add(item_key)

        if item.container_id is not None:
            self._add_to_bucket(self.contents_by_container_id, str(item.container_id), item_key)

        placed_location_id = item.placed_location_id
        if placed_location_id:
            self._add_to_bucket(self.items_by_location_id, str(placed_location_id), item_key)

            eff_area_id = self.effective_area_id(str(placed_location_id))
            if eff_area_id is not None:
                self._add_to_bucket(self.items_by_area_id, eff_area_id, item_key)
        elif item.placed_area_id is not None:
            self._add_to_bucket(self.items_by_area_id, item.placed_area_id, item_key)

    def category_spelling(self, category: str | None) -> str | None:
        """How the items of this category spell it: the most frequent casing, ties broken
        alphabetically. ``None`` when no item is in it.
        """

        members = self.category_to_item_ids.get(category_key(category), ())
        spellings = Counter((self.items_by_id[key].category or "").strip() for key in members)
        return max(sorted(spellings), key=spellings.__getitem__, default=None)

    def unindex_item(self, item: Item) -> None:
        item_key = str(item.id)
        for tag in item.tags:
            self._remove_from_bucket(self.tags_to_item_ids, tag, item_key)

        cat = category_key(item.category)
        if cat:
            self._remove_from_bucket(self.category_to_item_ids, cat, item_key)

        if item.status != DEFAULT_ITEM_STATUS:
            self._remove_from_bucket(self.status_to_item_ids, item.status, item_key)

        self.checked_out_item_ids.discard(item_key)
        self.low_stock_item_ids.discard(item_key)

        if item.container_id is not None:
            self._remove_from_bucket(
                self.contents_by_container_id, str(item.container_id), item_key
            )

        placed_location_id = item.placed_location_id
        if placed_location_id:
            self._remove_from_bucket(self.items_by_location_id, str(placed_location_id), item_key)
            self._remove_item_from_all_area_buckets(item_key)
        elif item.placed_area_id is not None:
            self._remove_from_bucket(self.items_by_area_id, item.placed_area_id, item_key)

        self.items_by_id.pop(item_key, None)

    def replace_item(self, old: Item, new: Item) -> None:
        # Unindex first: it ends by dropping the id from the primary store.
        self.unindex_item(old)
        self.index_item(new)

    def index_records(self, locations: Iterable[Location], items: Iterable[Item]) -> None:
        """Fill an empty index; locations first, which items resolve against."""

        for loc in locations:
            self.add_location(loc)
        for item in items:
            self.index_item(item)

    def add_location(self, loc: Location) -> None:
        self.locations_by_id[str(loc.id)] = loc
        parent_key = str(loc.parent_id) if loc.parent_id is not None else None
        self._add_to_bucket(self.children_ids_by_parent_id, parent_key, str(loc.id))

    def remove_location(self, loc: Location) -> None:
        key = str(loc.id)
        self.locations_by_id.pop(key, None)
        parent_key = str(loc.parent_id) if loc.parent_id is not None else None
        self._remove_from_bucket(self.children_ids_by_parent_id, parent_key, key)

    def move_child(
        self, location_key: str, old_parent: uuid.UUID | None, new_parent: uuid.UUID | None
    ) -> None:
        """File a location under another parent; the caller replaces the record."""

        for parent, change in (
            (old_parent, self._remove_from_bucket),
            (new_parent, self._add_to_bucket),
        ):
            key = str(parent) if parent is not None else None
            change(self.children_ids_by_parent_id, key, location_key)

    def effective_area_id(self, location_key: str) -> str | None:
        """The first ``area_id`` from the location upward, or ``None``. Never read a location's
        own ``area_id``.
        """

        for loc in walk_location_chain(location_key, locations_by_id=self.locations_by_id):
            if loc.area_id is not None:
                return str(loc.area_id)
        return None

    def descendant_ids(self, root_id: str) -> set[str]:
        """Collect all descendant location IDs (excluding the root itself)."""

        result: set[str] = set()
        queue = deque([root_id])
        while queue:
            current = queue.popleft()
            for child_id in self.children_ids_by_parent_id.get(current, set()):
                if child_id not in result:
                    result.add(child_id)
                    queue.append(child_id)
        return result

    def subtree_item_ids(self, location_key: str) -> set[str]:
        """The items in a location or below it, derived from the direct buckets on each call."""

        if location_key not in self.locations_by_id:
            return set()
        return set().union(
            *(
                self.items_by_location_id.get(loc_id, ())
                for loc_id in (location_key, *self.descendant_ids(location_key))
            )
        )

    def rebuild_paths_below(self, root_id: str) -> None:
        """Recompute ``Location.path`` under ``root_id`` from the live parent links."""

        for loc_id in (root_id, *self.descendant_ids(root_id)):
            new_path = build_location_path_from_map(loc_id, locations_by_id=self.locations_by_id)
            self.locations_by_id[loc_id] = replace(self.locations_by_id[loc_id], path=new_path)

    def copy_paths_to_items(self, affected_location_ids: set[str]) -> None:
        """Copy each location's recomputed path onto its direct items. ``version`` is not bumped,
        or every token in the subtree would go stale.
        """

        for loc_id in affected_location_ids:
            item_ids = self.items_by_location_id.get(loc_id)
            if not item_ids:
                continue
            new_path = self.locations_by_id[loc_id].path
            # All items of a location share one area bucket; probe once.
            probe = next(iter(item_ids))
            old_area = next(
                (area for area, ids in self.items_by_area_id.items() if probe in ids), None
            )
            new_area = self.effective_area_id(loc_id)
            area_changed = old_area != new_area

            for item_id in item_ids:
                self.items_by_id[item_id] = self.items_by_id[item_id].with_location_path(new_path)

                if area_changed:
                    if old_area is not None:
                        self._remove_from_bucket(self.items_by_area_id, old_area, item_id)
                    if new_area is not None:
                        self._add_to_bucket(self.items_by_area_id, new_area, item_id)

    def set_tree_area(self, location_key: str, area_id: str | None) -> None:
        """Put the area on the tree's root, clear it elsewhere, and re-bucket the items."""

        root_key = self._find_location_root(location_key)
        for loc_id in (root_key, *self.descendant_ids(root_key)):
            loc = self.locations_by_id.get(loc_id)
            if loc is None:
                continue
            new_area = area_id if loc_id == root_key else None
            if loc.area_id != new_area:
                self.locations_by_id[loc_id] = replace(loc, area_id=new_area)
        self._rebucket_areas_below(root_key)

    def _find_location_root(self, location_key: str) -> str:
        """The root id of the tree ``location_key`` sits in; a broken chain answers with the
        unknown parent id.
        """

        root_key = location_key
        for loc in walk_location_chain(location_key, locations_by_id=self.locations_by_id):
            root_key = str(loc.parent_id) if loc.parent_id is not None else str(loc.id)
        return root_key

    def _rebucket_areas_below(self, root_key: str) -> None:
        for loc_id in (root_key, *self.descendant_ids(root_key)):
            eff_area = self.effective_area_id(loc_id)
            for item_id in self.items_by_location_id.get(loc_id, ()):
                self._remove_item_from_all_area_buckets(item_id)
                if eff_area is not None:
                    self._add_to_bucket(self.items_by_area_id, eff_area, item_id)

    def contents_below(self, item_id: str | uuid.UUID) -> list[str]:
        """The ids of every item inside this one, at any depth, containers first."""

        result: list[str] = []
        queue = deque([str(item_id)])
        while queue:
            for content_key in sorted(self.contents_by_container_id.get(queue.popleft(), ())):
                result.append(content_key)
                queue.append(content_key)
        return result

    def refresh_contents(self, item_key: str) -> None:
        """Re-derive the place of everything inside ``item_key``, containers before contents."""

        for content_key in self.contents_below(item_key):
            old = self.items_by_id[content_key]
            new = derive_containment(old, self.items_by_id)
            if new is not old:
                self.replace_item(old, new)

    def _add_to_bucket(
        self, bucket: dict[_BucketKey, set[str]], key: _BucketKey, member: str
    ) -> None:
        bucket.setdefault(key, set()).add(member)

    def _remove_from_bucket(
        self, bucket: dict[_BucketKey, set[str]], key: _BucketKey, member: str
    ) -> None:
        """Drop a member, and the bucket with it when that empties it."""

        members = bucket.get(key)
        if not members:
            return
        members.discard(member)
        if not members:
            bucket.pop(key, None)

    def _remove_item_from_all_area_buckets(self, item_key: str) -> None:
        """Drop an item from every area bucket; its area may have moved since."""

        for area_key in list(self.items_by_area_id):
            self._remove_from_bucket(self.items_by_area_id, area_key, item_key)


def derive_containment(item: Item, items_by_id: dict[str, Item]) -> Item:
    """``item`` with containment and path derived from its containers. The walk stops at
    ``CONTAINER_MAX_DEPTH``, so it cannot loop.
    """

    if item.container_id is None:
        if item.containment is None:
            return item
        return item.with_containment(None, item.location_path)
    refs: list[ContainerRef] = []
    outermost: Item | None = None
    cursor = items_by_id.get(str(item.container_id))
    while cursor is not None and len(refs) < CONTAINER_MAX_DEPTH:
        refs.append(ContainerRef(id=cursor.id, name=cursor.name))
        outermost = cursor
        if cursor.container_id is None:
            break
        cursor = items_by_id.get(str(cursor.container_id))
    containment = Containment(
        path=tuple(reversed(refs)),
        location_id=outermost.location_id if outermost is not None else None,
        area_id=outermost.area_id if outermost is not None else None,
    )
    path = (
        outermost.location_path
        if outermost is not None and outermost.location_id is not None
        else EMPTY_LOCATION_PATH
    )
    if containment == item.containment and path == item.location_path:
        return item
    return item.with_containment(containment, path)
