"""Tests for the in-memory Repository (items focus).

Scenarios cover CRUD, optimistic concurrency, filtering/sorting/pagination,
and derived counts (checked_out and low_stock).
"""

from __future__ import annotations

import base64
import uuid

import pytest
from custom_components.haventory.exceptions import ConflictError, NotFoundError, ValidationError
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.pagination import CURSOR_MAX_LENGTH
from custom_components.haventory.query import ItemFilter, Sort
from custom_components.haventory.repository import Repository

from date_helpers import day_offset

TOTAL_ITEMS = 3
BOOKS_TOTAL = 3
INITIAL_LOW_STOCK_COUNT = 1
LOW_STOCK_AFTER_ADJUST = 2
LOADED_ITEM_COUNT = 2


def test_item_crud_and_concurrency() -> None:
    """Create, get, update, and delete with version checks."""

    repo = Repository()

    item = repo.create_item(ItemCreate(name="Hammer"))
    assert item.name == "Hammer"
    assert repo.get_counts()["items_total"] == 1

    fetched = repo.get_item(item.id)
    assert str(fetched.id) == str(item.id)

    with pytest.raises(ConflictError):
        repo.update_item(item.id, {"name": "Hammer v2"}, expected_version=item.version + 1)  # type: ignore[arg-type]

    updated = repo.update_item(item.id, {"name": "Hammer v2"}, expected_version=item.version)  # type: ignore[arg-type]
    assert updated.version == item.version + 1
    assert updated.name == "Hammer v2"

    with pytest.raises(ConflictError):
        repo.delete_item(item.id, expected_version=999)

    repo.delete_item(item.id, expected_version=updated.version)
    with pytest.raises(NotFoundError):
        repo.get_item(item.id)
    assert repo.get_counts()["items_total"] == 0


def test_filter_sort_and_cursor_pagination() -> None:
    """Filter, sort, and paginate deterministically with a stable cursor."""

    repo = Repository()

    # Create a small catalog of items with names exercising case/accent rules
    names = ["Äfter", "alpha", "Bravo", "Zulu", "Oscar"]
    for nm in names:
        repo.create_item(ItemCreate(name=nm))

    sort = Sort(field="name", order="asc")  # type: ignore[typeddict-item]

    page1 = repo.list_items(sort=sort, limit=2)
    assert [x.name for x in page1["items"]] == ["Äfter", "alpha"]
    assert isinstance(page1["next_cursor"], str)

    page2 = repo.list_items(sort=sort, limit=2, cursor=page1["next_cursor"])  # type: ignore[arg-type]
    assert [x.name for x in page2["items"]] == ["Bravo", "Oscar"]
    assert isinstance(page2["next_cursor"], str)

    page3 = repo.list_items(sort=sort, limit=2, cursor=page2["next_cursor"])  # type: ignore[arg-type]
    assert [x.name for x in page3["items"]] == ["Zulu"]
    assert page3["next_cursor"] is None

    # Apply a q filter (name/description/tags/location path case-insensitive)
    out = repo.list_items(flt=ItemFilter(q="lph"))
    assert [x.name for x in out["items"]] == ["alpha"]


def test_a_name_sort_follows_a_rename_made_after_it_ran() -> None:
    """The folded name a sort keeps on the record goes with the old name."""

    repo = Repository()
    shelf = repo.create_location(name="Shelf")
    apples = repo.create_item(ItemCreate(name="Äpfel", location_id=str(shelf.id)))
    repo.create_item(ItemCreate(name="Birnen"))
    sort = Sort(field="name", order="asc")
    assert [x.name for x in repo.list_items(sort=sort)["items"]] == ["Äpfel", "Birnen"]

    repo.update_item(apples.id, ItemUpdate(name="Zitronen"))
    # Rewrites the renamed item's path and nothing else.
    repo.update_location(shelf.id, name="Regal")

    page1 = repo.list_items(sort=sort, limit=1)
    assert [x.name for x in page1["items"]] == ["Birnen"]
    page2 = repo.list_items(sort=sort, limit=1, cursor=page1["next_cursor"])
    assert [x.name for x in page2["items"]] == ["Zitronen"]


