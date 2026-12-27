"""Item queries: filter and sort inputs, validation and engines.

``filter_items`` ignores unknown keys, so ``validate_item_filter`` must run at the boundary.
``sort_value`` is shared with the cursors so both order a page the same way.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from datetime import date
from functools import partial
from typing import Any, Final, Literal, TypedDict, get_args, get_type_hints

from .exceptions import ValidationError
from .models import (
    ITEM_STATUSES,
    Item,
    ItemStatus,
    validate_item_status,
)
from .text import category_key, normalize_text_for_sort
from .timestamps import is_canonical_utc_timestamp
from .validation import normalize_string_list, parse_uuid4, validate_area_id


class ItemFilter(TypedDict, total=False):
    """Filter options for querying items."""

    q: str
    tags_any: list[str]
    tags_all: list[str]
    category: str
    # Unioned with `category`: an item has one category, so a selection is OR.
    categories: list[str]
    status: ItemStatus
    checked_out: bool
    low_stock_only: bool
    # Orders low-stock items first rather than filtering.
    low_stock_first: bool
    # Not placed: no location, no area and no container.
    orphaned_only: bool
    # `*overdue*` excludes today; `*_due_only` includes it. See `_DATE_FILTERS`.
    overdue_only: bool
    checked_out_due_only: bool
    inspection_overdue_only: bool
    inspection_due_only: bool
    reminder_due_only: bool
    location_id: str | None
    # Unioned with `location_id`; `include_subtree` governs the whole selection.
    location_ids: list[str]
    # `None` means no area filter, as omitting the key does.
    area_id: str | None
    include_subtree: bool
    # The items directly inside this item; `None` is no filter.
    container_id: str | None
    # The items linked to this item; `None` is no filter.
    related_to: str | None
    updated_after: str
    created_after: str
    updated_before: str
    created_before: str


class Sort(TypedDict):
    """Sort definition for item queries."""

    field: Literal[
        "updated_at",
        "created_at",
        "name",
        "quantity",
        "due_date",
        "inspection_date",
        "reminder_date",
        # The denormalized location path.
        "location",
    ]
    order: Literal["asc", "desc"]


ITEM_FILTER_KEYS: Final[frozenset[str]] = frozenset(ItemFilter.__annotations__)


def selected_categories(flt: ItemFilter) -> list[str]:
    """The casefolded categories a filter selects, scalar and list unioned."""

    selection: list[str] = []
    scalar = category_key(flt.get("category"))
    if scalar:
        selection.append(scalar)
    for value in normalize_string_list(
        flt.get("categories"), field_name="categories", casefold=True
    ):
        if value not in selection:
            selection.append(value)
    return selection


def selected_tags(flt: ItemFilter, key: Literal["tags_any", "tags_all"]) -> list[str]:
    """The casefolded tags one of a filter's two tag keys names."""

    return normalize_string_list(flt.get(key), field_name=key, casefold=True)


def selected_location_ids(flt: ItemFilter) -> list[str]:
    """The location ids a filter selects, scalar and list unioned."""

    selection: list[str] = []
    scalar = flt.get("location_id") if "location_id" in flt else None
    if scalar is not None:
        selection.append(str(scalar).strip())
    for value in normalize_string_list(flt.get("location_ids"), field_name="location_ids"):
        if value not in selection:
            selection.append(value)
    return selection


_SORT_HINTS: Final[dict[str, Any]] = get_type_hints(Sort)
SORT_FIELDS: Final[frozenset[str]] = frozenset(get_args(_SORT_HINTS["field"]))
SORT_ORDERS: Final[frozenset[str]] = frozenset(get_args(_SORT_HINTS["order"]))
SORT_KEYS: Final[frozenset[str]] = frozenset(_SORT_HINTS)


def validate_area_filter(value: object) -> str | None:
    """The area an ``area_id`` filter selects, or ``None``. Blank is refused, or it would match
    everything.
    """

    return validate_area_id(value)


