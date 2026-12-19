"""The in-memory source of truth: items, locations, statuses and their indexes.

Every index is maintained by hand on each write. ``_reset_state`` lists the
fields and ``_index_item`` / ``_unindex_item`` fill and empty them, so a new
index has to be added to all three.

Synchronous and framework-agnostic: the caller persists and announces.
"""

from __future__ import annotations

import uuid
from collections import deque
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, replace
from datetime import date
from enum import Enum
from typing import Any, Final, TypeVar

from .calendar_projection import next_occurrence_after
from .exceptions import ConflictError, NotFoundError, ValidationError
from .item_writes import ItemCreate, ItemUpdate, apply_item_update, create_item_from_create
from .load_report import LoadReport, PlaceBreak, load_rows
from .location_paths import (
    build_location_path,
    build_location_path_from_map,
    location_chain_to_root,
    walk_location_chain,
)
from .logs import context_logger
from .models import (
    DEFAULT_ITEM_STATUS,
    EMPTY_LOCATION_PATH,
    AttachmentMeta,
    ContainerRef,
    Containment,
    Item,
    Location,
    StatusDefinition,
    new_uuid4,
    seed_status_definitions,
    serialize_status_definition,
    sorted_ids,
    validate_status_definition,
)
from .pagination import PageResult, paginate
from .query import (
    DEFAULT_SORT,
    ItemFilter,
    Sort,
    filter_items,
    item_inspection_is_due,
    item_inspection_is_overdue,
    item_is_due,
    item_is_low_stock,
    item_is_overdue,
    item_reminder_is_due,
    selected_categories,
    selected_location_ids,
    selected_tags,
    sort_items,
)
from .timestamps import monotonic_timestamp_after, today_local_date
from .validation import (
    CONTAINER_MAX_DEPTH,
    CONTENTS_ON_DELETE,
    RELATED_MAX_COUNT,
    parse_uuid4,
    parse_uuid4_list,
    require_string_list,
    validate_status_slug,
    validate_write_name,
)

LOGGER = context_logger(__name__)


#: Item indexes are keyed by string; the children index adds ``None`` for roots.
_BucketKey = TypeVar("_BucketKey", str, str | None)


class Unset(Enum):
    """The type of :data:`UNSET`, so a signature can name "not provided"."""

    UNSET = "unset"


#: "Not provided": an argument left alone, told apart from ``None`` and from
#: every value. Narrowed away by ``is UNSET``.
UNSET: Final = Unset.UNSET


@dataclass(frozen=True, slots=True)
class RepositorySnapshot:
    """The records ``Repository.snapshot`` saw; opaque.

    Records only: every index is derived from them, so ``restore`` rebuilds the
    indexes rather than the snapshot copying each one.
    """

    items: dict[str, Item]
    locations: dict[str, Location]
    statuses: dict[str, StatusDefinition]
    load_report: LoadReport

    def item_version(self, item_id: str) -> int | None:
        """The version the item had when the snapshot was taken; None if it did not exist."""

        item = self.items.get(item_id)
        return None if item is None else item.version


def _parse_reminder_date(value: str, field: str) -> date:
    """Read a stored reminder date, naming it if a hand-edited store broke it.

    A command's refusal, not a load's: the row loaded and the caller can mend it
    by setting the reminder again, so this is `validation_error` on the wire.
    """

    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError(
            f"stored reminder {field} {value!r} is not a date this build can read; "
            "set the reminder again to replace it"
        ) from exc


def _place_shown(item: Item) -> tuple[object, ...]:
    """What the items inside ``item`` read off it: its name and where it is."""

    return (item.name, item.placed_location_id, item.placed_area_id, item.container_path)