def test_due_date_sort_cursor_pagination_with_nulls() -> None:
    """Cursor pagination stays consistent for due_date sort, undated items last."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Mid", checked_out=True, due_date="2024-02-01"))
    repo.create_item(ItemCreate(name="Early", checked_out=True, due_date="2024-01-01"))
    repo.create_item(ItemCreate(name="Late", checked_out=True, due_date="2024-03-01"))
    repo.create_item(ItemCreate(name="UndatedA"))
    repo.create_item(ItemCreate(name="UndatedB"))

    sort = Sort(field="due_date", order="asc")  # type: ignore[typeddict-item]

    page1 = repo.list_items(sort=sort, limit=2)
    assert [x.name for x in page1["items"]] == ["Early", "Mid"]
    assert isinstance(page1["next_cursor"], str)

    page2 = repo.list_items(sort=sort, limit=2, cursor=page1["next_cursor"])
    assert page2["items"][0].name == "Late"
    # The second slot starts the undated tail (id-asc order within the tail)
    assert page2["items"][1].due_date is None
    assert isinstance(page2["next_cursor"], str)

    page3 = repo.list_items(sort=sort, limit=2, cursor=page2["next_cursor"])
    assert len(page3["items"]) == 1
    assert page3["items"][0].due_date is None
    assert page3["next_cursor"] is None

    # Descending: dated items newest-first, undated still last
    out_desc = repo.list_items(sort=Sort(field="due_date", order="desc"))  # type: ignore[typeddict-item]
    names = [x.name for x in out_desc["items"]]
    assert names[:3] == ["Late", "Mid", "Early"]
    assert {names[3], names[4]} == {"UndatedA", "UndatedB"}


def test_orphaned_only_filter_through_list_items() -> None:
    """orphaned_only composes with the index-first candidate path (q index)."""

    repo = Repository()
    loc = repo.create_location(name="Garage")
    repo.create_item(ItemCreate(name="Placed Saw", location_id=str(loc.id)))
    repo.create_item(ItemCreate(name="Orphan Saw"))
    repo.create_item(ItemCreate(name="Orphan Tape"))

    out = repo.list_items(flt=ItemFilter(orphaned_only=True))
    assert sorted(x.name for x in out["items"]) == ["Orphan Saw", "Orphan Tape"]

    # q uses the text index for candidates; orphaned_only post-filters them
    out_q = repo.list_items(flt=ItemFilter(orphaned_only=True, q="saw"))
    assert [x.name for x in out_q["items"]] == ["Orphan Saw"]


def test_overdue_count_and_filter_track_check_in() -> None:
    """`overdue_count` counts past-due items and follows the check-out state."""

    repo = Repository()
    late = repo.create_item(ItemCreate(name="Late Drill", checked_out=True, due_date="2000-01-01"))
    repo.create_item(ItemCreate(name="Soon Drill", checked_out=True, due_date="2999-12-31"))
    repo.create_item(ItemCreate(name="Out Drill", checked_out=True))
    repo.create_item(ItemCreate(name="Home Drill"))

    assert repo.get_counts()["overdue_count"] == 1
    out = repo.list_items(flt=ItemFilter(overdue_only=True))
    assert [x.name for x in out["items"]] == ["Late Drill"]

    # Checking in clears the due date, so the overdue population empties with it.
    repo.check_in(late.id)
    assert repo.get_counts()["overdue_count"] == 0
    assert repo.list_items(flt=ItemFilter(overdue_only=True))["items"] == []


def test_checked_out_due_count_includes_today_where_overdue_does_not() -> None:
    """The two counts differ by exactly the items due back today.

    `due` includes today and `overdue` does not — the same vocabulary
    `inspection_due_count` uses, asked of `due_date`.
    """

    repo = Repository()
    repo.create_item(ItemCreate(name="Late Drill", checked_out=True, due_date=day_offset(-1)))
    repo.create_item(ItemCreate(name="Today Drill", checked_out=True, due_date=day_offset(0)))
    repo.create_item(ItemCreate(name="Soon Drill", checked_out=True, due_date=day_offset(1)))
    repo.create_item(ItemCreate(name="Out Drill", checked_out=True))
    repo.create_item(ItemCreate(name="Home Drill"))

    counts = repo.get_counts()
    CHECKED_OUT_DUE = 2
    assert counts["checked_out_due_count"] == CHECKED_OUT_DUE
    assert counts["overdue_count"] == 1
    # None of them carries an inspection date, which is a different question.
    assert counts["inspection_due_count"] == 0

    out = repo.list_items(flt=ItemFilter(checked_out_due_only=True))
    assert sorted(x.name for x in out["items"]) == ["Late Drill", "Today Drill"]
    assert out["total"] == CHECKED_OUT_DUE


def test_checked_out_due_count_empties_on_check_in() -> None:
    """Checking in clears the due date, so the due population empties with it."""

    repo = Repository()
    late = repo.create_item(
        ItemCreate(name="Late Drill", checked_out=True, due_date=day_offset(-2))
    )
    today = repo.create_item(
        ItemCreate(name="Today Drill", checked_out=True, due_date=day_offset(0))
    )
    BOTH_DRILLS = 2
    assert repo.get_counts()["checked_out_due_count"] == BOTH_DRILLS

    repo.check_in(late.id)
    counts = repo.get_counts()
    assert counts["checked_out_due_count"] == 1
    # The one left is due today, so it is due and not yet overdue.
    assert counts["overdue_count"] == 0

    repo.check_in(today.id)
    assert repo.get_counts()["checked_out_due_count"] == 0
    assert repo.list_items(flt=ItemFilter(checked_out_due_only=True))["items"] == []


def test_inspection_overdue_count_walks_the_whole_inventory() -> None:
    """`inspection_overdue_count` spans every item, not just the checked-out ones."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Ladder", inspection_date=day_offset(-1)))
    repo.create_item(
        ItemCreate(
            name="Extinguisher",
            checked_out=True,
            due_date=day_offset(7),
            inspection_date=day_offset(-30),
        )
    )
    repo.create_item(ItemCreate(name="Harness", inspection_date=day_offset(0)))
    repo.create_item(ItemCreate(name="Rope", inspection_date=day_offset(365)))
    repo.create_item(ItemCreate(name="Bucket"))

    counts = repo.get_counts()
    # Two past dates, one on a shelved item and one on a borrowed one. The
    # inspection due today is not late yet.
    INSPECTION_OVERDUE = 2
    assert counts["inspection_overdue_count"] == INSPECTION_OVERDUE
    # Nothing is past its *due* date: the two counts answer different questions.
    assert counts["overdue_count"] == 0

    out = repo.list_items(flt=ItemFilter(inspection_overdue_only=True))
    assert sorted(x.name for x in out["items"]) == ["Extinguisher", "Ladder"]
    assert out["total"] == INSPECTION_OVERDUE