def validate_item_filter(flt: object) -> None:
    """Reject unknown filter keys or an unusable ``area_id``, so a typo cannot return the whole
    inventory.
    """

    if flt is None:
        return
    if not isinstance(flt, dict):
        raise ValidationError("filter must be an object")
    unknown = sorted(str(key) for key in flt if key not in ITEM_FILTER_KEYS)
    if unknown:
        raise ValidationError(f"unknown filter key(s): {', '.join(unknown)}")
    if "area_id" in flt:
        validate_area_filter(flt["area_id"])
    for key in ("container_id", "related_to"):
        if flt.get(key) is not None and not isinstance(flt[key], str):
            raise ValidationError(f"{key} must be an item id or null")


def validate_sort(sort: object) -> None:
    """Reject a sort object carrying unknown keys, fields or orders."""

    if sort is None:
        return
    if not isinstance(sort, dict):
        raise ValidationError("sort must be an object")
    unknown = sorted(str(key) for key in sort if key not in SORT_KEYS)
    if unknown:
        raise ValidationError(f"unknown sort key(s): {', '.join(unknown)}")
    if sort.get("field") not in SORT_FIELDS:
        raise ValidationError(f"sort.field must be one of: {', '.join(sorted(SORT_FIELDS))}")
    if sort.get("order") not in SORT_ORDERS:
        raise ValidationError("sort.order must be 'asc' or 'desc'")


def _query_words(q: str) -> list[str]:
    """The folded words of a search. A tag is shown with a ``#`` it is not stored with."""

    return [word.lstrip("#") or word for word in normalize_text_for_sort(q).split()]


def _item_matches_q(item: Item, query_words: Mapping[str, Collection[str]]) -> bool:
    """Every query word appears in the item's searchable text, or its area's name does: each word
    comes with the ids of the items in an area so named.
    """

    text = item.search_text()
    return all(word in text or str(item.id) in in_area for word, in_area in query_words.items())


def item_is_low_stock(item: Item) -> bool:
    thr = item.low_stock_threshold
    return thr is not None and item.quantity <= thr


def date_passed(value: str | None, day: str, *, inclusive: bool) -> bool:
    """Whether a stored ``YYYY-MM-DD`` is on or before ``day``. ISO dates compare as text; absent
    never counts.
    """

    if not value:
        return False
    return value <= day if inclusive else value < day


# The caller passes the household's day as ISO text, read once per answer so every item is measured
# against the same day.


def item_is_overdue(item: Item, *, day: str) -> bool:
    return date_passed(item.due_date, day, inclusive=False)


def item_is_due(item: Item, *, day: str) -> bool:
    return date_passed(item.due_date, day, inclusive=True)


def item_inspection_is_overdue(item: Item, *, day: str) -> bool:
    return date_passed(item.inspection_date, day, inclusive=False)


def item_inspection_is_due(item: Item, *, day: str) -> bool:
    return date_passed(item.inspection_date, day, inclusive=True)


def item_reminder_is_due(item: Item, *, day: str) -> bool:
    return date_passed(item.reminder_date, day, inclusive=True)


def _parse_location_selection(location_ids: Sequence[str]) -> list[uuid.UUID]:
    """The selected location ids as UUIDs, dropping any that will not parse."""

    parsed: list[uuid.UUID] = []
    for raw in location_ids:
        try:
            parsed.append(parse_uuid4(raw, field_name="filter.location_id"))
        except ValidationError:
            continue
    return parsed


def _item_matches_locations(
    item: Item, needles: Sequence[uuid.UUID], include_subtree: bool
) -> bool:
    """Whether the item is in a selected location (or under one, with ``include_subtree``);
    contained items use their outermost container.
    """

    placed = item.placed_location_id
    if not placed:
        return False
    return any(
        placed == needle or (include_subtree and needle in item.location_path.id_path)
        for needle in needles
    )


#: Spelled out so a table entry is checked against the ``ItemFilter`` keys.
DateFilterKey = Literal[
    "overdue_only",
    "checked_out_due_only",
    "inspection_overdue_only",
    "inspection_due_only",
    "reminder_due_only",
]
TimestampBoundKey = Literal["updated_after", "created_after", "updated_before", "created_before"]

#: Each date filter, the date it reads, and whether today itself counts.
_DATE_FILTERS: Final[tuple[tuple[DateFilterKey, Callable[[Item], str | None], bool], ...]] = (
    ("overdue_only", lambda item: item.due_date, False),
    ("checked_out_due_only", lambda item: item.due_date, True),
    ("inspection_overdue_only", lambda item: item.inspection_date, False),
    ("inspection_due_only", lambda item: item.inspection_date, True),
    ("reminder_due_only", lambda item: item.reminder_date, True),
)