class Repository:
    """In-memory repository maintaining indexes and providing operations.

    Only an item edit moves an item's ``version``; a location rename or move
    rewrites ``location_path`` under it and leaves ``version`` alone, and so
    does a container's rename or move for the items inside it.

    An item inside another is indexed under the place its outermost container
    has, so a location or area selection, and every count, includes what the
    containers there hold. A related link is saved on both items, so linking or
    unlinking is an edit of both.
    """

    def __init__(self) -> None:
        self._reset_state()

    @property
    def last_load_report(self) -> LoadReport:
        return self._last_load_report

    def status_slugs(self) -> frozenset[str]:
        return frozenset(self._statuses_by_slug)

    def list_statuses(self) -> list[StatusDefinition]:
        """Status definitions in display order, ties broken by slug."""

        return sorted(self._statuses_by_slug.values(), key=lambda d: (d.order, d.slug))

    def count_items_with_status(self, slug: str) -> int:
        """How many items carry a slug; the default is everything not bucketed."""

        if slug == DEFAULT_ITEM_STATUS:
            flagged = sum(len(ids) for ids in self._status_to_item_ids.values())
            return len(self._items_by_id) - flagged
        return len(self._status_to_item_ids.get(slug, set()))

    def create_status(self, doc: dict[str, Any]) -> StatusDefinition:
        """Define a new status. Absent ``order`` places it last."""

        slug = validate_status_slug(doc.get("slug"))
        if slug in self._statuses_by_slug:
            raise ValidationError(
                f"status '{slug}' already exists", key="status_exists", placeholders={"slug": slug}
            )
        if "order" not in doc:
            doc = {**doc, "order": len(self._statuses_by_slug)}
        definition = validate_status_definition(doc)
        self._statuses_by_slug[definition.slug] = definition
        return definition

    def update_status(self, slug: str, changes: dict[str, Any]) -> StatusDefinition:
        """Edit a definition's presentation. The slug itself is immutable."""

        current = self._statuses_by_slug.get(slug)
        if current is None:
            raise NotFoundError(
                f"status '{slug}' not found", key="status_not_found", placeholders={"slug": slug}
            )
        if "slug" in changes and changes["slug"] != slug:
            raise ValidationError("a status slug cannot be changed; items store it")
        merged = {**serialize_status_definition(current), **changes, "slug": slug}
        definition = validate_status_definition(merged)
        self._statuses_by_slug[slug] = definition
        return definition

    def reorder_statuses(self, slugs: Sequence[str]) -> list[StatusDefinition]:
        """Rewrite display order from a full permutation of the live slugs."""

        slugs = require_string_list(slugs, field_name="slugs")
        if len(set(slugs)) != len(slugs):
            raise ValidationError("reorder must name every status exactly once")
        # A well-formed list naming another set was read before someone added or
        # deleted a status: stale, as a stale `expected_version` is.
        if set(slugs) != set(self._statuses_by_slug):
            raise ConflictError(
                "reorder must name every status exactly once", key="status_order_stale"
            )
        for order, slug in enumerate(slugs):
            self._statuses_by_slug[slug] = replace(self._statuses_by_slug[slug], order=order)
        return self.list_statuses()

    def delete_status(
        self, slug: str, *, reassign_to: str | None = None
    ) -> tuple[StatusDefinition, list[str]]:
        """Remove a definition, moving its items to ``reassign_to``.

        Refuses while items carry the slug and ``reassign_to`` is absent, since
        the next load would silently coerce them to the default. Returns the
        definition and the ids of the items that moved, for the caller to announce.
        """

        if slug == DEFAULT_ITEM_STATUS:
            raise ValidationError(f"'{slug}' is the default status and cannot be deleted")
        current = self._statuses_by_slug.get(slug)
        if current is None:
            raise NotFoundError(
                f"status '{slug}' not found", key="status_not_found", placeholders={"slug": slug}
            )

        in_use = self.count_items_with_status(slug)
        if in_use and reassign_to is None:
            raise ValidationError(
                f"status '{slug}' is on {in_use} item(s); "
                "choose a status to move them to before deleting it",
                key="status_in_use",
                placeholders={"slug": slug, "count": in_use},
            )
        if reassign_to is not None:
            if reassign_to == slug:
                raise ValidationError("cannot reassign a status to itself")
            # A missing entity a payload field names is the payload's fault:
            # `not_found` is kept for the entity a command addresses.
            if reassign_to not in self._statuses_by_slug:
                raise ValidationError(
                    f"status '{reassign_to}' not found",
                    key="reassign_target_not_found",
                    placeholders={"slug": reassign_to},
                )

        moved = self._reassign_status(slug, reassign_to) if reassign_to is not None else []
        del self._statuses_by_slug[slug]
        self._status_to_item_ids.pop(slug, None)
        return current, moved

    def _reassign_status(self, slug: str, target: str) -> list[str]:
        """Move every item on ``slug`` to ``target``, as ordinary item edits."""

        # Materialized first: the loop reindexes the bucket the ids come from.
        affected = [item_id for item_id, item in self._items_by_id.items() if item.status == slug]
        for item_id in affected:
            current = self._items_by_id[item_id]
            updated = replace(
                current,
                status=target,
                updated_at=monotonic_timestamp_after(current.updated_at),
                version=current.version + 1,
            )
            self._reindex_item_replacement(current, updated)
        return affected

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

    def _index_item(self, item: Item) -> None:
        item_key = str(item.id)
        self._items_by_id[item_key] = item

        for tag in item.tags:
            self._add_to_bucket(self._tags_to_item_ids, tag, item_key)

        cat = (item.category or "").strip().casefold()
        if cat:
            self._add_to_bucket(self._category_to_item_ids, cat, item_key)

        if item.status != DEFAULT_ITEM_STATUS:
            self._add_to_bucket(self._status_to_item_ids, item.status, item_key)

        if item.checked_out:
            self._checked_out_item_ids.add(item_key)

        if item_is_low_stock(item):
            self._low_stock_item_ids.add(item_key)

        if item.container_id is not None:
            self._add_to_bucket(self._contents_by_container_id, str(item.container_id), item_key)

        placed_location_id = item.placed_location_id
        if placed_location_id:
            self._add_to_bucket(self._items_by_location_id, str(placed_location_id), item_key)

            eff_area_id = self.effective_area_id(str(placed_location_id))
            if eff_area_id is not None:
                self._add_to_bucket(self._items_by_area_id, eff_area_id, item_key)
        elif item.placed_area_id is not None:
            self._add_to_bucket(self._items_by_area_id, item.placed_area_id, item_key)

    def _unindex_item(self, item: Item) -> None:
        item_key = str(item.id)
        for tag in item.tags:
            self._remove_from_bucket(self._tags_to_item_ids, tag, item_key)

        cat = (item.category or "").strip().casefold()
        if cat:
            self._remove_from_bucket(self._category_to_item_ids, cat, item_key)

        if item.status != DEFAULT_ITEM_STATUS:
            self._remove_from_bucket(self._status_to_item_ids, item.status, item_key)

        self._checked_out_item_ids.discard(item_key)
        self._low_stock_item_ids.discard(item_key)

        if item.container_id is not None:
            self._remove_from_bucket(
                self._contents_by_container_id, str(item.container_id), item_key
            )

        placed_location_id = item.placed_location_id
        if placed_location_id:
            self._remove_from_bucket(self._items_by_location_id, str(placed_location_id), item_key)
            self._remove_item_from_all_area_buckets(item_key)
        elif item.placed_area_id is not None:
            self._remove_from_bucket(self._items_by_area_id, item.placed_area_id, item_key)

        self._items_by_id.pop(item_key, None)

    def _remove_item_from_all_area_buckets(self, item_key: str) -> None:
        """Drop an item from every area bucket; its area may have moved since."""

        for area_key in list(self._items_by_area_id):
            self._remove_from_bucket(self._items_by_area_id, area_key, item_key)

    def effective_area_id(self, location_key: str) -> str | None:
        """The first ``area_id`` from the location upwards, or ``None``.

        A tree keeps its area on the root, so a caller must never read it off a
        location's own ``area_id``.
        """

        for loc in walk_location_chain(location_key, locations_by_id=self._locations_by_id):
            if loc.area_id is not None:
                return str(loc.area_id)
        return None

    def _reindex_item_replacement(self, old: Item, new: Item) -> None:
        # Unindex first: it ends by dropping the id from the primary store.
        self._unindex_item(old)
        self._index_item(new)

    def _parse_new_parent(
        self, parent_id: str | uuid.UUID | Unset | None, current_parent: uuid.UUID | None
    ) -> tuple[bool, uuid.UUID | None]:
        """Return ``(parent_changed, target_parent_id)``; UNSET is no change."""

        if parent_id is UNSET:
            return False, current_parent
        if parent_id is None:
            return (current_parent is not None), None
        if isinstance(parent_id, str | uuid.UUID):
            candidate = parse_uuid4(parent_id, field_name="parent_id")
            return (str(candidate) != str(current_parent)), candidate
        raise ValidationError("parent_id must be a UUID v4 string or null")

    def _parse_area_change(
        self, area_id: str | Unset | None, current_area: str | None
    ) -> tuple[str | None, bool]:
        """Return ``(target_area, area_changed)``; UNSET is no change, None clears."""

        if area_id is UNSET:
            return current_area, False
        if area_id is None:
            return None, current_area is not None
        if isinstance(area_id, str):
            candidate = area_id.strip()
            if not candidate:
                raise ValidationError(
                    "area_id must be a non-empty string or null", key="area_blank"
                )
            return candidate, candidate != current_area
        raise ValidationError("area_id must be a string or null")

    def _find_location_root(self, location_key: str) -> str:
        """The id at the top of the tree ``location_key`` sits in.

        A chain ending on an unknown parent id answers with that id; every
        caller tolerates a miss.
        """

        root_key = location_key
        for loc in walk_location_chain(location_key, locations_by_id=self._locations_by_id):
            root_key = str(loc.parent_id) if loc.parent_id is not None else str(loc.id)
        return root_key

    def _propagate_area_to_root(self, location_key: str, area_id: str | None) -> None:
        """Put the area on the tree's root, clear it elsewhere, and re-bucket the items."""

        root_key = self._find_location_root(location_key)
        for loc_id in (root_key, *self._collect_descendant_ids(root_key)):
            loc = self._locations_by_id.get(loc_id)
            if loc is None:
                continue
            new_area = area_id if loc_id == root_key else None
            if loc.area_id != new_area:
                self._locations_by_id[loc_id] = replace(loc, area_id=new_area)
        self._rebucket_items_for_subtree_area_change(root_key)

    def _validate_parent_move(
        self,
        *,
        location_key: str,
        target_parent_id: uuid.UUID | None,
    ) -> None:
        if target_parent_id is not None and str(target_parent_id) not in self._locations_by_id:
            raise ValidationError(
                "parent_id must reference an existing location", key="parent_not_found"
            )
        if str(target_parent_id) == location_key:
            raise ValidationError(
                "cannot move a location under itself", key="location_under_itself"
            )
        if str(target_parent_id) in self._collect_descendant_ids(location_key):
            raise ValidationError(
                "cannot move a location under one of its descendants",
                key="location_under_descendant",
            )

    def _add_location(self, loc: Location) -> None:
        self._locations_by_id[str(loc.id)] = loc
        parent_key = str(loc.parent_id) if loc.parent_id is not None else None
        self._add_to_bucket(self._children_ids_by_parent_id, parent_key, str(loc.id))

    def _remove_location(self, loc: Location) -> None:
        key = str(loc.id)
        self._locations_by_id.pop(key, None)
        parent_key = str(loc.parent_id) if loc.parent_id is not None else None
        self._remove_from_bucket(self._children_ids_by_parent_id, parent_key, key)

    def _collect_descendant_ids(self, root_id: str) -> set[str]:
        """Collect all descendant location IDs (excluding the root itself)."""

        result: set[str] = set()
        queue = deque([root_id])
        while queue:
            current = queue.popleft()
            for child_id in self._children_ids_by_parent_id.get(current, set()):
                if child_id not in result:
                    result.add(child_id)
                    queue.append(child_id)
        return result

    def _subtree_item_ids(self, location_key: str) -> set[str]:
        """The items in a location or anywhere below it.

        Derived on each call from the direct buckets, so a move has nothing to
        rebuild and an item write walks no ancestors. A location the map does
        not hold has no subtree, even while a location a lossy load kept still
        names it as its parent.
        """

        if location_key not in self._locations_by_id:
            return set()
        return set().union(
            *(
                self._items_by_location_id.get(loc_id, ())
                for loc_id in (location_key, *self._collect_descendant_ids(location_key))
            )
        )

    def _unrooted_location_ids(self) -> tuple[tuple[str, ...], tuple[str, ...]]:
        """Split the locations that never reach a root into members and descendants.

        Returns ``(cycle_members, blocked_below)``: only a member's own
        ``parent_id`` closes the loop, so only a member needs editing. Reported
        rather than dropped, since dropping would cascade into children and items.
        The shared acyclic memo keeps a deep tree at O(N).
        """

        acyclic: set[str] = set()
        members: set[str] = set()
        unrooted: set[str] = set()
        for start in self._locations_by_id:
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
                loc = self._locations_by_id.get(cursor)
                if loc is None:
                    break
                cursor = str(loc.parent_id) if loc.parent_id is not None else None
            if closes_at is None:
                acyclic.update(chain)
                continue
            unrooted.update(chain)
            members.update(chain[closes_at:])
        return tuple(sorted(members)), tuple(sorted(unrooted - members))

    def _rebuild_paths_for_subtree(self, root_id: str) -> None:
        """Recompute ``Location.path`` under ``root_id`` from the live parent links."""

        for loc_id in (root_id, *self._collect_descendant_ids(root_id)):
            new_path = build_location_path_from_map(loc_id, locations_by_id=self._locations_by_id)
            self._locations_by_id[loc_id] = replace(self._locations_by_id[loc_id], path=new_path)

    def _update_items_location_paths_for_locations(self, affected_location_ids: set[str]) -> None:
        """Copy each location's recomputed path onto the items directly in it.

        ``version`` and ``updated_at`` stay put: the path is derived, and bumping
        ``version`` would invalidate every optimistic-concurrency token in the
        subtree. The area buckets move here, once per location, only when the effective area
        changed.
        """

        for loc_id in affected_location_ids:
            item_ids = self._items_by_location_id.get(loc_id)
            if not item_ids:
                continue
            new_path = self._locations_by_id[loc_id].path
            # All items of a location share one area bucket; probe once.
            probe = next(iter(item_ids))
            old_area = next(
                (area for area, ids in self._items_by_area_id.items() if probe in ids), None
            )
            new_area = self.effective_area_id(loc_id)
            area_changed = old_area != new_area

            for item_id in item_ids:
                self._items_by_id[item_id] = self._items_by_id[item_id].with_location_path(new_path)

                if area_changed:
                    if old_area is not None:
                        self._remove_from_bucket(self._items_by_area_id, old_area, item_id)
                    if new_area is not None:
                        self._add_to_bucket(self._items_by_area_id, new_area, item_id)

    # Containers

    def contents_below(self, item_id: str | uuid.UUID) -> list[str]:
        """The ids of every item inside this one, at any depth, containers first."""

        result: list[str] = []
        queue = deque([str(item_id)])
        while queue:
            for content_key in sorted(self._contents_by_container_id.get(queue.popleft(), ())):
                result.append(content_key)
                queue.append(content_key)
        return result

    def content_count(self, item_id: str | uuid.UUID) -> int:
        """How many items sit directly inside this one."""

        return len(self._contents_by_container_id.get(str(item_id), ()))

    def _containers_above(self, item_key: str) -> int:
        """How many containers ``item_key`` sits inside, counted outwards."""

        depth = 0
        cursor = self._items_by_id.get(item_key)
        while (
            cursor is not None and cursor.container_id is not None and depth <= CONTAINER_MAX_DEPTH
        ):
            depth += 1
            cursor = self._items_by_id.get(str(cursor.container_id))
        return depth

    def _contents_height(self, item_key: str) -> int:
        """How many levels of contents ``item_key`` holds below itself."""

        height = 0
        level = set(self._contents_by_container_id.get(item_key, ()))
        while level and height <= CONTAINER_MAX_DEPTH:
            height += 1
            level = set().union(*(self._contents_by_container_id.get(k, ()) for k in level))
        return height

    def _check_container(self, item_key: str | None, container_key: str) -> None:
        """Refuse putting ``item_key`` (``None`` for a new item) inside ``container_key``.

        An item cannot hold itself, directly or through what it holds, and no
        item may end up more than ``CONTAINER_MAX_DEPTH`` containers deep,
        counting the items already inside the one being moved.
        """

        if item_key is not None and (
            container_key == item_key or container_key in self.contents_below(item_key)
        ):
            raise ValidationError(
                "an item cannot be put inside itself or inside an item it holds",
                key="container_cycle",
            )
        height = self._contents_height(item_key) if item_key is not None else 0
        if self._containers_above(container_key) + 1 + height > CONTAINER_MAX_DEPTH:
            raise ValidationError(
                f"items can be nested at most {CONTAINER_MAX_DEPTH} containers deep",
                key="container_too_deep",
                placeholders={"max": CONTAINER_MAX_DEPTH},
            )

    @staticmethod
    def _derive_containment(item: Item, items_by_id: dict[str, Item]) -> Item:
        """``item`` with its containment and path derived from its containers.

        The outermost container's placement and path are the item's own. The walk
        stops at ``CONTAINER_MAX_DEPTH``, which writes enforce and a load repairs,
        so a damaged chain cannot loop.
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

    def _refresh_contents(self, item_key: str) -> None:
        """Re-derive the place of everything inside ``item_key`` after it changed.

        Containers come before what they hold, so each item reads its
        containers as they now are.
        """

        for content_key in self.contents_below(item_key):
            old = self._items_by_id[content_key]
            new = self._derive_containment(old, self._items_by_id)
            if new is not old:
                self._reindex_item_replacement(old, new)

    # Related links

    def _requested_links(self, raw: object, field_name: str, item_key: str | None) -> set[str]:
        """The item ids a write links to, each an existing item other than the writer."""

        keys: set[str] = set()
        for linked in parse_uuid4_list(raw, field_name=field_name):
            linked_key = str(linked)
            if linked_key == item_key:
                raise ValidationError("an item cannot be related to itself", key="related_self")
            if linked_key not in self._items_by_id:
                raise ValidationError(
                    f"{field_name} must reference existing items", key="related_not_found"
                )
            keys.add(linked_key)
        return keys

    def _check_link_room(self, item_key: str | None, links: set[str], before: set[str]) -> None:
        """Refuse a write that takes an item, or an item it links to, over the cap.

        Only growth is refused, so an item already over the cap can still lose links.
        """

        if len(links) > RELATED_MAX_COUNT and len(links) > len(before):
            raise ValidationError(
                f"an item can have at most {RELATED_MAX_COUNT} related items",
                key="related_too_many",
                placeholders={"max": RELATED_MAX_COUNT},
            )
        for added in links - before:
            other = self._items_by_id[added]
            if item_key is None or uuid.UUID(item_key) not in other.related_ids:
                if len(other.related_ids) + 1 > RELATED_MAX_COUNT:
                    raise ValidationError(
                        f"an item can have at most {RELATED_MAX_COUNT} related items",
                        key="related_too_many",
                        placeholders={"max": RELATED_MAX_COUNT},
                    )

    def _relink(self, item_key: str, *, added: Iterable[str], removed: Iterable[str]) -> None:
        """Write the other half of each link ``item_key`` gained or lost.

        An ordinary versioned edit of each other item: the link is saved on it.
        """

        item_uuid = uuid.UUID(item_key)
        for other_key, gain in [*((k, True) for k in added), *((k, False) for k in removed)]:
            other = self._items_by_id.get(other_key)
            if other is None:
                continue
            links = set(other.related_ids)
            if gain:
                links.add(item_uuid)
            else:
                links.discard(item_uuid)
            if links == set(other.related_ids):
                continue
            updated = replace(
                other,
                related_ids=sorted_ids(links),
                updated_at=monotonic_timestamp_after(other.updated_at),
                version=other.version + 1,
            )
            self._reindex_item_replacement(other, updated)

    def create_item(self, payload: ItemCreate) -> Item:
        links = self._requested_links(payload.get("related_ids"), "related_ids", None)
        self._check_link_room(None, links, set())
        item = create_item_from_create(
            payload,
            locations_by_id=self._locations_by_id,
            known_statuses=self.status_slugs(),
            items_by_id=self._items_by_id,
        )
        if item.container_id is not None:
            self._check_container(None, str(item.container_id))
        if links:
            item = replace(item, related_ids=sorted_ids(uuid.UUID(k) for k in links))
        item = self._derive_containment(item, self._items_by_id)
        self._index_item(item)
        self._relink(str(item.id), added=links, removed=())
        LOGGER.debug(
            "Item created",
            extra={"op": "create_item", "item_id": str(item.id)},
        )
        return item

    def get_item(self, item_id: str | uuid.UUID) -> Item:
        item = self._items_by_id.get(str(item_id))
        if item is None:
            raise NotFoundError("item not found", key="item_not_found")
        return item

    def _item_at_version(self, item_id: str | uuid.UUID, expected_version: int | None) -> Item:
        """The stored item, refused when ``expected_version`` names another."""

        current = self.get_item(item_id)
        if expected_version is not None and current.version != expected_version:
            raise ConflictError(
                f"version conflict: expected {expected_version}, actual {current.version}",
                key="version_conflict",
                placeholders={"expected": expected_version, "actual": current.version},
            )
        return current

    def update_item(
        self, item_id: str | uuid.UUID, update: ItemUpdate, *, expected_version: int | None = None
    ) -> Item:
        current = self._item_at_version(item_id, expected_version)
        key = str(current.id)
        before = {str(r) for r in current.related_ids}
        added = self._requested_links(update.get("related_add"), "related_add", key)
        removed = {
            str(r)
            for r in parse_uuid4_list(update.get("related_remove"), field_name="related_remove")
        }
        links = (before | added) - removed
        self._check_link_room(key, links, before)
        updated = apply_item_update(
            current,
            update,
            locations_by_id=self._locations_by_id,
            known_statuses=self.status_slugs(),
            items_by_id=self._items_by_id,
        )
        if updated.container_id is not None and updated.container_id != current.container_id:
            self._check_container(key, str(updated.container_id))
        if links != before:
            updated = replace(updated, related_ids=sorted_ids(uuid.UUID(k) for k in links))
        updated = self._derive_containment(updated, self._items_by_id)
        self._reindex_item_replacement(current, updated)
        self._relink(key, added=links - before, removed=before - links)
        if self._contents_by_container_id.get(key) and _place_shown(current) != _place_shown(
            updated
        ):
            self._refresh_contents(key)
        LOGGER.debug(
            "Item updated",
            extra={
                "op": "update_item",
                "item_id": str(item_id),
                "old_version": current.version,
                "new_version": updated.version,
            },
        )
        return updated

    def delete_item(
        self,
        item_id: str | uuid.UUID,
        *,
        expected_version: int | None = None,
        contents: object = None,
    ) -> list[str]:
        """Delete an item, dropping its links from the items it was linked to.

        An item that holds others is refused unless ``contents`` says what
        becomes of them. ``"release"``: what it held directly takes its place,
        as an edit of each, and keeps whatever it holds in turn. ``"delete"``:
        everything inside it, at any depth, is deleted with it. Returns the ids
        of the contents deleted with it.
        """

        if contents not in (None, *CONTENTS_ON_DELETE):
            raise ValidationError(f"contents must be one of: {', '.join(CONTENTS_ON_DELETE)}")
        item = self._item_at_version(item_id, expected_version)
        key = str(item.id)
        direct = sorted(self._contents_by_container_id.get(key, ()))
        if direct and contents is None:
            raise ValidationError(
                "this item holds other items; move them out first, or release or delete them",
                key="item_has_contents",
                placeholders={"count": len(direct)},
            )
        gone = [key, *self.contents_below(key)] if contents == "delete" else [key]
        gone_items = [self._items_by_id[k] for k in gone]
        gone_ids = {it.id for it in gone_items}
        # Innermost first, so no item is unindexed while it still holds one.
        for gone_item in reversed(gone_items):
            self._unindex_item(gone_item)
        partners = {str(r) for it in gone_items for r in it.related_ids} - set(gone)
        # One edit per item left behind, however many of the deleted items it linked to.
        for partner_key in sorted(partners):
            partner = self._items_by_id[partner_key]
            kept = sorted_ids(r for r in partner.related_ids if r not in gone_ids)
            self._reindex_item_replacement(
                partner,
                replace(
                    partner,
                    related_ids=kept,
                    updated_at=monotonic_timestamp_after(partner.updated_at),
                    version=partner.version + 1,
                ),
            )
        if contents == "release":
            for content_key in direct:
                held = self._items_by_id[content_key]
                released = replace(
                    held,
                    location_id=item.location_id,
                    area_id=item.area_id,
                    container_id=item.container_id,
                    location_path=(
                        item.location_path if item.location_id is not None else EMPTY_LOCATION_PATH
                    ),
                    updated_at=monotonic_timestamp_after(held.updated_at),
                    version=held.version + 1,
                )
                self._reindex_item_replacement(
                    held, self._derive_containment(released, self._items_by_id)
                )
                self._refresh_contents(content_key)
        LOGGER.debug(
            "Item deleted",
            extra={"op": "delete_item", "item_id": str(item_id), "with_contents": len(gone) - 1},
        )
        return gone[1:]

    def adjust_quantity(
        self, item_id: str | uuid.UUID, delta: object, *, expected_version: int | None = None
    ) -> Item:
        # Typed `object` so the refusal names the field; a bool is not +/-1.
        if isinstance(delta, bool) or not isinstance(delta, int):
            raise ValidationError("delta must be an integer")
        new_q = self.get_item(item_id).quantity + delta
        return self.set_quantity(item_id, new_q, expected_version=expected_version)

    def set_quantity(
        self, item_id: str | uuid.UUID, quantity: int, *, expected_version: int | None = None
    ) -> Item:
        return self.update_item(
            item_id, ItemUpdate(quantity=quantity), expected_version=expected_version
        )

    def check_out(
        self,
        item_id: str | uuid.UUID,
        *,
        due_date: str | None,
        checkout_note: str | None = None,
        expected_version: int | None = None,
    ) -> Item:
        # A check-out names the whole check-out, so one without a note leaves none, also on an
        # item that is already out.
        update = ItemUpdate(checked_out=True, due_date=due_date, checkout_note=checkout_note)
        return self.update_item(item_id, update, expected_version=expected_version)

    def check_in(self, item_id: str | uuid.UUID, *, expected_version: int | None = None) -> Item:
        return self.update_item(
            item_id,
            ItemUpdate(checked_out=False, due_date=None),
            expected_version=expected_version,
        )

    def bump_reminder(
        self, item_id: str | uuid.UUID, *, today: date, expected_version: int | None = None
    ) -> Item:
        """Mark a recurring reminder done and move it on to its next occurrence.

        The one write that moves `reminder_date` without re-anchoring the series,
        so a series on the 31st returns to the 31st in every month that has one.
        Counted from the later of the stored occurrence and `today` (the
        household's day, which the caller supplies), so a long-missed reminder
        lands on its next future occurrence. Otherwise an ordinary versioned edit.
        """

        current = self.get_item(item_id)
        if current.reminder_date is None:
            raise ValidationError("item has no reminder to bump", key="reminder_missing")
        if current.reminder_interval is None:
            raise ValidationError(
                "a reminder with no interval has no next occurrence; clear it instead",
                key="reminder_without_interval",
            )

        anchor = _parse_reminder_date(current.reminder_anchor or current.reminder_date, "anchor")
        occurrence = _parse_reminder_date(current.reminder_date, "date")
        following = next_occurrence_after(anchor, current.reminder_interval, max(occurrence, today))

        self._item_at_version(item_id, expected_version)
        moved = apply_item_update(
            current,
            ItemUpdate(reminder_date=following.isoformat()),
            locations_by_id=self._locations_by_id,
            known_statuses=self.status_slugs(),
        )
        # The update rules re-anchor a series on a new date; a bump keeps the anchor.
        updated = replace(moved, reminder_anchor=current.reminder_anchor)
        self._reindex_item_replacement(current, updated)
        return updated

    def _replace_attachments(
        self,
        item_id: str | uuid.UUID,
        attachments: Iterable[AttachmentMeta],
        expected_version: int | None,
    ) -> Item:
        """Swap an item's attachment list, as an ordinary versioned item edit.

        Not routed through ``apply_item_update``: ``ItemUpdate`` has no
        ``attachments`` key, so only the attachment commands write it.
        """

        current = self._item_at_version(item_id, expected_version)
        updated = replace(
            current,
            attachments=tuple(attachments),
            updated_at=monotonic_timestamp_after(current.updated_at),
            version=current.version + 1,
        )
        self._reindex_item_replacement(current, updated)
        return updated

    def add_attachment(
        self,
        item_id: str | uuid.UUID,
        meta: AttachmentMeta,
        *,
        max_per_kind: int | None = None,
        expected_version: int | None = None,
    ) -> Item:
        """Append attachment metadata, last among its kind, and return the item.

        ``max_per_kind`` caps how many of this kind an item may carry. The
        position is assigned here, since ``meta.order`` would tie with the cover.
        """

        current = self.get_item(item_id)
        same_kind = sum(1 for a in current.attachments if a.kind == meta.kind)
        if max_per_kind is not None and same_kind >= max_per_kind:
            raise ValidationError(
                f"item already has {max_per_kind} attachment(s) of kind '{meta.kind}'",
                key="attachment_limit",
                placeholders={"max": max_per_kind},
            )
        return self._replace_attachments(
            item_id,
            [*current.attachments, replace(meta, order=same_kind)],
            expected_version=expected_version,
        )

    def remove_attachment(
        self,
        item_id: str | uuid.UUID,
        attachment_id: str | uuid.UUID,
        *,
        expected_version: int | None = None,
    ) -> tuple[Item, AttachmentMeta]:
        """Drop one attachment entry, returning the item and the removed metadata.

        The caller deletes the file the metadata names; nothing else records it.
        """

        current = self.get_item(item_id)
        wanted = str(attachment_id)
        removed = next((a for a in current.attachments if str(a.id) == wanted), None)
        if removed is None:
            raise NotFoundError("attachment not found", key="attachment_not_found")
        remaining = [a for a in current.attachments if str(a.id) != wanted]
        updated = self._replace_attachments(item_id, remaining, expected_version=expected_version)
        return updated, removed

    def update_attachment(
        self,
        item_id: str | uuid.UUID,
        attachment_id: str | uuid.UUID,
        *,
        title: str,
        expected_version: int | None = None,
    ) -> Item:
        """Retitle one attachment. The file on disk is untouched."""

        current = self.get_item(item_id)
        wanted = str(attachment_id)
        if not any(str(a.id) == wanted for a in current.attachments):
            raise NotFoundError("attachment not found", key="attachment_not_found")
        rewritten = [
            replace(a, title=title.strip()) if str(a.id) == wanted else a
            for a in current.attachments
        ]
        return self._replace_attachments(item_id, rewritten, expected_version=expected_version)

    def reorder_attachments(
        self,
        item_id: str | uuid.UUID,
        kind: str,
        attachment_ids: Sequence[str],
        *,
        expected_version: int | None = None,
    ) -> Item:
        """Renumber one kind's attachments; the other kind keeps its numbering."""

        attachment_ids = require_string_list(attachment_ids, field_name="attachment_ids")
        current = self.get_item(item_id)
        of_kind = {str(a.id) for a in current.attachments if a.kind == kind}
        if len(set(attachment_ids)) != len(attachment_ids):
            raise ValidationError(
                f"reorder must name every attachment of kind '{kind}' exactly once"
            )
        # Another set was read before an attachment was added or removed: stale.
        if set(attachment_ids) != of_kind:
            raise ConflictError(
                f"reorder must name every attachment of kind '{kind}' exactly once",
                key="attachment_order_stale",
            )
        positions = {att_id: order for order, att_id in enumerate(attachment_ids)}
        rewritten = [
            replace(a, order=positions[str(a.id)]) if a.kind == kind else a
            for a in current.attachments
        ]
        return self._replace_attachments(item_id, rewritten, expected_version=expected_version)

    def item_ids(self) -> frozenset[str]:
        """The id of every item held, as the media tree names their directories."""

        return frozenset(self._items_by_id)

    def iter_attachments(self) -> Iterable[tuple[str, AttachmentMeta]]:
        for item_key, item in self._items_by_id.items():
            for attachment in item.attachments:
                yield item_key, attachment

    def find_attachment(self, item_id: str, attachment_id: str) -> AttachmentMeta | None:
        """Look one attachment up by both ids, or ``None`` when nothing owns it.

        The media view resolves files through here, so an id no metadata claims
        never reaches the filesystem.
        """

        item = self._items_by_id.get(item_id)
        if item is None:
            return None
        return next((a for a in item.attachments if str(a.id) == attachment_id), None)

    def _relation_buckets(self, flt: ItemFilter) -> list[set[str]]:
        """The ids ``container_id`` and ``related_to`` narrow to, from the item they name."""

        buckets: list[set[str]] = []
        container_key = flt.get("container_id")
        if isinstance(container_key, str):
            buckets.append(self._contents_by_container_id.get(container_key.strip(), set()))
        related_key = flt.get("related_to")
        if isinstance(related_key, str):
            linked = self._items_by_id.get(related_key.strip())
            buckets.append({str(r) for r in linked.related_ids} if linked is not None else set())
        return buckets

    def _matching_items(self, flt: ItemFilter | None) -> list[Item]:
        """The items ``flt`` keeps, narrowed through the indexes before the scan.

        ``q`` is never indexed: it matches mid-word, which no bucket can narrow.
        """

        if not flt:
            return list(self._items_by_id.values())

        buckets: list[set[str]] = []
        # Only `None` means no area filter. The area is applied here and nowhere
        # else, so a value naming no bucket must answer with no items.
        area_id = flt.get("area_id")
        if area_id is not None:
            buckets.append(self._items_by_area_id.get(str(area_id).strip(), set()))
        location_keys = [key for key in selected_location_ids(flt) if key]
        if location_keys:
            if flt.get("include_subtree"):
                buckets.append(set().union(*(self._subtree_item_ids(k) for k in location_keys)))
            else:
                buckets.append(
                    set().union(*(self._items_by_location_id.get(k, ()) for k in location_keys))
                )
        category_keys = selected_categories(flt)
        if category_keys:
            buckets.append(
                set().union(*(self._category_to_item_ids.get(k, ()) for k in category_keys))
            )
        # Only non-default known statuses are bucketed; the scan refuses an unknown one.
        status = flt.get("status")
        if (
            isinstance(status, str)
            and status != DEFAULT_ITEM_STATUS
            and status in self._statuses_by_slug
        ):
            buckets.append(self._status_to_item_ids.get(status, set()))
        # `tags_all` is not indexed: an N-way intersection costs more than the scan.
        tags = selected_tags(flt, "tags_any") if flt.get("tags_any") else []
        if tags:
            buckets.append(set().union(*(self._tags_to_item_ids.get(t, ()) for t in tags)))
        if flt.get("checked_out") is True:
            buckets.append(self._checked_out_item_ids)
        if flt.get("low_stock_only"):
            buckets.append(self._low_stock_item_ids)
        buckets.extend(self._relation_buckets(flt))

        source: Iterable[Item] = self._items_by_id.values()
        if buckets:
            buckets.sort(key=len)
            ids = buckets[0].intersection(*buckets[1:])
            source = [self._items_by_id[i] for i in ids]
        return filter_items(
            source, flt, today=today_local_date(), known_statuses=self.status_slugs()
        )

    def list_items(
        self,
        *,
        flt: ItemFilter | None = None,
        sort: Sort | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> PageResult:
        sorted_items = sort_items(self._matching_items(flt), sort)
        # Groups low-stock items first, keeping the sort within each group. The
        # cursor has to describe this order, so paginate is told about it.
        low_stock_first = bool(flt and flt.get("low_stock_first"))
        if low_stock_first:
            sorted_items.sort(key=lambda it: not item_is_low_stock(it))
        if sort is None:
            sort = DEFAULT_SORT
        total = len(sorted_items)

        if limit is None or limit <= 0:
            return {"items": sorted_items, "next_cursor": None, "total": total}

        page, next_cursor = paginate(
            sorted_items, sort, limit, cursor, low_stock_first=low_stock_first
        )
        return {"items": page, "next_cursor": next_cursor, "total": total}

    @property
    def low_stock_item_ids(self) -> frozenset[str]:
        """A snapshot of the low-stock ids, which the bus events diff across a write."""

        return frozenset(self._low_stock_item_ids)

    def get_counts(self) -> dict[str, Any]:
        """Aggregate counts for ``haventory/stats``, ``haventory/health`` and events.

        One day serves every date count, so a call spanning midnight
        answers about one day. None of them is indexed: each moves with the
        calendar, with no mutation to invalidate a bucket.
        """

        day = today_local_date().isoformat()
        # A due date exists only on a checked-out item, so its counts walk those.
        checked_out = [self._items_by_id[iid] for iid in self._checked_out_item_ids]
        # The other three share one walk over the whole inventory.
        inspection_overdue = inspection_due = reminder_due = not_placed = 0
        for it in self._items_by_id.values():
            not_placed += it.location_id is None and it.area_id is None and it.container_id is None
            inspection_overdue += item_inspection_is_overdue(it, day=day)
            inspection_due += item_inspection_is_due(it, day=day)
            reminder_due += item_reminder_is_due(it, day=day)
        return {
            "items_total": len(self._items_by_id),
            "low_stock_count": len(self._low_stock_item_ids),
            "checked_out_count": len(self._checked_out_item_ids),
            "overdue_count": sum(item_is_overdue(it, day=day) for it in checked_out),
            "checked_out_due_count": sum(item_is_due(it, day=day) for it in checked_out),
            "inspection_overdue_count": inspection_overdue,
            "inspection_due_count": inspection_due,
            "reminder_due_count": reminder_due,
            "status_counts": {
                slug: self.count_items_with_status(slug) for slug in self._statuses_by_slug
            },
            "locations_total": len(self._locations_by_id),
            "no_location_count": not_placed,
        }

    def count_matching_by_location(self, flt: ItemFilter | None = None) -> dict[str | None, int]:
        """Count filter matches by the location each item is in (``None`` for none).

        An item inside another counts where its outermost container is. Direct
        counts: a caller wanting subtree totals rolls them up.
        """

        counts: dict[str | None, int] = {}
        for item in self._matching_items(flt):
            placed = item.placed_location_id
            key = str(placed) if placed is not None else None
            counts[key] = counts.get(key, 0) + 1
        return counts

    def count_items_placed_in_areas(
        self, flt: ItemFilter | None = None
    ) -> dict[str, tuple[int, int | None]]:
        """Per area, the items placed directly in it, and how many ``flt`` keeps.

        Only an item with no location counts: one in a location belongs to
        the tree, whose area is Home Assistant's to move. An area appears while
        it holds an item, whether or not Home Assistant still knows it. The
        second number is ``None`` when no filter was sent.
        """

        matching: dict[str, int] | None = None
        if flt is not None:
            matching = {}
            for item in self._matching_items(flt):
                area = item.placed_area_id
                if item.placed_location_id is None and area is not None:
                    matching[area] = matching.get(area, 0) + 1
        direct: dict[str, int] = {}
        for area, ids in self._items_by_area_id.items():
            count = sum(1 for key in ids if self._items_by_id[key].placed_location_id is None)
            if count:
                direct[area] = count
        return {
            area: (count, None if matching is None else matching.get(area, 0))
            for area, count in direct.items()
        }

    def get_location_item_counts(self, location_id: str | uuid.UUID) -> dict[str, int]:
        """Items directly in a location, and in it or any descendant."""
        key = str(location_id)
        if key not in self._locations_by_id:
            raise NotFoundError("location not found", key="location_not_found")
        return {
            "direct": len(self._items_by_location_id.get(key, set())),
            "subtree": len(self._subtree_item_ids(key)),
        }

    def _count_facets_matching(
        self, flt: ItemFilter
    ) -> tuple[dict[str, int], dict[str, int], dict[str, int]]:
        """Tally categories (casefolded, as indexed), tags and statuses over the matches.

        Statuses are tallied with ``flt``'s own ``status`` left out, so the picked
        status does not zero every other row; categories and tags keep it, so a
        picked status still narrows them. One request carries both meanings, so
        the caller cannot drop the key for one tally alone.
        """

        matches = self._matching_items(flt)
        by_category: dict[str, int] = {}
        by_tag: dict[str, int] = {}
        for item in matches:
            key = (item.category or "").strip().casefold()
            if key:
                by_category[key] = by_category.get(key, 0) + 1
            for tag in item.tags:
                by_tag[tag] = by_tag.get(tag, 0) + 1

        # Runs after the full filter, which has already refused an unknown status.
        if "status" in flt:
            without_status = flt.copy()
            del without_status["status"]
            matches = self._matching_items(without_status)
        by_status: dict[str, int] = {}
        for item in matches:
            by_status[item.status] = by_status.get(item.status, 0) + 1
        return by_category, by_tag, by_status

    def get_distinct_field_values(self, flt: ItemFilter | None = None) -> dict[str, object]:
        """Return distinct categories, tags, statuses, and custom-field keys.

        Categories group case-insensitively, displayed in their most frequent
        casing (ties alphabetical). Statuses list only the slugs some item
        carries. With ``flt``, each category, tag and status entry also carries
        ``matching_count``; ``count`` stays whole-inventory and no entry is
        dropped, because the same payload feeds autocomplete.
        ``custom_field_keys`` is never filtered.
        """

        matching_categories, matching_tags, matching_statuses = (
            self._count_facets_matching(flt) if flt is not None else (None, None, None)
        )

        categories: list[dict[str, object]] = []
        for key, item_ids in self._category_to_item_ids.items():
            originals: dict[str, int] = {}
            for item_id in item_ids:
                raw = (self._items_by_id[item_id].category or "").strip()
                if raw:
                    originals[raw] = originals.get(raw, 0) + 1
            display = max(sorted(originals), key=lambda o: originals[o]) if originals else key
            entry: dict[str, object] = {"value": display, "count": len(item_ids)}
            if matching_categories is not None:
                entry["matching_count"] = matching_categories.get(key, 0)
            categories.append(entry)
        categories.sort(key=lambda c: str(c["value"]).casefold())

        tags: list[dict[str, object]] = []
        for tag, item_ids in self._tags_to_item_ids.items():
            tag_entry: dict[str, object] = {"value": tag, "count": len(item_ids)}
            if matching_tags is not None:
                tag_entry["matching_count"] = matching_tags.get(tag, 0)
            tags.append(tag_entry)
        tags.sort(key=lambda t: str(t["value"]).casefold())

        # The default status has no bucket: whether any item carries it is the remainder.
        carried = set(self._status_to_item_ids)
        if self.count_items_with_status(DEFAULT_ITEM_STATUS):
            carried.add(DEFAULT_ITEM_STATUS)
        statuses: list[dict[str, object]] = []
        for slug in carried:
            status_entry: dict[str, object] = {
                "value": slug,
                "count": self.count_items_with_status(slug),
            }
            if matching_statuses is not None:
                status_entry["matching_count"] = matching_statuses.get(slug, 0)
            statuses.append(status_entry)
        statuses.sort(key=lambda s: str(s["value"]).casefold())

        custom_keys: set[str] = set()
        for item in self._items_by_id.values():
            for cf_key in item.custom_fields:
                if isinstance(cf_key, str) and cf_key.strip():
                    custom_keys.add(cf_key)
        custom_field_keys = sorted(custom_keys, key=lambda k: k.casefold())

        return {
            "categories": categories,
            "tags": tags,
            "statuses": statuses,
            "custom_field_keys": custom_field_keys,
        }

    def create_location(
        self,
        *,
        name: str,
        parent_id: str | uuid.UUID | None = None,
        area_id: str | None = None,
    ) -> Location:
        name = validate_write_name(name)
        parent = parse_uuid4(parent_id, field_name="parent_id") if parent_id is not None else None
        if parent is not None and str(parent) not in self._locations_by_id:
            raise ValidationError(
                "parent_id must reference an existing location", key="parent_not_found"
            )
        parsed_area, _ = self._parse_area_change(area_id, None)
        lineage = (
            location_chain_to_root(parent, locations_by_id=self._locations_by_id)
            if parent is not None
            else []
        )

        # A tree's area lives on its root, so a new node carries none of its own;
        # a requested area is propagated once the node exists.
        unplaced = Location(id=new_uuid4(), parent_id=parent, name=name)
        new_loc = replace(unplaced, path=build_location_path([*lineage, unplaced]))
        new_key = str(new_loc.id)
        self._add_location(new_loc)
        if parsed_area is not None:
            self._propagate_area_to_root(new_key, parsed_area)

        LOGGER.debug(
            "Location created",
            extra={"op": "create_location", "location_id": new_key},
        )
        # A new leaf holds no item, so no subtree bucket changes.
        return self._locations_by_id[new_key]

    def get_location(self, location_id: str | uuid.UUID) -> Location:
        loc = self._locations_by_id.get(str(location_id))
        if loc is None:
            raise NotFoundError("location not found", key="location_not_found")
        return loc

    def iter_locations(self) -> Iterator[Location]:
        return iter(self._locations_by_id.values())

    def iter_items(self) -> Iterator[Item]:
        """Every item, in no particular order, for a reader that orders its own output."""

        return iter(self._items_by_id.values())

    def children_of(self, parent_id: str | uuid.UUID | None) -> frozenset[str]:
        """The ids directly under ``parent_id`` (``None`` for the roots), as a copy."""

        key = str(parent_id) if parent_id is not None else None
        return frozenset(self._children_ids_by_parent_id.get(key, frozenset()))

    def update_location(
        self,
        location_id: str | uuid.UUID,
        *,
        name: str | None = None,
        parent_id: str | uuid.UUID | Unset | None = UNSET,
        area_id: str | Unset | None = UNSET,
    ) -> Location:
        """Rename a location, move it, set its area, or all three.

        ``UNSET`` leaves ``parent_id`` / ``area_id`` alone; ``None`` moves the
        location to the root / clears the area. An area goes to the tree's root.
        """

        key = str(location_id)
        loc = self.get_location(key)
        updated_name = validate_write_name(name) if name is not None else loc.name
        parent_changed, target_parent_id = self._parse_new_parent(parent_id, loc.parent_id)
        parsed_area, area_change_requested = self._parse_area_change(area_id, loc.area_id)

        if parent_changed:
            self._validate_parent_move(location_key=key, target_parent_id=target_parent_id)

        # Everything that can refuse has refused by here; the parent link is
        # written first, then the paths derived from it.
        if parent_changed:
            self._remove_from_bucket(
                self._children_ids_by_parent_id,
                str(loc.parent_id) if loc.parent_id is not None else None,
                key,
            )
            self._add_to_bucket(
                self._children_ids_by_parent_id,
                str(target_parent_id) if target_parent_id is not None else None,
                key,
            )

        self._locations_by_id[key] = replace(loc, name=updated_name, parent_id=target_parent_id)

        # Only a rename or a move changes a path, so only they pay for the
        # subtree walk; an area reassignment must not.
        if parent_changed or updated_name != loc.name:
            self._rebuild_paths_for_subtree(key)
            self._update_items_location_paths_for_locations(
                {key, *self._collect_descendant_ids(key)}
            )

        if area_change_requested:
            self._propagate_area_to_root(key, parsed_area)
        elif parent_changed and target_parent_id is not None and loc.area_id is not None:
            # A root that stops being one gives its area up to the tree it joins.
            self._propagate_area_to_root(key, self.effective_area_id(str(target_parent_id)))

        LOGGER.debug(
            "Location updated",
            extra={
                "op": "update_location",
                "location_id": key,
                "moved": bool(parent_changed),
            },
        )
        return self._locations_by_id[key]

    def _rebucket_items_for_subtree_area_change(self, root_key: str) -> None:
        for loc_id in (root_key, *self._collect_descendant_ids(root_key)):
            eff_area = self.effective_area_id(loc_id)
            for item_id in self._items_by_location_id.get(loc_id, ()):
                self._remove_item_from_all_area_buckets(item_id)
                if eff_area is not None:
                    self._add_to_bucket(self._items_by_area_id, eff_area, item_id)

    def delete_location(self, location_id: str | uuid.UUID) -> None:
        key = str(location_id)
        loc = self.get_location(key)
        if self._children_ids_by_parent_id.get(key):
            raise ValidationError(
                "cannot delete a location that has child locations", key="location_has_children"
            )
        if self._items_by_location_id.get(key):
            raise ValidationError(
                "cannot delete a location that contains items", key="location_has_items"
            )

        self._remove_location(loc)
        LOGGER.debug(
            "Location deleted",
            extra={"op": "delete_location", "location_id": key},
        )
        # The refusals above leave only an empty leaf, which no subtree bucket
        # counts and which has no bucket of its own.

    def export_state(self) -> dict[str, Any]:
        """The storage payload: ``items``, ``locations`` and ``statuses``, id-keyed.

        ``async_persist_repo`` saves exactly this, so a collection omitted here
        is erased by the next save; ``test_store_write_and_reload_roundtrip`` in
        ``tests/integration/test_persistence.py`` pins that. Each item row is the
        record's own ``stored_form``, so a caller reads the payload and never
        edits it. Item rows carry no ``location_path``: ``load_state`` derives it
        from the location rows. Nor do they carry a key at its default, so a
        reader that needs every key goes through ``models.full_item_row``.
        """

        return {
            "items": {
                key: self._items_by_id[key].stored_form() for key in sorted(self._items_by_id)
            },
            "locations": {
                key: self._locations_by_id[key].to_dict() for key in sorted(self._locations_by_id)
            },
            "statuses": {
                slug: serialize_status_definition(self._statuses_by_slug[slug])
                for slug in sorted(self._statuses_by_slug)
            },
        }

    def load_state(self, data: dict[str, Any]) -> None:
        """Replace the repository's content with a persisted payload.

        What cannot be read goes into ``last_load_report``, on which setup
        refuses rather than loading a partial dataset over a repairable file.
        """

        self._reset_state()
        # Statuses first, or the tolerant status read would rewrite every item
        # on a custom status to the default.
        self._load_statuses(data.get("statuses"))
        # Locations before items, so items can reference them.
        dropped_location_ids = load_rows(
            data.get("locations") or {},
            lambda key, row: self._add_location(Location.from_dict(row, fallback_id=key)),
            op="load_state_locations",
            id_field="location_id",
            what="location",
        )
        # Before the re-root, so a location that loses its parent comes up as a
        # root without an area, like every other location that sat below one.
        self._drop_areas_below_roots()
        missing_parent = self._reroot_locations_missing_parent()
        self._derive_location_paths()
        known_statuses = self.status_slugs()
        missing_location: list[tuple[str, str, PlaceBreak]] = []
        loaded: dict[str, Item] = {}

        def load_item(key: str, row: Any) -> None:
            item = Item.from_dict(
                row,
                known_statuses=known_statuses,
                fallback_id=key,
                locations_by_id=self._locations_by_id,
            )
            if item.location_id is not None and str(item.location_id) not in self._locations_by_id:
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
            self._index_item(self._derive_containment(item, loaded))
        cycle_members, blocked_below = self._unrooted_location_ids()
        self._last_load_report = LoadReport(
            dropped_item_ids=tuple(dropped_item_ids),
            dropped_location_ids=tuple(dropped_location_ids),
            cyclic_location_ids=cycle_members,
            unrooted_location_ids=blocked_below,
            locations_missing_parent=missing_parent,
            items_missing_location=tuple(missing_location),
        )

    def _drop_areas_below_roots(self) -> None:
        """Clear the ``area_id`` of every location that has a parent.

        Only a root holds a tree's area, but a stored or imported row can still
        carry one on a nested location, left there by an older build's move.
        ``effective_area_id`` would read it ahead of the root's and file the
        items below it in an area the tree is not in.
        """

        dropped = 0
        for key, loc in list(self._locations_by_id.items()):
            if loc.parent_id is not None and loc.area_id is not None:
                self._locations_by_id[key] = replace(loc, area_id=None)
                dropped += 1
        if dropped:
            LOGGER.debug(
                "Dropped areas held below a root",
                extra={"op": "load_state_locations", "count": dropped},
            )

    def _reroot_locations_missing_parent(self) -> tuple[tuple[str, str], ...]:
        """Make a root of each location whose ``parent_id`` names no loaded location.

        A lossy load drops an unreadable row, and its children keep naming it.
        The tree never reaches such a location, and every item write under it
        refuses, since each rebuilds the path from the tree. Re-rooting keeps
        the location with its subtree and items, and runs before paths are
        derived and items load. A loop member's parent always exists, so this
        never takes a location the cycle report names. The area needs nothing:
        only a root holds one, and a location that sat below another had none.
        """

        missing: list[tuple[str, str]] = []
        for key, loc in list(self._locations_by_id.items()):
            if loc.parent_id is None or str(loc.parent_id) in self._locations_by_id:
                continue
            missing.append((key, str(loc.parent_id)))
            self._remove_from_bucket(self._children_ids_by_parent_id, str(loc.parent_id), key)
            self._locations_by_id[key] = replace(loc, parent_id=None)
            self._add_to_bucket(self._children_ids_by_parent_id, None, key)
        return tuple(missing)

    def _derive_location_paths(self) -> None:
        """Rebuild every location's path from the parent links just loaded.

        An item's path is its location's, so a stale saved location path would
        otherwise reach every item in it. A location whose chain never reaches
        a root keeps the path it was saved with: the load report names it, and
        no path can be built for it.
        """

        for key in list(self._locations_by_id):
            try:
                path = build_location_path_from_map(key, locations_by_id=self._locations_by_id)
            except ValidationError:
                continue
            self._locations_by_id[key] = replace(self._locations_by_id[key], path=path)

    def _reset_state(self) -> None:
        """Drop every store and index; the one place the fields are listed."""

        self._items_by_id: dict[str, Item] = {}
        self._locations_by_id: dict[str, Location] = {}
        self._statuses_by_slug: dict[str, StatusDefinition] = seed_status_definitions()

        # Item indexes
        self._tags_to_item_ids: dict[str, set[str]] = {}
        self._category_to_item_ids: dict[str, set[str]] = {}
        # Only non-default statuses are bucketed: "ok" would mirror the item map.
        self._status_to_item_ids: dict[str, set[str]] = {}
        self._checked_out_item_ids: set[str] = set()
        self._low_stock_item_ids: set[str] = set()
        # Keyed by the location an item is in directly or through its containers.
        self._items_by_location_id: dict[str, set[str]] = {}
        # Each container's direct contents.
        self._contents_by_container_id: dict[str, set[str]] = {}
        # Area index
        self._items_by_area_id: dict[str, set[str]] = {}
        # Location tree index
        self._children_ids_by_parent_id: dict[str | None, set[str]] = {}

        self._last_load_report = LoadReport()

    def _load_statuses(self, raw: object) -> None:
        """Read the ``statuses`` collection: the stored map or an export's list.

        An unreadable definition is skipped rather than failing the load, and
        ``ok`` is always re-seeded, since every item falls back to it.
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
            self._statuses_by_slug = loaded
        self._statuses_by_slug.setdefault(
            DEFAULT_ITEM_STATUS, seed_status_definitions()[DEFAULT_ITEM_STATUS]
        )

    def snapshot(self) -> RepositorySnapshot:
        """Everything ``restore`` needs to put the repository back as it is now.

        Shallow by design, so a write pays for copying three maps of references
        and never for copying records or indexes: the records are frozen, so a
        write replaces an ``Item``, ``Location`` or ``StatusDefinition`` rather
        than editing one.
        """

        return RepositorySnapshot(
            items=dict(self._items_by_id),
            locations=dict(self._locations_by_id),
            statuses=dict(self._statuses_by_slug),
            load_report=self._last_load_report,
        )

    def restore(self, snapshot: RepositorySnapshot, *, if_changed: bool = False) -> None:
        """Put back the records ``snapshot`` saw and rebuild every index from them.

        The rebuild walks the whole inventory. ``if_changed`` skips it while
        every record is still the very one the snapshot saw, which is right
        only after a refusal: a refusal is raised before its write touches
        anything, while any other exception may have left an index half-edited
        under unchanged records.
        """

        if if_changed and all(
            current.keys() == saved.keys()
            and all(current[key] is record for key, record in saved.items())
            for current, saved in (
                (self._items_by_id, snapshot.items),
                (self._locations_by_id, snapshot.locations),
                (self._statuses_by_slug, snapshot.statuses),
            )
        ):
            return
        self._reset_state()
        self._statuses_by_slug = dict(snapshot.statuses)
        self._index_records(snapshot.locations.values(), snapshot.items.values())
        self._last_load_report = snapshot.load_report

    def _index_records(self, locations: Iterable[Location], items: Iterable[Item]) -> None:
        """Fill an emptied repository; locations first, which items resolve against."""

        for loc in locations:
            self._add_location(loc)
        for item in items:
            self._index_item(item)

    @staticmethod
    def from_state(data: dict[str, Any]) -> Repository:
        repo = Repository()
        repo.load_state(data)
        return repo


def _cut_broken_containers(items: dict[str, Item]) -> list[tuple[str, str, PlaceBreak]]:
    """Unplace each item whose container chain never reaches a placed item.

    A chain breaks on a container the load does not hold (its row was
    unreadable), loops back on itself, or runs deeper than
    ``CONTAINER_MAX_DEPTH``; no write makes any of them. The item whose own
    ``container_id`` breaks the chain is cut, first in id order, until every
    chain holds, so the items below it keep their place inside it. Returns
    ``(item id, container id, reason)`` for each one cut, which the load reports
    as an item whose place is gone.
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
    """Make every link name a loaded item other than its own, on both sides.

    Writes always save both halves; a load meets one half alone only where the
    other item's row was unreadable or the file was edited by hand. A link to
    an item the load does not hold is dropped, and a half link is completed
    rather than dropped, which keeps what the file says.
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