def test_inspection_overdue_count_follows_the_stored_date() -> None:
    """Rescheduling or clearing the date moves the item out of the population."""

    repo = Repository()
    ladder = repo.create_item(ItemCreate(name="Ladder", inspection_date=day_offset(-1)))
    assert repo.get_counts()["inspection_overdue_count"] == 1

    inspected = repo.update_item(
        ladder.id, ItemUpdate(inspection_date=day_offset(365)), expected_version=ladder.version
    )
    assert repo.get_counts()["inspection_overdue_count"] == 0

    repo.update_item(
        inspected.id, ItemUpdate(inspection_date=None), expected_version=inspected.version
    )
    assert repo.get_counts()["inspection_overdue_count"] == 0
    assert repo.list_items(flt=ItemFilter(inspection_overdue_only=True))["items"] == []


def test_inspection_due_count_includes_today_where_overdue_does_not() -> None:
    """The two counts differ by exactly the items due today.

    `due` includes today and `overdue` does not — the vocabulary
    `reminder_due_count` already uses, asked of `inspection_date`.
    """

    repo = Repository()
    repo.create_item(ItemCreate(name="Ladder", inspection_date=day_offset(-1)))
    repo.create_item(ItemCreate(name="Harness", inspection_date=day_offset(0)))
    repo.create_item(ItemCreate(name="Rope", inspection_date=day_offset(1)))
    repo.create_item(ItemCreate(name="Bucket"))

    counts = repo.get_counts()
    INSPECTION_DUE = 2
    assert counts["inspection_due_count"] == INSPECTION_DUE
    assert counts["inspection_overdue_count"] == 1
    # Tomorrow's inspection and the item carrying no date are in neither count.
    assert counts["items_total"] == INSPECTION_DUE + 2


def test_inspection_due_count_is_never_below_the_overdue_count() -> None:
    """Rescheduling moves an item between the two counts without inverting them."""

    repo = Repository()
    ladder = repo.create_item(ItemCreate(name="Ladder", inspection_date=day_offset(-3)))
    assert repo.get_counts()["inspection_due_count"] == 1
    assert repo.get_counts()["inspection_overdue_count"] == 1

    today = repo.update_item(
        ladder.id, ItemUpdate(inspection_date=day_offset(0)), expected_version=ladder.version
    )
    counts = repo.get_counts()
    assert counts["inspection_due_count"] == 1
    assert counts["inspection_overdue_count"] == 0

    later = repo.update_item(
        today.id, ItemUpdate(inspection_date=day_offset(30)), expected_version=today.version
    )
    assert repo.get_counts()["inspection_due_count"] == 0

    repo.update_item(later.id, ItemUpdate(inspection_date=None), expected_version=later.version)
    assert repo.get_counts()["inspection_due_count"] == 0


def test_prefilter_by_area_and_and_logic_with_location() -> None:
    """Pre-filter by area id and support AND with location_id."""

    repo = Repository()
    area_a = uuid.uuid4()
    area_b = uuid.uuid4()
    l1 = repo.create_location(name="L1", area_id=str(area_a))
    l2 = repo.create_location(name="L2", area_id=str(area_b))

    i1 = repo.create_item(ItemCreate(name="X", location_id=str(l1.id)))
    i2 = repo.create_item(ItemCreate(name="Y", location_id=str(l2.id)))

    out = repo.list_items(flt=ItemFilter(area_id=str(area_a)))
    assert [x.id for x in out["items"]] == [i1.id]

    out2 = repo.list_items(
        flt=ItemFilter(area_id=str(area_b), location_id=str(l2.id)),
        sort=Sort(field="name", order="asc"),  # type: ignore[typeddict-item]
    )
    assert [x.id for x in out2["items"]] == [i2.id]


