"""The dated functions an item can be used for: its check-outs, inspections and reminders.

An item holds a list of each. Every list is kept soonest first, so entry 0 is what the item's flat
fields (``due_date``, ``inspection_date``, ``reminder_date`` and the rest) summarise. Free of I/O.

``parse_*`` read a client's write and refuse what is wrong with it; ``load_*`` read a stored row,
where a note or an interval no write could have left reads as none.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass, replace
from typing import Any, Final, Protocol, TypeIs

from .exceptions import ValidationError
from .validation import (
    CHECKOUTS_MAX_COUNT,
    INSPECTIONS_MAX_COUNT,
    REMINDER_COUNT_MAX,
    REMINDER_UNITS,
    REMINDERS_MAX_COUNT,
    parse_uuid4,
    validate_note,
    validate_optional_date,
)


@dataclass(frozen=True, slots=True)
class ReminderInterval:
    """How far apart a reminder's occurrences fall. Frozen, so items can share one."""

    unit: str
    count: int


@dataclass(frozen=True, slots=True)
class Checkout:
    """Part of an item's quantity that is out: how many, until when, and one line on who has it."""

    id: uuid.UUID
    quantity: int
    due_date: str | None = None  # YYYY-MM-DD
    note: str | None = None


@dataclass(frozen=True, slots=True)
class Inspection:
    id: uuid.UUID
    date: str  # YYYY-MM-DD
    note: str | None = None


@dataclass(frozen=True, slots=True)
class Reminder:
    """``date`` is the next unmarked occurrence and moves on a bump; ``anchor`` stays, so a series
    on the 31st returns to the 31st.
    """

    id: uuid.UUID
    date: str  # YYYY-MM-DD
    anchor: str  # YYYY-MM-DD
    interval: ReminderInterval | None = None
    note: str | None = None


class _Entry(Protocol):
    @property
    def id(self) -> uuid.UUID: ...


def quantity_out(checkouts: Iterable[Checkout]) -> int:
    """How many of the item its check-outs cover."""

    return sum(checkout.quantity for checkout in checkouts)


def checkouts_in_order(checkouts: Iterable[Checkout]) -> tuple[Checkout, ...]:
    """Soonest due first, undated last; entries due the same day keep their order."""

    return tuple(sorted(checkouts, key=lambda c: (c.due_date is None, c.due_date or "")))


def dated_in_order[T: (Inspection, Reminder)](entries: Iterable[T]) -> tuple[T, ...]:
    return tuple(sorted(entries, key=lambda entry: entry.date))


def serialize_checkout(checkout: Checkout) -> dict[str, Any]:
    return {
        "id": str(checkout.id),
        "quantity": checkout.quantity,
        "due_date": checkout.due_date,
        "note": checkout.note,
    }


def serialize_inspection(inspection: Inspection) -> dict[str, Any]:
    return {"id": str(inspection.id), "date": inspection.date, "note": inspection.note}


def serialize_reminder(reminder: Reminder) -> dict[str, Any]:
    return {
        "id": str(reminder.id),
        "date": reminder.date,
        "anchor": reminder.anchor,
        "interval": serialize_reminder_interval(reminder.interval),
        "note": reminder.note,
    }


def _is_int_not_bool(value: object) -> TypeIs[int]:
    return isinstance(value, int) and not isinstance(value, bool)


def validate_checkout_quantity(value: object) -> int:
    if not _is_int_not_bool(value) or value < 1:
        raise ValidationError(
            "a check-out's quantity must be an integer >= 1", key="checkout_quantity_too_small"
        )
    return value


def _entry(raw: object, *, field: str, keys: Collection[str]) -> Mapping[str, Any]:
    """One list entry as a mapping, refusing a key it does not have so a typo loses nothing."""

    if not isinstance(raw, Mapping):
        raise ValidationError(f"each entry of {field} must be an object")
    unknown = sorted(str(key) for key in raw if key not in keys)
    if unknown:
        raise ValidationError(f"unknown key(s) in an entry of {field}: {', '.join(unknown)}")
    return raw