#: Each timestamp bound, the timestamp it reads, and whether an item must fall after it.
_TIMESTAMP_BOUNDS: Final[tuple[tuple[TimestampBoundKey, Callable[[Item], str], bool], ...]] = (
    ("updated_after", lambda item: item.updated_at, True),
    ("created_after", lambda item: item.created_at, True),
    ("updated_before", lambda item: item.updated_at, False),
    ("created_before", lambda item: item.created_at, False),
)


def _date_filter_passes(
    item: Item, *, read: Callable[[Item], str | None], day: str, inclusive: bool
) -> bool:
    return date_passed(read(item), day, inclusive=inclusive)


def _beyond_bound(item: Item, *, read: Callable[[Item], str], bound: str, after: bool) -> bool:
    value = read(item)
    return value > bound if after else value < bound


def _relation_predicates(flt: ItemFilter) -> list[Callable[[Item], bool]]:
    """The tests for ``container_id`` and ``related_to``, which name another item."""

    predicates: list[Callable[[Item], bool]] = []
    container = flt.get("container_id")
    if isinstance(container, str):
        wanted = container.strip()
        predicates.append(lambda item: str(item.container_id) == wanted)
    related = flt.get("related_to")
    if isinstance(related, str):
        linked = related.strip()
        predicates.append(lambda item: any(str(r) == linked for r in item.related_ids))
    return predicates


def _attribute_predicates(
    flt: ItemFilter, *, known_statuses: Collection[str]
) -> list[Callable[[Item], bool]]:
    """The tests for what an item is: its tags, category, status and flags."""

    predicates: list[Callable[[Item], bool]] = []
    tags_any = selected_tags(flt, "tags_any")
    if tags_any:
        predicates.append(lambda item: any(tag in item.tags for tag in tags_any))
    tags_all = selected_tags(flt, "tags_all")
    if tags_all:
        predicates.append(lambda item: all(tag in item.tags for tag in tags_all))
    categories = set(selected_categories(flt))
    if categories:
        predicates.append(lambda item: category_key(item.category) in categories)
    if "status" in flt:
        status = validate_item_status(flt["status"], known_statuses=known_statuses)
        predicates.append(lambda item: item.status == status)
    checked_out = flt.get("checked_out")
    if checked_out is not None:
        wanted = bool(checked_out)
        predicates.append(lambda item: item.checked_out == wanted)
    if flt.get("low_stock_only"):
        predicates.append(item_is_low_stock)
    if flt.get("orphaned_only"):
        predicates.append(
            lambda item: (
                item.location_id is None and item.area_id is None and item.container_id is None
            )
        )
    return predicates


def _date_predicates(flt: ItemFilter, *, day: str) -> list[Callable[[Item], bool]]:
    """The tests for the ``*_only`` date filters, measured against ``day``."""

    return [
        partial(_date_filter_passes, read=read, day=day, inclusive=inclusive)
        for key, read, inclusive in _DATE_FILTERS
        if flt.get(key)
    ]


def _location_predicates(flt: ItemFilter) -> list[Callable[[Item], bool]]:
    """The test for the selected locations, if any."""

    location_ids = selected_location_ids(flt)
    if not location_ids:
        return []
    needles = _parse_location_selection(location_ids)
    include_subtree = bool(flt.get("include_subtree"))
    return [lambda item: _item_matches_locations(item, needles, include_subtree)]


def _timestamp_predicates(flt: ItemFilter) -> list[Callable[[Item], bool]]:
    """The tests for the created and updated bounds."""

    predicates: list[Callable[[Item], bool]] = []
    # An empty bound is compared rather than parsed: `updated_before: ""` keeps nothing.
    for key, read, after in _TIMESTAMP_BOUNDS:
        bound = flt.get(key)
        if bound is None:
            continue
        if bound and not is_canonical_utc_timestamp(bound):
            raise ValidationError(f"{key} must be an ISO-8601 UTC timestamp with 'Z'")
        predicates.append(partial(_beyond_bound, read=read, bound=bound, after=after))
    return predicates