def test_prefilter_by_area_with_non_uuid_ids_and_update_rebuckets() -> None:
    """Repository accepts string area ids and re-buckets items on area change."""

    repo = Repository()
    l1 = repo.create_location(name="L1", area_id="kitchen")
    l2 = repo.create_location(name="L2", area_id="garage")

    i1 = repo.create_item(ItemCreate(name="X", location_id=str(l1.id)))
    i2 = repo.create_item(ItemCreate(name="Y", location_id=str(l2.id)))

    out = repo.list_items(flt=ItemFilter(area_id="kitchen"))
    assert [x.id for x in out["items"]] == [i1.id]

    repo.update_location(l2.id, area_id="kitchen")
    out2 = repo.list_items(flt=ItemFilter(area_id="kitchen"))
    assert {x.id for x in out2["items"]} == {i1.id, i2.id}

    out3 = repo.list_items(flt=ItemFilter(area_id="garage"))
    assert [x.id for x in out3["items"]] == []


def test_an_area_that_names_no_bucket_matches_nothing() -> None:
    """The area block answers every present value but `None`: no bucket, no items.

    The WebSocket refuses a blank area before it reaches here, so this is the
    repository's own door — a caller that skips the validator gets the empty
    answer rather than an unfiltered one, because nothing further down applies
    an area at all.
    """

    repo = Repository()
    kitchen = repo.create_location(name="Kitchen", area_id="kitchen")
    repo.create_item(ItemCreate(name="Whisk", location_id=str(kitchen.id)))

    for degenerate in ("", " ", "\t\n", "no-such-area"):
        out = repo.list_items(flt=ItemFilter(area_id=degenerate))
        assert out["items"] == []
        assert out["total"] == 0

    # `None` is the one value that means no area filter, so it lists everything.
    assert len(repo.list_items(flt=ItemFilter(area_id=None))["items"]) == 1


def test_low_stock_and_checked_out_counts_update() -> None:
    """Derived counts reflect item state and update on writes."""

    repo = Repository()

    # Create items; glue starts as low-stock due to threshold 0
    repo.create_item(ItemCreate(name="Glue", quantity=0, low_stock_threshold=0))
    i2 = repo.create_item(ItemCreate(name="Screws", quantity=5, low_stock_threshold=2))
    i3 = repo.create_item(ItemCreate(name="Hammer"))

    cnt = repo.get_counts()
    assert cnt["items_total"] == TOTAL_ITEMS
    assert cnt["low_stock_count"] == INITIAL_LOW_STOCK_COUNT
    assert cnt["checked_out_count"] == 0

    repo.set_quantity(i2.id, 2)
    cnt2 = repo.get_counts()
    assert cnt2["low_stock_count"] == LOW_STOCK_AFTER_ADJUST

    repo.check_out(i3.id, due_date="2024-01-02")
    assert repo.get_counts()["checked_out_count"] == 1
    repo.check_in(i3.id)
    assert repo.get_counts()["checked_out_count"] == 0


def test_list_items_total_counts_all_matches() -> None:
    """`total` reflects all filtered matches, independent of pagination."""

    repo = Repository()
    seeded = 5
    tools = 2
    for i in range(seeded):
        repo.create_item(ItemCreate(name=f"Widget {i}", category="tools" if i < tools else "misc"))

    out = repo.list_items()
    assert out["total"] == seeded
    assert len(out["items"]) == seeded

    # Paginated: every page reports the full total, not the page size
    page_limit = 2
    page1 = repo.list_items(limit=page_limit)
    assert page1["total"] == seeded
    assert len(page1["items"]) == page_limit
    page2 = repo.list_items(limit=page_limit, cursor=page1["next_cursor"])
    assert page2["total"] == seeded

    filtered = repo.list_items(flt=ItemFilter(category="tools"), limit=1)
    assert filtered["total"] == tools
    assert len(filtered["items"]) == 1

    none = repo.list_items(flt=ItemFilter(q="zzz-not-there"))
    assert none["total"] == 0
    assert none["items"] == []


