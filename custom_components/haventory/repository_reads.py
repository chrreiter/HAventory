"""The questions a repository answers: records by id, filtered lists, counts and facets."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable, Iterator, Mapping
from typing import Any

from .exceptions import ConflictError, NotFoundError
from .inventory_index import InventoryIndex
from .models import DEFAULT_ITEM_STATUS, AttachmentMeta, Item, Location, StatusDefinition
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
from .text import category_key, normalize_text_for_sort
from .timestamps import today_local_date


def _ids_under_any(buckets: Mapping[str, set[str]], keys: Iterable[str]) -> set[str]:
    """The ids filed under at least one of ``keys``."""

    return set().union(*(buckets.get(key, ()) for key in keys))


class RepositoryReads:
    """Every read, over one ``InventoryIndex``. ``Repository`` adds the writes."""

    def __init__(self) -> None:
        self._index = InventoryIndex()
        #: Area id to name, read afresh for each search. Home Assistant owns the names, so setup
        #: sets this.
        self.area_names: Callable[[], Mapping[str, str]] = dict

    def status_slugs(self) -> frozenset[str]:
        return frozenset(self._index.statuses_by_slug)

    def list_statuses(self) -> list[StatusDefinition]:
        """Status definitions in display order, ties broken by slug."""

        return sorted(self._index.statuses_by_slug.values(), key=lambda d: (d.order, d.slug))

    def count_items_with_status(self, slug: str) -> int:
        """How many items carry a slug; the default is everything not bucketed."""

        if slug == DEFAULT_ITEM_STATUS:
            flagged = sum(len(ids) for ids in self._index.status_to_item_ids.values())
            return len(self._index.items_by_id) - flagged
        return len(self._index.status_to_item_ids.get(slug, set()))

    def get_item(self, item_id: str | uuid.UUID) -> Item:
        item = self._index.items_by_id.get(str(item_id))
        if item is None:
            raise NotFoundError("item not found", key="item_not_found")
        return item

    def item_at_version(self, item_id: str | uuid.UUID, expected_version: int | None) -> Item:
        """The stored item, refused when ``expected_version`` names another."""

        current = self.get_item(item_id)
        if expected_version is not None and current.version != expected_version:
            raise ConflictError(
                f"version conflict: expected {expected_version}, actual {current.version}",
                key="version_conflict",
                placeholders={"expected": expected_version, "actual": current.version},
            )
        return current

    def iter_items(self) -> Iterator[Item]:
        """Every item, in no particular order, for a reader that orders its own output."""

        return iter(self._index.items_by_id.values())

    def item_ids(self) -> frozenset[str]:
        """The id of every item held, as the media tree names their directories."""

        return frozenset(self._index.items_by_id)

    def contents_below(self, item_id: str | uuid.UUID) -> list[str]:
        """The ids of every item inside this one, at any depth, containers first."""

        return self._index.contents_below(str(item_id))

    def content_count(self, item_id: str | uuid.UUID) -> int:
        """How many items sit directly inside this one."""

        return len(self._index.contents_by_container_id.get(str(item_id), ()))

    def iter_attachments(self) -> Iterable[tuple[str, AttachmentMeta]]:
        for item_key, item in self._index.items_by_id.items():
            for attachment in item.attachments:
                yield item_key, attachment

    def find_attachment(self, item_id: str, attachment_id: str) -> AttachmentMeta | None:
        """Look up an attachment by both ids, or ``None``. The media view resolves files only
        through here.
        """

        item = self._index.items_by_id.get(item_id)
        if item is None:
            return None
        return next((a for a in item.attachments if str(a.id) == attachment_id), None)

    def get_location(self, location_id: str | uuid.UUID) -> Location:
        loc = self._index.locations_by_id.get(str(location_id))
        if loc is None:
            raise NotFoundError("location not found", key="location_not_found")
        return loc

    def iter_locations(self) -> Iterator[Location]:
        return iter(self._index.locations_by_id.values())

    def children_of(self, parent_id: str | uuid.UUID | None) -> frozenset[str]:
        """The ids directly under ``parent_id`` (``None`` for the roots), as a copy."""

        key = str(parent_id) if parent_id is not None else None
        return frozenset(self._index.children_ids_by_parent_id.get(key, frozenset()))

    def effective_area_id(self, location_key: str) -> str | None:
        """The first ``area_id`` from the location upward, or ``None``. Never read a location's
        own ``area_id``.
        """

        return self._index.effective_area_id(location_key)

    def _relation_buckets(self, flt: ItemFilter) -> list[set[str]]:
        """The ids ``container_id`` and ``related_to`` narrow to, from the item they name."""

        buckets: list[set[str]] = []
        container_key = flt.get("container_id")
        if isinstance(container_key, str):
            buckets.append(self._index.contents_by_container_id.get(container_key.strip(), set()))
        related_key = flt.get("related_to")
        if isinstance(related_key, str):
            linked = self._index.items_by_id.get(related_key.strip())
            buckets.append({str(r) for r in linked.related_ids} if linked is not None else set())
        return buckets

    def _index_buckets(self, flt: ItemFilter) -> list[set[str]]:
        """The id sets the indexes hold for ``flt``; a match is in every one of them."""

        index = self._index
        buckets: list[set[str]] = []
        # Only `None` means no area filter. The area is applied here and nowhere
        # else, so a value naming no bucket must answer with no items.
        area_id = flt.get("area_id")
        if area_id is not None:
            buckets.append(index.items_by_area_id.get(str(area_id).strip(), set()))
        location_keys = [key for key in selected_location_ids(flt) if key]
        if location_keys:
            if flt.get("include_subtree"):
                buckets.append(set().union(*(index.subtree_item_ids(k) for k in location_keys)))
            else:
                buckets.append(_ids_under_any(index.items_by_location_id, location_keys))
        category_keys = selected_categories(flt)
        if category_keys:
            buckets.append(_ids_under_any(index.category_to_item_ids, category_keys))
        # Only non-default known statuses are bucketed; the scan refuses an unknown one.
        status = flt.get("status")
        if (
            isinstance(status, str)
            and status != DEFAULT_ITEM_STATUS
            and status in index.statuses_by_slug
        ):
            buckets.append(index.status_to_item_ids.get(status, set()))
        # `tags_all` is not indexed: an N-way intersection costs more than the scan.
        tags = selected_tags(flt, "tags_any")
        if tags:
            buckets.append(_ids_under_any(index.tags_to_item_ids, tags))
        if flt.get("checked_out") is True:
            buckets.append(index.checked_out_item_ids)
        if flt.get("low_stock_only"):
            buckets.append(index.low_stock_item_ids)
        return [*buckets, *self._relation_buckets(flt)]

    def _matching_items(self, flt: ItemFilter | None) -> list[Item]:
        """The items ``flt`` keeps, narrowed by the indexes first. ``q`` is never indexed."""

        items_by_id = self._index.items_by_id
        if not flt:
            return list(items_by_id.values())

        source: Iterable[Item] = items_by_id.values()
        buckets = sorted(self._index_buckets(flt), key=len)
        if buckets:
            source = [items_by_id[i] for i in buckets[0].intersection(*buckets[1:])]
        return filter_items(
            source,
            flt,
            today=today_local_date(),
            known_statuses=self.status_slugs(),
            ids_in_area_named=self._item_ids_in_area_named,
        )

    def _item_ids_in_area_named(self, word: str) -> set[str]:
        """The ids of the items in every area whose folded name holds ``word``."""

        names = self.area_names()
        return {
            item_id
            for area_id, item_ids in self._index.items_by_area_id.items()
            if word in normalize_text_for_sort(names.get(area_id, ""))
            for item_id in item_ids
        }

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

        return frozenset(self._index.low_stock_item_ids)

    def get_counts(self) -> dict[str, Any]:
        """Aggregate counts for stats, health and events. One day serves every date count; none
        are indexed.
        """

        day = today_local_date().isoformat()
        # A due date exists only on a checked-out item, so its counts walk those.
        checked_out = [self._index.items_by_id[iid] for iid in self._index.checked_out_item_ids]
        # The other three share one walk over the whole inventory.
        inspection_overdue = inspection_due = reminder_due = not_placed = 0
        for it in self._index.items_by_id.values():
            not_placed += it.location_id is None and it.area_id is None and it.container_id is None
            inspection_overdue += item_inspection_is_overdue(it, day=day)
            inspection_due += item_inspection_is_due(it, day=day)
            reminder_due += item_reminder_is_due(it, day=day)
        return {
            "items_total": len(self._index.items_by_id),
            "low_stock_count": len(self._index.low_stock_item_ids),
            "checked_out_count": len(self._index.checked_out_item_ids),
            "overdue_count": sum(item_is_overdue(it, day=day) for it in checked_out),
            "checked_out_due_count": sum(item_is_due(it, day=day) for it in checked_out),
            "inspection_overdue_count": inspection_overdue,
            "inspection_due_count": inspection_due,
            "reminder_due_count": reminder_due,
            "status_counts": {
                slug: self.count_items_with_status(slug) for slug in self._index.statuses_by_slug
            },
            "locations_total": len(self._index.locations_by_id),
            "no_location_count": not_placed,
        }

    def count_matching_by_location(self, flt: ItemFilter | None = None) -> dict[str | None, int]:
        """Count matches per direct location (``None`` for none); contained items count at their
        outermost container.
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
        """Per area, items placed directly in it and how many ``flt`` keeps (``None`` without a
        filter).
        """

        matching: dict[str, int] | None = None
        if flt is not None:
            matching = {}
            for item in self._matching_items(flt):
                area = item.placed_area_id
                if item.placed_location_id is None and area is not None:
                    matching[area] = matching.get(area, 0) + 1
        direct: dict[str, int] = {}
        for area, ids in self._index.items_by_area_id.items():
            count = sum(1 for key in ids if self._index.items_by_id[key].placed_location_id is None)
            if count:
                direct[area] = count
        return {
            area: (count, None if matching is None else matching.get(area, 0))
            for area, count in direct.items()
        }

    def get_location_item_counts(self, location_id: str | uuid.UUID) -> dict[str, int]:
        """Items directly in a location, and in it or any descendant."""
        key = str(location_id)
        if key not in self._index.locations_by_id:
            raise NotFoundError("location not found", key="location_not_found")
        return {
            "direct": len(self._index.items_by_location_id.get(key, set())),
            "subtree": len(self._index.subtree_item_ids(key)),
        }

    def _count_facets_matching(
        self, flt: ItemFilter
    ) -> tuple[dict[str, int], dict[str, int], dict[str, int]]:
        """Tally categories, tags and statuses over the matches. Statuses ignore ``flt``'s own
        ``status`` so other statuses do not read zero.
        """

        matches = self._matching_items(flt)
        by_category: dict[str, int] = {}
        by_tag: dict[str, int] = {}
        for item in matches:
            key = category_key(item.category)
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
        """Distinct categories, tags, statuses and custom-field keys.

        Categories group case-insensitively under their most frequent casing. With ``flt``, entries
        gain ``matching_count`` but none is dropped, since autocomplete reads the same payload.
        """

        matching_categories, matching_tags, matching_statuses = (
            self._count_facets_matching(flt) if flt is not None else (None, None, None)
        )

        categories: list[dict[str, object]] = []
        for key, item_ids in self._index.category_to_item_ids.items():
            entry: dict[str, object] = {
                "value": self._index.category_spelling(key),
                "count": len(item_ids),
            }
            if matching_categories is not None:
                entry["matching_count"] = matching_categories.get(key, 0)
            categories.append(entry)
        categories.sort(key=lambda c: str(c["value"]).casefold())

        tags: list[dict[str, object]] = []
        for tag, item_ids in self._index.tags_to_item_ids.items():
            tag_entry: dict[str, object] = {"value": tag, "count": len(item_ids)}
            if matching_tags is not None:
                tag_entry["matching_count"] = matching_tags.get(tag, 0)
            tags.append(tag_entry)
        tags.sort(key=lambda t: str(t["value"]).casefold())

        # The default status has no bucket: whether any item carries it is the remainder.
        carried = set(self._index.status_to_item_ids)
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
        for item in self._index.items_by_id.values():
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