def _entry_id(raw: Mapping[str, Any], *, field: str) -> uuid.UUID:
    """The entry's own id; an entry that names none is new."""

    value = raw.get("id")
    return uuid.uuid4() if value is None else parse_uuid4(value, field_name=f"{field}.id")


def _required_date(value: object, *, field_name: str) -> str:
    if value is None or value == "":
        raise ValidationError(
            f"{field_name} is required",
            key="entry_date_required",
            placeholders={"field": field_name},
        )
    # A non-string is refused there, so what comes back is the date.
    return str(validate_optional_date(value, field_name=field_name))  # type: ignore[arg-type]


def parse_checkout(raw: object) -> Checkout:
    """One check-out as a client writes it; an entry that names no quantity is one unit."""

    entry = _entry(raw, field="checkouts", keys=("id", "quantity", "due_date", "note"))
    return Checkout(
        id=_entry_id(entry, field="checkouts"),
        quantity=validate_checkout_quantity(entry.get("quantity", 1)),
        due_date=validate_optional_date(entry.get("due_date"), field_name="due_date"),
        note=validate_note(entry.get("note"), field_name="checkout_note"),
    )


def parse_inspection(raw: object) -> Inspection:
    entry = _entry(raw, field="inspections", keys=("id", "date", "note"))
    return Inspection(
        id=_entry_id(entry, field="inspections"),
        date=_required_date(entry.get("date"), field_name="inspection_date"),
        note=validate_note(entry.get("note"), field_name="inspection_note"),
    )


_REMINDER_KEYS: Final = ("id", "date", "anchor", "interval", "note")


def parse_reminder(raw: object, *, stored: Collection[Reminder] = ()) -> Reminder:
    """One reminder as a client writes it.

    ``anchor`` is ignored, so an entry can be sent back as it was read. The series starts over on
    the date written unless that is the date ``stored`` already has.
    """

    entry = _entry(raw, field="reminders", keys=_REMINDER_KEYS)
    entry_id = _entry_id(entry, field="reminders")
    date = _required_date(entry.get("date"), field_name="reminder_date")
    before = next((r for r in stored if r.id == entry_id and r.date == date), None)
    return Reminder(
        id=entry_id,
        date=date,
        anchor=before.anchor if before is not None else date,
        interval=validate_reminder_interval(entry.get("interval")),
        note=validate_note(entry.get("note"), field_name="reminder_note"),
    )


def parse_exported_reminder(raw: object) -> Reminder:
    """One reminder of an export document, whose anchor keeps a series mid-flight."""

    entry = _entry(raw, field="reminders", keys=_REMINDER_KEYS)
    reminder = parse_reminder(entry)
    anchor = validate_optional_date(entry.get("anchor"), field_name="reminder_anchor")
    if anchor is None:
        return reminder
    if anchor > reminder.date:
        raise ValidationError("a reminder's anchor must not be later than its date")
    return replace(reminder, anchor=anchor)


def _grows_past(raw: object, cap: int, *, stored: Collection[_Entry]) -> bool:
    """Whether a written list is over its cap and longer than what is stored."""

    return isinstance(raw, list) and len(raw) > cap and len(raw) > len(stored)


def _parse_list[E: _Entry](raw: object, parse: Callable[[object], E], *, field: str) -> list[E]:
    """A whole list as a client writes it; ``None`` clears."""

    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValidationError(f"{field} must be a list of objects")
    entries = [parse(entry) for entry in raw]
    require_distinct_ids(entries, field=field)
    return entries


def require_distinct_ids(entries: Collection[_Entry], *, field: str) -> None:
    if len({entry.id for entry in entries}) != len(entries):
        raise ValidationError(f"two entries of {field} have the same id")


def too_many_checkouts() -> ValidationError:
    return ValidationError(
        f"checkouts must have at most {CHECKOUTS_MAX_COUNT} entries",
        key="checkouts_too_many",
        placeholders={"max": CHECKOUTS_MAX_COUNT},
    )