@pytest.mark.parametrize(
    "bad_cursor",
    [
        "garbage",
        base64.urlsafe_b64encode(b"not json at all").decode("ascii"),
        base64.urlsafe_b64encode(b'["a list", "not an object"]').decode("ascii"),
        base64.urlsafe_b64encode(b'{"sort": {"field": "name", "order": "asc"}}').decode("ascii"),
        "A" * (CURSOR_MAX_LENGTH + 1),
    ],
)
def test_a_malformed_cursor_raises_rather_than_returning_page_one(bad_cursor: str) -> None:
    """The footgun this closes: an unreadable cursor answered with a full page.

    A caller paging through the inventory would loop over page one forever and
    never be told the cursor stopped being understood.
    """

    repo = Repository()
    for i in range(5):
        repo.create_item(ItemCreate(name=f"Item {i}"))

    with pytest.raises(ValidationError):
        repo.list_items(limit=2, cursor=bad_cursor)


def test_a_cursor_minted_under_another_sort_raises() -> None:
    repo = Repository()
    for i in range(5):
        repo.create_item(ItemCreate(name=f"Item {i}"))

    page1 = repo.list_items(sort=Sort(field="name", order="asc"), limit=2)
    assert isinstance(page1["next_cursor"], str)

    with pytest.raises(ValidationError):
        repo.list_items(
            sort=Sort(field="quantity", order="asc"), limit=2, cursor=page1["next_cursor"]
        )


