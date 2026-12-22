"""Tests for an item's lists of check-outs, inspections and reminders: the writes, the refusals,
rows from before the lists, and what filters and counts read off them.
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

import pytest
from custom_components.haventory.exceptions import (
    ConflictError,
    HaventoryError,
    NotFoundError,
    ValidationError,
)
from custom_components.haventory.models import Item
from custom_components.haventory.query import ItemFilter, Sort
from custom_components.haventory.repository import Repository
from custom_components.haventory.validation import (
    CHECKOUTS_MAX_COUNT,
    INSPECTIONS_MAX_COUNT,
    REMINDERS_MAX_COUNT,
)

from date_helpers import day_offset

MONTHLY = {"unit": "months", "count": 1}
LISTS = ("checkouts", "inspections", "reminders")


def _create(repo: Repository, name: str = "Drill", **fields: Any) -> Item:
    return repo.create_item({"name": name, "quantity": 5, **fields})


def _refused(key: str, placeholders: dict[str, str] | None, call: Any) -> None:
    with pytest.raises(HaventoryError) as refused:
        call()
    assert refused.value.translation_key == key
    assert refused.value.translation_placeholders == placeholders


def _several(repo: Repository) -> Item:
    """Two of each function, written soonest last."""

    return _create(
        repo,
        checkouts=[
            {"quantity": 1, "due_date": "2027-03-01", "note": "Anna"},
            {"quantity": 2, "due_date": "2027-02-01", "note": "Tom"},
        ],
        inspections=[{"date": "2027-05-01", "note": "TÜV"}, {"date": "2027-04-01"}],
        reminders=[
            {"date": "2027-07-01", "interval": MONTHLY, "note": "oil"},
            {"date": "2027-06-01", "note": "battery"},
        ],
    )


def _as_written(item: Item, field: str) -> list[dict[str, Any]]:
    """One list as a client reads it and may send it back."""

    return item.to_dict()[field]  # type: ignore[no-any-return]


# --- check-out and check-in --------------------------------------------------------


def test_each_check_out_adds_one_and_omitting_the_quantity_takes_what_is_left() -> None:
    repo = Repository()
    item = _create(repo)

    first = repo.check_out(item.id, quantity=2, due_date="2027-02-01", checkout_note="Tom")
    second = repo.check_out(item.id, checkout_note="Anna")

    assert [(c.quantity, c.due_date, c.note) for c in second.checkouts] == [
        (2, "2027-02-01", "Tom"),
        (3, None, "Anna"),
    ]
    assert (first.version, second.version, second.quantity) == (2, 3, 5)
    assert repo.get_counts()["checked_out_count"] == 1


def test_the_flat_fields_follow_the_soonest_check_out_with_undated_last() -> None:
    repo = Repository()
    item = _create(repo)
    repo.check_out(item.id, quantity=1, checkout_note="no date")
    assert repo.get_item(item.id).due_date is None

    later = repo.check_out(item.id, quantity=1, due_date="2027-03-01", checkout_note="later")
    sooner = repo.check_out(item.id, quantity=1, due_date="2027-02-01", checkout_note="sooner")

    assert (later.due_date, later.checkout_note) == ("2027-03-01", "later")
    assert (sooner.due_date, sooner.checkout_note) == ("2027-02-01", "sooner")
    assert [c.note for c in sooner.checkouts] == ["sooner", "later", "no date"]


@pytest.mark.parametrize("quantity", [0, -1, True, 1.5, "2"])
def test_a_check_out_of_no_whole_quantity_is_refused(quantity: object) -> None:
    repo = Repository()
    item = _create(repo)

    _refused(
        "checkout_quantity_too_small", None, lambda: repo.check_out(item.id, quantity=quantity)
    )
    assert repo.get_item(item.id) is item


def test_a_check_out_beyond_what_is_left_is_refused_with_the_numbers() -> None:
    repo = Repository()
    item = _create(repo)
    repo.check_out(item.id, quantity=3)

    _refused(
        "checkout_over_stock",
        {"wanted": "3", "left": "2", "quantity": "5"},
        lambda: repo.check_out(item.id, quantity=3),
    )
    repo.check_out(item.id, quantity=2)
    _refused("checkout_none_left", {"out": "5"}, lambda: repo.check_out(item.id))


def test_a_check_out_with_none_in_stock_says_so() -> None:
    repo = Repository()
    item = _create(repo, quantity=0)

    _refused("checkout_no_stock", None, lambda: repo.check_out(item.id))


def test_the_check_out_past_the_cap_is_refused() -> None:
    repo = Repository()
    item = _create(repo, quantity=CHECKOUTS_MAX_COUNT + 5)
    for _ in range(CHECKOUTS_MAX_COUNT):
        repo.check_out(item.id, quantity=1)

    _refused(
        "checkouts_too_many",
        {"max": str(CHECKOUTS_MAX_COUNT)},
        lambda: repo.check_out(item.id, quantity=1),
    )
    assert len(repo.get_item(item.id).checkouts) == CHECKOUTS_MAX_COUNT


def test_check_in_ends_the_one_named_or_all() -> None:
    repo = Repository()
    item = _several(repo)
    soonest, other = item.checkouts

    one = repo.check_in(item.id, checkout_id=str(soonest.id))

    assert one.checkouts == (other,)
    assert (one.due_date, one.checkout_note) == ("2027-03-01", "Anna")
    with pytest.raises(NotFoundError) as refused:
        repo.check_in(item.id, checkout_id=str(soonest.id))
    assert refused.value.translation_key == "checkout_not_found"

    repo.check_out(item.id, quantity=1)
    assert repo.check_in(item.id).checkouts == ()
    assert repo.get_counts()["checked_out_count"] == 0


@pytest.mark.parametrize(
    "call",
    [
        lambda repo, item: repo.check_out(item.id, quantity=1, expected_version=99),
        lambda repo, item: repo.check_in(item.id, expected_version=99),
        lambda repo, item: repo.clear_reminder(item.id, expected_version=99),
        lambda repo, item: repo.bump_reminder(item.id, today=date.today(), expected_version=99),
        lambda repo, item: repo.update_item(item.id, {"checkouts": []}, expected_version=99),
    ],
    ids=["check_out", "check_in", "clear", "bump", "update_list"],
)
def test_a_stale_version_is_a_conflict_and_changes_nothing(call: Any) -> None:
    repo = Repository()
    item = _several(repo)

    with pytest.raises(ConflictError):
        call(repo, item)

    assert repo.get_item(item.id) is item


# --- writing the lists -------------------------------------------------------------


@pytest.mark.parametrize("field", LISTS)
def test_a_list_write_keeps_the_ids_it_names_and_makes_one_for_a_new_entry(field: str) -> None:
    repo = Repository()
    item = _several(repo)
    kept = _as_written(item, field)[0]
    new = {"quantity": 1} if field == "checkouts" else {"date": "2028-01-01"}

    updated = repo.update_item(item.id, {field: [kept, new]})

    entries = _as_written(updated, field)
    assert len(entries) == len([kept, new])
    assert kept in entries
    (added,) = [entry for entry in entries if entry != kept]
    assert added["id"] not in {entry["id"] for entry in _as_written(item, field)}


@pytest.mark.parametrize("field", LISTS)
def test_null_clears_a_list_and_leaves_the_others(field: str) -> None:
    repo = Repository()
    item = _several(repo)

    updated = repo.update_item(item.id, {field: None})

    assert [len(getattr(updated, name)) for name in LISTS] == [
        0 if name == field else 2 for name in LISTS
    ]


_ENTRY_ID = str(uuid.uuid4())


@pytest.mark.parametrize(
    ("write", "fragment"),
    [
        ({"checkouts": [{"quantity": 1, "due": "2027-01-01"}]}, "unknown key"),
        ({"inspections": [{"date": "2027-01-01", "interval": None}]}, "unknown key"),
        ({"reminders": [{"date": "2027-01-01", "notes": "x"}]}, "unknown key"),
        ({"checkouts": [{"id": _ENTRY_ID}, {"id": _ENTRY_ID}]}, "same id"),
        ({"inspections": [{"id": _ENTRY_ID, "date": "2027-01-01"}] * 2}, "same id"),
        ({"reminders": [{"id": _ENTRY_ID, "date": "2027-01-01"}] * 2}, "same id"),
        ({"checkouts": [], "due_date": None}, "not both"),
        ({"inspections": [], "inspection_date": None}, "not both"),
        ({"reminders": None, "reminder_note": "x"}, "not both"),
        ({"inspections": [{"note": "no date"}]}, "inspection_date is required"),
        ({"reminders": [{"date": ""}]}, "reminder_date is required"),
        ({"checkouts": {"quantity": 1}}, "list of objects"),
    ],
)
def test_a_list_write_that_could_lose_something_is_refused(
    write: dict[str, Any], fragment: str
) -> None:
    repo = Repository()
    item = _several(repo)

    with pytest.raises(ValidationError, match=fragment):
        repo.update_item(item.id, write)

    assert repo.get_item(item.id) is item


@pytest.mark.parametrize(
    ("field", "cap"),
    [("inspections", INSPECTIONS_MAX_COUNT), ("reminders", REMINDERS_MAX_COUNT)],
)
def test_a_list_takes_its_cap_and_no_more(field: str, cap: int) -> None:
    repo = Repository()
    item = _create(repo, **{field: [{"date": "2027-01-01"}] * cap})
    assert len(getattr(item, field)) == cap

    _refused(
        f"{field}_too_many",
        {"max": str(cap)},
        lambda: repo.update_item(item.id, {field: [{"date": "2027-01-01"}] * (cap + 1)}),
    )


@pytest.mark.parametrize(
    ("write", "key", "placeholders"),
    [
        ({"quantity": 2}, "quantity_below_checked_out", {"out": "3"}),
        (
            {"checkouts": [{"quantity": 4}, {"quantity": 2}]},
            "checkouts_over_stock",
            {"out": "6", "quantity": "5"},
        ),
    ],
)
def test_no_write_leaves_more_out_than_there_is(
    write: dict[str, Any], key: str, placeholders: dict[str, str]
) -> None:
    repo = Repository()
    item = _several(repo)

    _refused(key, placeholders, lambda: repo.update_item(item.id, write))

    assert repo.get_item(item.id) is item
    # Down to exactly what is out is fine.
    assert repo.update_item(item.id, {"quantity": item.quantity_out}).quantity == item.quantity_out


# --- the flat fields ---------------------------------------------------------------


@pytest.mark.parametrize(
    "write",
    [
        {"checked_out": True, "due_date": "2027-02-01", "checkout_note": "Tom"},
        {"inspection_date": "2027-04-01", "inspection_note": None},
        {"inspection_date": "2027-04-01", "inspection_note": ""},
        {"reminder_date": "2027-06-01", "reminder_interval": None, "reminder_note": "battery"},
    ],
    ids=["checkouts", "inspections", "inspection_empty_note", "reminders"],
)
def test_an_unchanged_flat_value_sent_back_leaves_several_entries(write: dict[str, Any]) -> None:
    """A client that resends every field it holds must not fold the list into one."""

    repo = Repository()
    item = _several(repo)

    updated = repo.update_item(item.id, {"name": "Saw", **write})

    assert [getattr(updated, name) for name in LISTS] == [getattr(item, name) for name in LISTS]


@pytest.mark.parametrize(
    ("write", "field"),
    [
        ({"due_date": "2027-09-01"}, "checkouts"),
        ({"checkout_note": "Eve"}, "checkouts"),
        ({"inspection_date": None}, "inspections"),
        ({"reminder_date": "2027-09-01"}, "reminders"),
    ],
)
def test_a_flat_change_on_several_entries_is_refused(write: dict[str, Any], field: str) -> None:
    repo = Repository()
    item = _several(repo)

    _refused("function_has_several", {"field": field}, lambda: repo.update_item(item.id, write))

    assert repo.get_item(item.id) is item


def test_a_flat_change_edits_the_single_entry_in_place() -> None:
    repo = Repository()
    item = _create(
        repo,
        checkouts=[{"quantity": 2, "note": "Tom"}],
        inspections=[{"date": "2027-04-01", "note": "TÜV"}],
        reminders=[{"date": "2027-06-01", "note": "battery"}],
    )

    updated = repo.update_item(
        item.id,
        {
            "due_date": "2027-02-01",
            "inspection_date": "2027-05-01",
            "reminder_date": "2027-07-01",
        },
    )

    (checkout,), (inspection,), (reminder,) = (getattr(updated, name) for name in LISTS)
    assert [checkout.id, inspection.id, reminder.id] == [
        getattr(item, name)[0].id for name in LISTS
    ]
    # The quantity and the notes a flat write does not name stay.
    assert (checkout.quantity, checkout.due_date, checkout.note) == (2, "2027-02-01", "Tom")
    assert (inspection.date, inspection.note) == ("2027-05-01", "TÜV")
    assert (reminder.date, reminder.anchor, reminder.note) == (
        "2027-07-01",
        "2027-07-01",
        "battery",
    )


@pytest.mark.parametrize(
    "write", [{"checked_out": False}, {"checked_out": False, "due_date": None}]
)
def test_checked_out_false_ends_every_check_out(write: dict[str, Any]) -> None:
    repo = Repository()
    item = _several(repo)

    updated = repo.update_item(item.id, write)

    assert (updated.checkouts, updated.due_date) == ((), None)
    assert updated.inspections == item.inspections


# --- reminders by id ---------------------------------------------------------------


def test_clear_removes_the_reminder_named_or_all() -> None:
    repo = Repository()
    item = _several(repo)
    battery, oil = item.reminders

    one = repo.clear_reminder(item.id, reminder_id=str(battery.id))

    assert one.reminders == (oil,)
    with pytest.raises(NotFoundError) as refused:
        repo.clear_reminder(item.id, reminder_id=str(battery.id))
    assert refused.value.translation_key == "reminder_not_found"
    repo.update_item(item.id, {"reminders": _as_written(item, "reminders")})
    assert repo.clear_reminder(item.id).reminders == ()


def test_a_bump_moves_the_reminder_named_or_the_soonest_and_reorders() -> None:
    repo = Repository()
    item = _create(
        repo,
        reminders=[
            {"date": "2027-01-31", "interval": MONTHLY},
            {"date": "2027-02-15", "interval": {"unit": "days", "count": 10}},
        ],
    )
    monthly, frequent = item.reminders
    today = date(2027, 1, 1)

    bumped = repo.bump_reminder(item.id, today=today)

    assert [(r.id, r.date, r.anchor) for r in bumped.reminders] == [
        (frequent.id, "2027-02-15", "2027-02-15"),
        (monthly.id, "2027-02-28", "2027-01-31"),
    ]
    assert bumped.reminder_date == "2027-02-15"
    named = repo.bump_reminder(item.id, today=today, reminder_id=str(monthly.id))
    assert [(r.date, r.anchor) for r in named.reminders][1] == ("2027-03-31", "2027-01-31")
    with pytest.raises(NotFoundError):
        repo.bump_reminder(item.id, today=today, reminder_id=str(uuid.uuid4()))


def test_a_reminder_list_sent_back_keeps_each_anchor_until_its_date_changes() -> None:
    repo = Repository()
    item = _create(repo, reminders=[{"date": "2027-01-31", "interval": MONTHLY}])
    bumped = repo.bump_reminder(item.id, today=date(2027, 1, 31))
    (sent,) = _as_written(bumped, "reminders")

    resent = repo.update_item(item.id, {"reminders": [{**sent, "note": "oil"}]})

    assert (resent.reminder_date, resent.reminder_anchor) == ("2027-02-28", "2027-01-31")
    moved = repo.update_item(item.id, {"reminders": [{**sent, "date": "2027-03-05"}]})
    assert (moved.reminder_date, moved.reminder_anchor) == ("2027-03-05", "2027-03-05")


@pytest.mark.parametrize(
    ("back_to", "anchor"),
    [
        pytest.param("2027-02-28", "2027-01-31", id="a_date_of_the_series"),
        pytest.param("2027-01-31", "2027-01-31", id="its_first_date"),
        pytest.param("2027-02-27", "2027-02-27", id="any_other_date"),
    ],
)
def test_a_reminder_moved_back_along_its_series_keeps_the_anchor(back_to: str, anchor: str) -> None:
    """Undoing "done" must not turn a series on the 31st into one on the 28th."""

    repo = Repository()
    item = _create(repo, reminders=[{"date": "2027-01-31", "interval": MONTHLY}])
    for day in (date(2027, 1, 31), date(2027, 2, 28)):
        bumped = repo.bump_reminder(item.id, today=day)
    assert bumped.reminder_date == "2027-03-31"
    (sent,) = _as_written(bumped, "reminders")

    listed = repo.update_item(item.id, {"reminders": [{**sent, "date": back_to}]})
    assert (listed.reminder_date, listed.reminder_anchor) == (back_to, anchor)

    other = _create(repo, reminders=[{"date": "2027-01-31", "interval": MONTHLY}])
    repo.bump_reminder(other.id, today=date(2027, 2, 28))
    flat = repo.update_item(other.id, {"reminder_date": back_to})
    assert (flat.reminder_date, flat.reminder_anchor) == (back_to, anchor)


# --- rows from before the lists ----------------------------------------------------


def _legacy(quantity: int, **flat: Any) -> tuple[dict[str, Any], str]:
    """A schema 5 store holding one item with flat fields."""

    item_id = str(uuid.uuid4())
    row = {"id": item_id, "name": "Drill", "quantity": quantity, **flat}
    return {"schema_version": 5, "items": {item_id: row}, "locations": {}}, item_id


@pytest.mark.parametrize(("quantity", "lent"), [(3, 3), (0, 1)])
def test_a_flat_check_out_takes_the_whole_quantity_and_loads_the_same_twice(
    quantity: int, lent: int
) -> None:
    payload, item_id = _legacy(
        quantity,
        checked_out=True,
        due_date="2027-02-01",
        inspection_date="2027-04-01",
        reminder_date="2027-06-01",
    )

    item = Repository.from_state(payload).get_item(item_id)
    again = Repository.from_state(payload).get_item(item_id)

    assert [c.quantity for c in item.checkouts] == [lent]
    assert [str(getattr(item, name)[0].id) for name in LISTS] == [item_id] * 3
    assert [getattr(item, name) for name in LISTS] == [getattr(again, name) for name in LISTS]
    reloaded = Repository.from_state(Repository.from_state(payload).export_state())
    assert reloaded.get_item(item_id) == item


def test_an_item_out_with_none_in_stock_stays_editable_and_can_be_checked_in() -> None:
    payload, item_id = _legacy(0, checked_out=True)
    repo = Repository.from_state(payload)

    renamed = repo.update_item(item_id, {"name": "Saw", "due_date": "2027-02-01"})

    assert (renamed.name, renamed.quantity, renamed.due_date) == ("Saw", 0, "2027-02-01")
    _refused("checkout_none_left", {"out": "1"}, lambda: repo.check_out(item_id))
    assert Repository.from_state(repo.export_state()).get_item(item_id) == renamed
    assert repo.check_in(item_id).checkouts == ()


# --- filters, sorts, counts and search ---------------------------------------------


def _names(repo: Repository, **flt: Any) -> list[str]:
    return [item.name for item in repo.list_items(flt=ItemFilter(**flt))["items"]]


def test_an_item_with_an_overdue_and_a_future_check_out_counts_once() -> None:
    repo = Repository()
    item = _create(
        repo,
        checkouts=[
            {"quantity": 1, "due_date": day_offset(30)},
            {"quantity": 1, "due_date": day_offset(-1)},
        ],
    )
    other = _create(repo, "Saw", checkouts=[{"quantity": 1, "due_date": day_offset(5)}])

    def counts() -> tuple[int, int]:
        found = repo.get_counts()
        return found["checked_out_count"], found["overdue_count"]

    assert counts() == (2, 1)
    assert _names(repo, overdue_only=True) == ["Drill"]
    by_due = repo.list_items(sort=Sort(field="due_date", order="asc"))["items"]
    assert [i.id for i in by_due] == [item.id, other.id]

    repo.check_in(item.id, checkout_id=str(item.checkouts[0].id))

    assert counts() == (2, 0)
    assert _names(repo, overdue_only=True) == []
    by_due = repo.list_items(sort=Sort(field="due_date", order="asc"))["items"]
    assert [i.id for i in by_due] == [other.id, item.id]


def test_search_finds_the_note_of_any_entry_until_it_goes() -> None:
    repo = Repository()
    item = _several(repo)

    for note in ("Anna", "Tom", "TÜV", "oil", "battery"):
        assert _names(repo, q=note.lower()) == ["Drill"], note

    repo.check_in(item.id, checkout_id=str(item.checkouts[1].id))
    assert _names(repo, q="anna") == []
    assert _names(repo, q="tom") == ["Drill"]