def parse_checkouts(raw: object, *, stored: Collection[Checkout] = ()) -> tuple[Checkout, ...]:
    if _grows_past(raw, CHECKOUTS_MAX_COUNT, stored=stored):
        raise too_many_checkouts()
    return checkouts_in_order(_parse_list(raw, parse_checkout, field="checkouts"))


def parse_inspections(
    raw: object, *, stored: Collection[Inspection] = ()
) -> tuple[Inspection, ...]:
    if _grows_past(raw, INSPECTIONS_MAX_COUNT, stored=stored):
        raise ValidationError(
            f"inspections must have at most {INSPECTIONS_MAX_COUNT} entries",
            key="inspections_too_many",
            placeholders={"max": INSPECTIONS_MAX_COUNT},
        )
    return dated_in_order(_parse_list(raw, parse_inspection, field="inspections"))


def parse_reminders(raw: object, *, stored: Collection[Reminder] = ()) -> tuple[Reminder, ...]:
    if _grows_past(raw, REMINDERS_MAX_COUNT, stored=stored):
        raise ValidationError(
            f"reminders must have at most {REMINDERS_MAX_COUNT} entries",
            key="reminders_too_many",
            placeholders={"max": REMINDERS_MAX_COUNT},
        )
    return dated_in_order(
        _parse_list(raw, lambda entry: parse_reminder(entry, stored=stored), field="reminders")
    )


def validate_reminder_interval(value: object) -> ReminderInterval | None:
    """Validate `{unit, count}` into a `ReminderInterval`, or none. Count must be at least 1."""

    if value is None:
        return None
    if isinstance(value, ReminderInterval):
        interval = value
    elif isinstance(value, Mapping):
        # `count` is left unchecked here so the guards below can name it.
        interval = ReminderInterval(unit=str(value.get("unit", "")), count=value.get("count", 0))
    else:
        raise ValidationError("reminder_interval must be an object with 'unit' and 'count'")

    if interval.unit not in REMINDER_UNITS:
        raise ValidationError(
            f"reminder_interval.unit must be one of {', '.join(REMINDER_UNITS)}",
            key="reminder_unit_invalid",
            placeholders={"units": ", ".join(REMINDER_UNITS)},
        )
    if not _is_int_not_bool(interval.count) or interval.count < 1:
        raise ValidationError(
            "reminder_interval.count must be an integer >= 1", key="reminder_count_too_small"
        )
    if interval.count > REMINDER_COUNT_MAX:
        raise ValidationError(
            f"reminder_interval.count must be <= {REMINDER_COUNT_MAX}",
            key="reminder_count_too_large",
            placeholders={"max": REMINDER_COUNT_MAX},
        )
    return ReminderInterval(unit=interval.unit, count=int(interval.count))


def validate_reminder_rules(
    *, reminder_date: str | None, reminder_interval: object
) -> tuple[str | None, ReminderInterval | None]:
    """Validate the flat pair: an interval with no date has nothing to count from."""

    normalized_date = validate_optional_date(reminder_date, field_name="reminder_date")
    interval = validate_reminder_interval(reminder_interval)
    if interval is not None and normalized_date is None:
        raise ValidationError(
            "reminder_interval requires a reminder_date to count from",
            key="reminder_interval_without_date",
        )
    return normalized_date, interval


def serialize_reminder_interval(interval: ReminderInterval | None) -> dict[str, Any] | None:
    if interval is None:
        return None
    return {"unit": interval.unit, "count": interval.count}


# --- Reading a stored row ---


def load_note(value: object) -> str | None:
    """Read a stored note; one no write could have left reads as none rather than dropping the
    row.
    """

    try:
        note = validate_note(value, field_name="note")
    except ValidationError:
        return None
    return note if note == value else None


def _load_date(value: object, *, field: str) -> str | None:
    """Read a stored date. Its text is kept unparsed: the calendar reports one it cannot read."""

    if value is not None and not isinstance(value, str):
        raise ValidationError(f"{field} must be text or null")
    return value or None