def test_a_valid_cursor_still_pages_to_the_end() -> None:
    """The cursor a page hands back is the one the next page is asked for."""

    repo = Repository()
    for i in range(5):
        repo.create_item(ItemCreate(name=f"Item {i}"))

    sort = Sort(field="name", order="asc")
    seen: list[str] = []
    cursor: str | None = None
    for _ in range(5):
        page = repo.list_items(sort=sort, limit=2, cursor=cursor)
        seen.extend(it.name for it in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert seen == [f"Item {i}" for i in range(5)]
    assert cursor is None


GROUPED_CATALOG_SIZE = 10
LOW_STOCK_ROWS = frozenset({2, 5, 7, 9})


def _walk_pages(repo: Repository, *, flt: ItemFilter, sort: Sort, limit: int) -> list[str]:
    """Page a filtered list to exhaustion and return the delivered ids in order."""

    delivered: list[str] = []
    cursor: str | None = None
    for _ in range(50):
        page = repo.list_items(flt=flt, sort=sort, limit=limit, cursor=cursor)
        delivered.extend(str(it.id) for it in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert cursor is None, "pagination never reached the end"
    return delivered


@pytest.mark.parametrize(
    "sort",
    [
        Sort(field="updated_at", order="desc"),
        Sort(field="name", order="asc"),
        Sort(field="quantity", order="desc"),
    ],
)
@pytest.mark.parametrize("limit", [1, 3, 4, 7])
def test_low_stock_first_pages_deliver_every_item(sort: Sort, limit: int) -> None:
    """Paging with low_stock_first on delivers exactly ``total`` items.

    The regroup breaks the (sort value, id) ordering the cursor scan otherwise
    assumes: after the low-stock block every remaining item compares *before*
    the cursor, which would leave page two empty and most of the list
    unreachable while ``total`` still reported all of it.
    """

    repo = Repository()
    for i in range(GROUPED_CATALOG_SIZE):
        low = i in LOW_STOCK_ROWS
        repo.create_item(
            ItemCreate(
                name=f"item-{i:02d}",
                quantity=0 if low else 5,
                low_stock_threshold=1 if low else None,
            )
        )

    flt = ItemFilter(low_stock_first=True)
    unpaginated = repo.list_items(flt=flt, sort=sort)
    expected = [str(it.id) for it in unpaginated["items"]]
    assert unpaginated["total"] == GROUPED_CATALOG_SIZE

    delivered = _walk_pages(repo, flt=flt, sort=sort, limit=limit)
    assert delivered == expected


def test_low_stock_first_pages_deliver_every_item_on_identical_sort_values() -> None:
    """The id tie-break carries a page boundary that lands inside one sort value."""

    repo = Repository()
    for i in range(9):
        low = i % 3 == 0
        repo.create_item(
            ItemCreate(
                name="same name",
                quantity=0 if low else 5,
                low_stock_threshold=1 if low else None,
            )
        )

    flt = ItemFilter(low_stock_first=True)
    sort = Sort(field="name", order="asc")
    expected = [str(it.id) for it in repo.list_items(flt=flt, sort=sort)["items"]]

    delivered = _walk_pages(repo, flt=flt, sort=sort, limit=2)
    assert delivered == expected


def test_low_stock_first_page_boundary_can_split_the_low_stock_block() -> None:
    """A cursor minted inside the low-stock block resumes inside it, not past it."""

    low_stock_block = 4
    repo = Repository()
    for i in range(6):
        low = i < low_stock_block
        repo.create_item(
            ItemCreate(
                name=f"item-{i}",
                quantity=0 if low else 5,
                low_stock_threshold=1 if low else None,
            )
        )

    flt = ItemFilter(low_stock_first=True)
    sort = Sort(field="name", order="asc")

    page1 = repo.list_items(flt=flt, sort=sort, limit=3)
    assert [it.name for it in page1["items"]] == ["item-0", "item-1", "item-2"]
    assert isinstance(page1["next_cursor"], str)

    page2 = repo.list_items(flt=flt, sort=sort, limit=3, cursor=page1["next_cursor"])
    assert [it.name for it in page2["items"]] == ["item-3", "item-4", "item-5"]
    assert page2["next_cursor"] is None


def test_a_cursor_minted_under_low_stock_first_is_refused_without_it() -> None:
    """The grouping is part of the order, so it is held to the sort's rule."""

    low_stock_block = 2
    repo = Repository()
    for i in range(5):
        repo.create_item(
            ItemCreate(
                name=f"item-{i}", quantity=0 if i < low_stock_block else 5, low_stock_threshold=1
            )
        )

    sort = Sort(field="name", order="asc")
    grouped = repo.list_items(flt=ItemFilter(low_stock_first=True), sort=sort, limit=2)
    assert isinstance(grouped["next_cursor"], str)
    with pytest.raises(ValidationError):
        repo.list_items(sort=sort, limit=2, cursor=grouped["next_cursor"])

    flat = repo.list_items(sort=sort, limit=2)
    assert isinstance(flat["next_cursor"], str)
    with pytest.raises(ValidationError):
        repo.list_items(
            flt=ItemFilter(low_stock_first=True), sort=sort, limit=2, cursor=flat["next_cursor"]
        )


def test_distinct_values_priced_against_a_filter_folds_case_variants() -> None:
    """One entry per casefolded category, and its matching_count is that group's."""

    repo = Repository()
    repo.create_item(ItemCreate(name="A", category="Books", quantity=0, low_stock_threshold=1))
    repo.create_item(ItemCreate(name="B", category="books", quantity=5))
    repo.create_item(ItemCreate(name="C", category="Books", quantity=5))

    result = repo.get_distinct_field_values(ItemFilter(low_stock_only=True))
    categories = result["categories"]
    assert isinstance(categories, list)

    assert len(categories) == 1
    entry = categories[0]
    # The representative label is still the most frequent original casing.
    assert entry["value"] == "Books"
    assert entry["count"] == BOOKS_TOTAL
    assert entry["matching_count"] == 1


def test_distinct_values_counts_an_excluded_item_towards_count_only() -> None:
    """An item whose value matches but which the filter drops moves only `count`."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Kept", category="Tools", tags=["red"], checked_out=True))
    repo.create_item(ItemCreate(name="Dropped", category="Tools", tags=["red"]))

    result = repo.get_distinct_field_values(ItemFilter(checked_out=True))
    categories = result["categories"]
    tags = result["tags"]
    assert isinstance(categories, list)
    assert isinstance(tags, list)

    assert categories == [{"value": "Tools", "count": 2, "matching_count": 1}]
    assert tags == [{"value": "red", "count": 2, "matching_count": 1}]

    # Without a filter the key is absent rather than equal to `count`, so a
    # client can tell "unpriced" from "everything matches".
    unfiltered = repo.get_distinct_field_values()
    assert unfiltered["categories"] == [{"value": "Tools", "count": 2}]


def test_distinct_values_tallies_the_statuses_items_carry() -> None:
    """One entry per slug an item carries, priced only when a filter came in."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Hammer", status="missing"))
    repo.create_item(ItemCreate(name="Saw", checked_out=True))
    repo.create_item(ItemCreate(name="Novel"))

    # `needs_repair` is defined but on no item, so it has no entry.
    assert repo.get_distinct_field_values()["statuses"] == [
        {"value": "missing", "count": 1},
        {"value": "ok", "count": 2},
    ]
    assert repo.get_distinct_field_values(ItemFilter(checked_out=True))["statuses"] == [
        {"value": "missing", "count": 1, "matching_count": 0},
        {"value": "ok", "count": 2, "matching_count": 1},
    ]