def _filter_predicates(
    flt: ItemFilter,
    *,
    known_statuses: Collection[str],
    today: date,
    ids_in_area_named: Callable[[str], Collection[str]],
) -> list[Callable[[Item], bool]]:
    """One test per filter key, built once per query so bad values raise early. ``q`` runs last
    as the costliest.
    """

    predicates = [
        *_attribute_predicates(flt, known_statuses=known_statuses),
        *_relation_predicates(flt),
        *_date_predicates(flt, day=today.isoformat()),
        *_location_predicates(flt),
        *_timestamp_predicates(flt),
    ]
    query_words = {word: ids_in_area_named(word) for word in _query_words(flt.get("q") or "")}
    if query_words:
        predicates.append(partial(_item_matches_q, query_words=query_words))
    return predicates


def filter_items(
    items: Iterable[Item],
    flt: ItemFilter | None = None,
    *,
    today: date,
    known_statuses: Collection[str] = ITEM_STATUSES,
    ids_in_area_named: Callable[[str], Collection[str]] = lambda _word: (),
) -> list[Item]:
    """Keep the items every key of ``flt`` accepts. ``today`` is the day date flags measure
    against; ``ids_in_area_named`` gives the items in an area whose name holds a folded word.
    """

    if not flt:
        return list(items)
    predicates = _filter_predicates(
        flt, known_statuses=known_statuses, today=today, ids_in_area_named=ids_in_area_named
    )
    return [item for item in items if all(passes(item) for passes in predicates)]


#: What an unlocated item sorts under ascending: the highest code point, since folded names can
#: exceed any printable sentinel.
UNLOCATED_SORT_KEY: Final[str] = "\U0010ffff"

#: What an item placed directly in an area sorts under: after every located item
#: and before every unplaced one, in both orders. A name cannot start with either.
AREA_ONLY_SORT_KEY_ASC: Final[str] = "\U0010fffe"
AREA_ONLY_SORT_KEY_DESC: Final[str] = "\x00"


def location_sort_key(item: Item, order: str) -> str:
    """Sort key for an item's place: located by path, then area-only, then unplaced. Contained
    items follow their container.
    """

    if item.location_path.sort_key:
        if not item.container_path:
            return item.location_path.sort_key
        return " / ".join(
            [
                item.location_path.sort_key,
                *(normalize_text_for_sort(c.name) for c in item.container_path),
            ]
        )
    if item.placed_area_id is not None and item.placed_location_id is None:
        return AREA_ONLY_SORT_KEY_ASC if order == "asc" else AREA_ONLY_SORT_KEY_DESC
    return UNLOCATED_SORT_KEY if order == "asc" else ""


def date_sort_key(value: str | None, order: str) -> str:
    """Sort key for a nullable date; undated items sort last in both orders."""

    if value is None:
        return "~" if order == "asc" else ""
    return value


DEFAULT_SORT: Final[Sort] = Sort(field="updated_at", order="desc")

#: The sort fields that order by a nullable date, and the date each reads.
_DATE_SORT_FIELDS: Final[dict[str, Callable[[Item], str | None]]] = {
    "due_date": lambda item: item.due_date,
    "inspection_date": lambda item: item.inspection_date,
    "reminder_date": lambda item: item.reminder_date,
}


def sort_value(item: Item, sort: Sort) -> str | int:
    """The key an item sorts under, shared by ``sort_items`` and the cursors."""

    field, order = sort.get("field"), sort.get("order")
    if field == "name":
        return item.name_sort_key()
    if field == "quantity":
        return int(item.quantity)
    read_date = _DATE_SORT_FIELDS.get(field)
    if read_date is not None:
        return date_sort_key(read_date(item), order)
    if field == "location":
        return location_sort_key(item, order)
    return item.created_at if field == "created_at" else item.updated_at


def sort_items(items: Iterable[Item], sort: Sort | None = None) -> list[Item]:
    """Sort by ``sort`` (default updated_at desc), ties by id ascending. Unvalidated; an unknown
    field sorts as updated_at.
    """

    # A UUID's text is the fixed-width lowercase hex of its integer, so the
    # integer orders ids as their text does, without building the text.
    result = sorted(items, key=lambda x: x.id.int)
    if sort is None:
        sort = DEFAULT_SORT
    result.sort(key=lambda x: sort_value(x, sort), reverse=sort.get("order") == "desc")
    return result