def _load_interval(value: object) -> ReminderInterval | None:
    try:
        return validate_reminder_interval(value)
    except ValidationError:
        return None


def _load_anchor(value: object, *, date: str) -> str:
    """Read a stored anchor; an absent, unreadable or later one reads as the date."""

    if not isinstance(value, str) or not value or value > date:
        return date
    try:
        return validate_optional_date(value, field_name="reminder_anchor") or date
    except ValidationError:
        return date


def _stored_entries(data: Mapping[str, Any], field: str) -> list[Mapping[str, Any]] | None:
    """A stored row's list, or ``None`` for a row written before the item had one."""

    if field not in data:
        return None
    raw = data[field]
    if not isinstance(raw, list) or not all(isinstance(entry, Mapping) for entry in raw):
        raise ValidationError(f"item.{field} must be a list of objects")
    return raw


# Before schema 6 an item had one of each, as flat fields. Such an entry takes the item's own id:
# every load of the same row gives the same entry, and the calendar event keeps its uid.


def load_checkouts(
    data: Mapping[str, Any], *, item_id: uuid.UUID, item_quantity: int
) -> tuple[Checkout, ...]:
    """Read a row's check-outs. The flat flag meant the whole quantity was out."""

    stored = _stored_entries(data, "checkouts")
    if stored is None:
        if not data.get("checked_out"):
            return ()
        return (
            Checkout(
                id=item_id,
                quantity=max(1, item_quantity),
                due_date=_load_date(data.get("due_date"), field="due_date"),
                note=load_note(data.get("checkout_note")),
            ),
        )
    checkouts = [
        Checkout(
            id=parse_uuid4(entry.get("id"), field_name="checkouts.id"),
            quantity=validate_checkout_quantity(entry.get("quantity")),
            due_date=_load_date(entry.get("due_date"), field="checkouts.due_date"),
            note=load_note(entry.get("note")),
        )
        for entry in stored
    ]
    require_distinct_ids(checkouts, field="checkouts")
    return checkouts_in_order(checkouts)


def _stored_date(entry: Mapping[str, Any], field: str) -> str:
    date = _load_date(entry.get("date"), field=f"{field}.date")
    if date is None:
        raise ValidationError(f"an entry of {field} has no date")
    return date


def load_inspections(data: Mapping[str, Any], *, item_id: uuid.UUID) -> tuple[Inspection, ...]:
    stored = _stored_entries(data, "inspections")
    if stored is None:
        date = _load_date(data.get("inspection_date"), field="inspection_date")
        if date is None:
            return ()
        return (Inspection(item_id, date, load_note(data.get("inspection_note"))),)
    inspections = [
        Inspection(
            id=parse_uuid4(entry.get("id"), field_name="inspections.id"),
            date=_stored_date(entry, "inspections"),
            note=load_note(entry.get("note")),
        )
        for entry in stored
    ]
    require_distinct_ids(inspections, field="inspections")
    return dated_in_order(inspections)


def load_reminders(data: Mapping[str, Any], *, item_id: uuid.UUID) -> tuple[Reminder, ...]:
    stored = _stored_entries(data, "reminders")
    if stored is None:
        date = _load_date(data.get("reminder_date"), field="reminder_date")
        if date is None:
            return ()
        return (
            Reminder(
                id=item_id,
                date=date,
                anchor=_load_anchor(data.get("reminder_anchor"), date=date),
                interval=_load_interval(data.get("reminder_interval")),
                note=load_note(data.get("reminder_note")),
            ),
        )
    reminders = []
    for entry in stored:
        date = _stored_date(entry, "reminders")
        reminders.append(
            Reminder(
                id=parse_uuid4(entry.get("id"), field_name="reminders.id"),
                date=date,
                anchor=_load_anchor(entry.get("anchor"), date=date),
                interval=_load_interval(entry.get("interval")),
                note=load_note(entry.get("note")),
            )
        )
    require_distinct_ids(reminders, field="reminders")
    return dated_in_order(reminders)