def test_distinct_values_prices_statuses_without_the_status_filter() -> None:
    """A picked status narrows the category and tag tallies, never its own."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Hammer", category="Tools", tags=["red"], status="missing"))
    repo.create_item(ItemCreate(name="Saw", category="Tools", tags=["red"]))
    repo.create_item(
        ItemCreate(name="Drill", category="Tools", tags=["red"], status="needs_repair")
    )
    repo.create_item(ItemCreate(name="Novel", category="Books", tags=["paper"], status="missing"))
    repo.create_item(ItemCreate(name="Atlas", category="Books", tags=["paper"]))

    def matching(result: dict[str, object], facet: str) -> dict[str, int]:
        entries = result[facet]
        assert isinstance(entries, list)
        return {e["value"]: e["matching_count"] for e in entries}

    both = repo.get_distinct_field_values(ItemFilter(tags_any=["red"], status="missing"))
    # The three red items, whatever their status.
    assert matching(both, "statuses") == {"missing": 1, "needs_repair": 1, "ok": 1}
    # Only the red item that is missing.
    assert matching(both, "categories") == {"Books": 0, "Tools": 1}
    assert matching(both, "tags") == {"paper": 0, "red": 1}

    # A status alone leaves the status tally an empty filter: still priced, and
    # every entry matches in full.
    alone = repo.get_distinct_field_values(ItemFilter(status="missing"))
    assert alone["statuses"] == [
        {"value": "missing", "count": 2, "matching_count": 2},
        {"value": "needs_repair", "count": 1, "matching_count": 1},
        {"value": "ok", "count": 2, "matching_count": 2},
    ]
    assert matching(alone, "categories") == {"Books": 1, "Tools": 1}

    # Leaving the key out of one tally does not stop the filter refusing it.
    with pytest.raises(ValidationError):
        repo.get_distinct_field_values(ItemFilter(status="nonesuch"))


def test_list_items_unions_the_category_index_buckets() -> None:
    """The index path and the post-filter must agree on a multi-select."""

    repo = Repository()
    repo.create_item(ItemCreate(name="Hammer", category="Tools"))
    repo.create_item(ItemCreate(name="Novel", category="Books"))
    repo.create_item(ItemCreate(name="Soap", category="Cleaning"))

    page = repo.list_items(flt=ItemFilter(categories=["tools", "BOOKS"]))
    assert sorted(it.name for it in page["items"]) == ["Hammer", "Novel"]
    assert page["total"] == LOADED_ITEM_COUNT

    # A selection nothing carries is an empty page, not the whole inventory.
    empty = repo.list_items(flt=ItemFilter(categories=["Nonesuch"]))
    assert empty["items"] == []
    assert empty["total"] == 0


def test_list_items_unions_the_location_index_buckets() -> None:
    repo = Repository()
    kitchen = repo.create_location(name="Kitchen")
    drawer = repo.create_location(name="Drawer", parent_id=kitchen.id)
    garage = repo.create_location(name="Garage")
    repo.create_item(ItemCreate(name="Whisk", location_id=drawer.id))
    repo.create_item(ItemCreate(name="Spanner", location_id=garage.id))
    repo.create_item(ItemCreate(name="Loose"))

    subtree = repo.list_items(
        flt=ItemFilter(location_ids=[str(kitchen.id), str(garage.id)], include_subtree=True)
    )
    assert sorted(it.name for it in subtree["items"]) == ["Spanner", "Whisk"]

    # One flag for the whole selection: the drawer is not itself selected.
    direct = repo.list_items(
        flt=ItemFilter(location_ids=[str(kitchen.id), str(garage.id)], include_subtree=False)
    )
    assert [it.name for it in direct["items"]] == ["Spanner"]


def test_matching_by_location_counts_a_multi_select_the_same_way() -> None:
    """The tree's counts ride the same candidate path, so they must not drift."""

    repo = Repository()
    kitchen = repo.create_location(name="Kitchen")
    garage = repo.create_location(name="Garage")
    repo.create_item(ItemCreate(name="Whisk", location_id=kitchen.id, category="Tools"))
    repo.create_item(ItemCreate(name="Spanner", location_id=garage.id, category="Books"))

    counts = repo.count_matching_by_location(ItemFilter(categories=["Tools", "Books"]))
    assert counts == {str(kitchen.id): 1, str(garage.id): 1}

    narrowed = repo.count_matching_by_location(ItemFilter(categories=["Tools"]))
    assert narrowed == {str(kitchen.id): 1}


