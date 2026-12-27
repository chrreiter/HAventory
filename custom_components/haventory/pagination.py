"""Cursor pagination over a sorted item list.

A cursor is base64 JSON of the sort, grouping, last sort key and id. A cursor that is too long,
malformed, or minted under another sort is refused, never read as page one, or a client would loop.
"""

from __future__ import annotations

import base64
import json
import uuid
from typing import Any, TypedDict

from .exceptions import ValidationError
from .models import Item
from .query import Sort, item_is_low_stock, sort_value


class PageResult(TypedDict):
    items: list[Item]
    next_cursor: str | None
    total: int


#: A cursor is base64 of a small JSON object minted here; nothing longer is decoded.
CURSOR_MAX_LENGTH = 2_048


def _encode_cursor(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii")


def _decode_cursor(cursor: str) -> dict[str, Any] | None:
    # Bounded before decoding: an unbounded cursor is unbounded work per frame.
    if len(cursor) > CURSOR_MAX_LENGTH:
        return None
    try:
        obj = json.loads(base64.urlsafe_b64decode(cursor.encode("ascii")).decode("utf-8"))
    except ValueError:
        return None
    return obj if isinstance(obj, dict) else None


#: One more than the highest UUID integer.
_ID_SPACE = 1 << 128


def _id_threshold(last_id: str) -> int:
    """The highest id integer whose text sorts at or below ``last_id``, or -1. Handles forged
    non-UUID ids by position.
    """

    try:
        parsed = uuid.UUID(last_id)
    except ValueError:
        parsed = None
    if parsed is not None and str(parsed) == last_id:
        return parsed.int
    below, above = -1, _ID_SPACE
    while above - below > 1:
        mid = (below + above) // 2
        if str(uuid.UUID(int=mid)) <= last_id:
            below = mid
        else:
            above = mid
    return below


#: Where an item stands in the list: its low-stock group, sort key and id.
type _Position = tuple[int, str | int, int]


def _position(item: Item, sort: Sort, *, low_stock_first: bool) -> _Position:
    group = _low_stock_group(item) if low_stock_first else 0
    return (group, sort_value(item, sort), item.id.int)


def _tuple_cmp(a: _Position, b: _Position, order: str) -> int:
    asc = order == "asc"
    # The low_stock_first group compares ascending whatever the order.
    if a[0] != b[0]:
        return -1 if a[0] < b[0] else 1
    # A forged cursor can mix types; str() keeps the comparison total.
    a1, b1 = a[1], b[1]
    if a1 != b1:
        if isinstance(a1, int) and isinstance(b1, int):
            primary_less = a1 < b1
        else:
            primary_less = str(a1) < str(b1)
        return -1 if (primary_less == asc) else 1
    if a[2] == b[2]:
        return 0
    return -1 if a[2] < b[2] else 1


def _low_stock_group(item: Item) -> int:
    return 0 if item_is_low_stock(item) else 1


def _cursor_position(cursor: str, sort: Sort, *, low_stock_first: bool) -> _Position:
    """The position a cursor marks. One that is malformed or was minted for another order raises:
    page one dressed as "the next page" would loop a paging caller forever.
    """

    info = _decode_cursor(cursor)
    if info is None:
        raise ValidationError("cursor is not a valid pagination cursor")
    minted_for = info.get("sort")
    if (
        not isinstance(minted_for, dict)
        or not minted_for
        or minted_for.get("field") != sort.get("field")
        or minted_for.get("order") != sort.get("order")
    ):
        raise ValidationError(
            "cursor was issued for a different sort; restart pagination without it"
        )
    # low_stock_first reorders the list, so it binds a cursor like the sort.
    if bool(info.get("low_stock_first", False)) != low_stock_first:
        raise ValidationError(
            "cursor was issued under a different low_stock_first setting; "
            "restart pagination without it"
        )
    last_key = info.get("last_sort_key")
    last_id = info.get("last_id")
    if (
        not isinstance(last_id, str)
        or isinstance(last_key, bool)
        or not isinstance(last_key, str | int)
    ):
        raise ValidationError("cursor is not a valid pagination cursor")
    last_group = info.get("last_group", 0) if low_stock_first else 0
    if isinstance(last_group, bool) or last_group not in (0, 1):
        raise ValidationError("cursor is not a valid pagination cursor")
    return (last_group, last_key, _id_threshold(last_id))


def _cursor_after(item: Item, sort: Sort, *, low_stock_first: bool) -> str:
    """The cursor for the page that starts after ``item``."""

    payload: dict[str, Any] = {
        "sort": {"field": sort.get("field"), "order": sort.get("order")},
        "last_sort_key": sort_value(item, sort),
        "last_id": str(item.id),
    }
    if low_stock_first:
        payload["low_stock_first"] = True
        payload["last_group"] = _low_stock_group(item)
    return _encode_cursor(payload)


def paginate(
    items_sorted: list[Item],
    sort: Sort,
    limit: int,
    cursor: str | None,
    *,
    low_stock_first: bool = False,
) -> tuple[list[Item], str | None]:
    """The page after ``cursor`` (page one without it), and the next page's cursor if any."""

    start = 0
    if cursor:
        order = sort.get("order", "desc")
        needle = _cursor_position(cursor, sort, low_stock_first=low_stock_first)
        # The first item strictly after the cursor; none left is an empty page.
        start = next(
            (
                index
                for index, item in enumerate(items_sorted)
                if _tuple_cmp(_position(item, sort, low_stock_first=low_stock_first), needle, order)
                > 0
            ),
            len(items_sorted),
        )

    end = start + max(0, limit)
    page = items_sorted[start:end]
    if not page or end >= len(items_sorted):
        return page, None
    return page, _cursor_after(page[-1], sort, low_stock_first=low_stock_first)