def test_location_sort_paginates_on_a_cursor_that_round_trips() -> None:
    """The cursor's key comes from the same helper the sort does.

    A page boundary minted under one rule and read under another is what makes
    an item repeat or go missing between pages.
    """

    repo = Repository()
    garage = repo.create_location(name="Garage")
    shelf = repo.create_location(name="Shelf A", parent_id=garage.id)
    cellar = repo.create_location(name="Cellar")
    repo.create_item(ItemCreate(name="Deep", location_id=shelf.id))
    repo.create_item(ItemCreate(name="Shallow", location_id=garage.id))
    repo.create_item(ItemCreate(name="Elsewhere", location_id=cellar.id))
    repo.create_item(ItemCreate(name="Loose"))

    sort = Sort(field="location", order="asc")
    seen: list[str] = []
    cursor: str | None = None
    for _ in range(4):
        page = repo.list_items(sort=sort, limit=2, cursor=cursor)
        seen.extend(it.name for it in page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            break

    # Cellar, then Garage, then Garage / Shelf A — and the unlocated item last.
    assert seen == ["Elsewhere", "Shallow", "Deep", "Loose"]
    assert cursor is None

    # Descending reverses the located ones and still ends on the unlocated one.
    desc = repo.list_items(sort=Sort(field="location", order="desc"))
    assert [it.name for it in desc["items"]] == ["Deep", "Shallow", "Elsewhere", "Loose"]


def test_a_cursor_minted_under_the_location_sort_is_refused_by_another() -> None:
    """#197's rule holds for the new field too: no silent re-pagination."""

    repo = Repository()
    garage = repo.create_location(name="Garage")
    for i in range(4):
        repo.create_item(ItemCreate(name=f"Item {i}", location_id=garage.id))

    page = repo.list_items(sort=Sort(field="location", order="asc"), limit=2)
    assert isinstance(page["next_cursor"], str)

    with pytest.raises(ValidationError):
        repo.list_items(sort=Sort(field="name", order="asc"), limit=2, cursor=page["next_cursor"])


def _area_world() -> tuple[Repository, dict[str, str]]:
    """A location in area "cellar" with an item, plus items directly in "cellar" and "attic"."""

    repo = Repository()
    shelf = repo.create_location(name="Shelf", area_id="cellar")
    ids = {
        "located": str(repo.create_item(ItemCreate(name="Located", location_id=str(shelf.id))).id),
        "on_floor": str(repo.create_item(ItemCreate(name="On floor", area_id="cellar")).id),
        "in_attic": str(repo.create_item(ItemCreate(name="In attic", area_id="attic")).id),
        "nowhere": str(repo.create_item(ItemCreate(name="Nowhere")).id),
        "shelf": str(shelf.id),
    }
    return repo, ids


def _names(repo: Repository, flt: ItemFilter | None = None, sort: Sort | None = None) -> list[str]:
    return [it.name for it in repo.list_items(flt=flt, sort=sort, limit=None)["items"]]


def test_an_item_directly_in_an_area_is_in_that_area_and_in_no_location() -> None:
    repo, ids = _area_world()

    assert sorted(_names(repo, ItemFilter(area_id="cellar"))) == ["Located", "On floor"]
    assert _names(repo, ItemFilter(area_id="attic")) == ["In attic"]
    assert _names(repo, ItemFilter(location_id=ids["shelf"])) == ["Located"]
    # Not placed means no location and no area.
    assert _names(repo, ItemFilter(orphaned_only=True)) == ["Nowhere"]
    assert repo.get_counts()["no_location_count"] == 1

    repo.update_item(ids["on_floor"], ItemUpdate(area_id=None))
    assert sorted(_names(repo, ItemFilter(orphaned_only=True))) == ["Nowhere", "On floor"]
    assert repo.get_counts()["no_location_count"] == 2  # noqa: PLR2004
    assert _names(repo, ItemFilter(area_id="cellar")) == ["Located"]


@pytest.mark.parametrize("order", ["asc", "desc"])
def test_a_location_sort_reads_located_then_area_only_then_not_placed(order: str) -> None:
    repo, _ = _area_world()
    sort = Sort(field="location", order=order)  # type: ignore[typeddict-item]
    expected = [["Located"], ["In attic", "On floor"], ["Nowhere"]]

    names = _names(repo, sort=sort)
    page = repo.list_items(sort=sort, limit=2)
    second = repo.list_items(sort=sort, limit=2, cursor=page["next_cursor"])  # type: ignore[arg-type]

    assert [names[:1], sorted(names[1:3]), names[3:]] == expected
    # A cursor resumes across the area-only band.
    assert [it.name for it in page["items"] + second["items"]] == names


def test_items_placed_directly_in_areas_are_counted_per_area() -> None:
    repo, _ = _area_world()

    assert repo.count_items_placed_in_areas() == {"cellar": (1, None), "attic": (1, None)}
    # A filter reports how many each area keeps, and still lists an area it keeps none of.
    assert repo.count_items_placed_in_areas(ItemFilter(q="floor")) == {
        "cellar": (1, 1),
        "attic": (1, 0),
    }


def test_no_item_write_changes_a_location() -> None:
    """An item can be filed, moved between areas and a location, and deleted; the tree stays."""

    repo, ids = _area_world()
    tree = {str(loc.id): loc for loc in repo.iter_locations()}
    other = repo.create_location(name="Other", area_id="attic")
    tree[str(other.id)] = other

    made = repo.create_item(ItemCreate(name="New", area_id="garage"))
    repo.update_item(ids["located"], ItemUpdate(area_id="garage"))
    repo.update_item(ids["on_floor"], ItemUpdate(location_id=str(other.id)))
    repo.update_item(ids["in_attic"], ItemUpdate(location_id=None, area_id=None))
    repo.delete_item(made.id)
    repo.delete_item(ids["nowhere"])

    assert {str(loc.id): loc for loc in repo.iter_locations()} == tree
