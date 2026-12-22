"""Projection of stored item dates onto calendar occurrences. Pure: no Home Assistant import,
nothing stored.
"""

from __future__ import annotations

import re
from calendar import monthrange
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from types import MappingProxyType
from typing import NamedTuple

from .item_functions import Checkout, Inspection, Reminder, ReminderInterval
from .logs import context_logger
from .models import Item

LOGGER = context_logger(__name__)

# ``(item_id, field, value)`` already warned about: the projection runs on every
# calendar read, and one line per distinct bad value is enough.
_REPORTED_UNREADABLE: set[tuple[str, str, str]] = set()

# What an item can put on the calendar, each from its own list.
KIND_DUE = "due"
KIND_INSPECTION = "inspection"
KIND_REMINDER = "reminder"

# English defaults; `calendar.py` passes the translated patterns. The `_note` pattern is for an item
# whose function carries a note.
SUMMARY_PATTERNS: Mapping[str, str] = MappingProxyType(
    {
        KIND_DUE: "{name} due back",
        KIND_INSPECTION: "{name} inspection",
        KIND_REMINDER: "{name} reminder",
        f"{KIND_DUE}_note": "{name} due back: {note}",
        f"{KIND_INSPECTION}_note": "{name} inspection: {note}",
        f"{KIND_REMINDER}_note": "{name} reminder: {note}",
    }
)

_PLACEHOLDER = re.compile(r"\{name\}|\{note\}")

# What one item's reminder may contribute to one window.
MAX_REMINDER_OCCURRENCES = 500

_ONE_DAY = timedelta(days=1)

_NO_AREA_NAMES: Mapping[str, str] = MappingProxyType({})


@dataclass(frozen=True, slots=True)
class _Wording:
    """The text an event is given: summary patterns and the names of areas."""

    summaries: Mapping[str, str]
    area_names: Mapping[str, str]


class _Dated(NamedTuple):
    """A check-out or an inspection and the date it stores, not yet parsed."""

    kind: str
    entry: Checkout | Inspection
    stored: str


class _Occurrence(NamedTuple):
    """One day an item's date falls on, before any text is made for it."""

    kind: str
    entry: Checkout | Inspection | Reminder
    day: date
    recurring: bool = False


@dataclass(frozen=True, slots=True)
class ProjectedEvent:
    """One all-day occurrence. `end` is exclusive, and `uid` is stable across reads."""

    uid: str
    summary: str
    description: str
    start: date
    end: date
    item_id: str
    kind: str


def window_dates(start: datetime, end: datetime) -> tuple[date, date]:
    """Reduce a local datetime range to the half-open range of days it touches (the end rounds
    up).
    """

    last = end.date()
    return start.date(), (last + _ONE_DAY if end.time() != time.min else last)


def build_events(
    items: Iterable[Item],
    start: date,
    end: date,
    *,
    summaries: Mapping[str, str] = SUMMARY_PATTERNS,
    area_names: Mapping[str, str] = _NO_AREA_NAMES,
) -> list[ProjectedEvent]:
    """Every occurrence inside the half-open `[start, end)`, ordered for display."""

    wording = _Wording(summaries, area_names)
    return sorted(
        (
            _event(item, occurrence, wording=wording)
            for item in items
            for occurrence in _item_occurrences(item, start, end)
        ),
        key=_order,
    )


def next_event(
    items: Iterable[Item],
    on_or_after: date,
    *,
    summaries: Mapping[str, str] = SUMMARY_PATTERNS,
    area_names: Mapping[str, str] = _NO_AREA_NAMES,
) -> ProjectedEvent | None:
    """The earliest occurrence on or after `on_or_after` (today counts), or none."""

    # Every write runs this over the whole inventory, so only the earliest day's events are built.
    earliest: date | None = None
    tied: list[tuple[Item, _Occurrence]] = []
    for item in items:
        for occurrence in _item_occurrences(item, on_or_after, date.max, limit=1):
            if earliest is None or occurrence.day < earliest:
                earliest = occurrence.day
                tied = [(item, occurrence)]
            elif occurrence.day == earliest:
                tied.append((item, occurrence))
    wording = _Wording(summaries, area_names)
    return min((_event(item, o, wording=wording) for item, o in tied), key=_order, default=None)


def next_occurrence_after(anchor: date, interval: ReminderInterval, after: date) -> date:
    """Where a recurring reminder lands once it has been done."""

    return _occurrence(anchor, interval, _first_step_after(anchor, interval, after))


def _subject(item: Item, entry: Checkout | Inspection | Reminder) -> str:
    """The item's name, led by how many are out when a check-out covers part of the quantity."""

    if isinstance(entry, Checkout) and entry.quantity < item.quantity:
        return f"{entry.quantity} × {item.name}"  # noqa: RUF001 - a multiplication sign is meant
    return item.name


def _summary(wording: _Wording, item: Item, occurrence: _Occurrence) -> str:
    """One event's title, substituted in one pass so braces in a name or note stay as written."""

    kind, note = occurrence.kind, occurrence.entry.note
    pattern_kind = f"{kind}_note" if note else kind
    pattern = wording.summaries.get(pattern_kind) or SUMMARY_PATTERNS[pattern_kind]
    values = {"{name}": _subject(item, occurrence.entry), "{note}": note or ""}
    return _PLACEHOLDER.sub(lambda match: values[match.group()], pattern)


def _item_occurrences(
    item: Item, start: date, end: date, *, limit: int = MAX_REMINDER_OCCURRENCES
) -> Iterator[_Occurrence]:
    """``limit`` bounds what one reminder contributes."""

    for checkout in item.checkouts:
        if checkout.due_date is not None:
            yield from _within(start, end, item, _Dated(KIND_DUE, checkout, checkout.due_date))
    for inspection in item.inspections:
        dated = _Dated(KIND_INSPECTION, inspection, inspection.date)
        yield from _within(start, end, item, dated)
    for reminder in item.reminders:
        yield from _reminder_occurrences(item, reminder, start, end, limit=limit)


def _within(start: date, end: date, item: Item, dated: _Dated) -> Iterator[_Occurrence]:
    day = _stored_date(item, f"{dated.kind}_date", dated.stored)
    if day is not None and start <= day < end:
        yield _Occurrence(dated.kind, dated.entry, day)


def _reminder_occurrences(
    item: Item, reminder: Reminder, start: date, end: date, *, limit: int
) -> Iterator[_Occurrence]:
    """Every occurrence of one reminder inside `[start, end)`.

    Without an interval its date is a one-off; with one, the series is measured from the anchor and
    starts at the date.
    """

    first = _stored_date(item, "reminder_date", reminder.date)
    if first is None:
        return
    interval = reminder.interval

    if interval is None:
        if start <= first < end:
            yield _Occurrence(KIND_REMINDER, reminder, first)
        return

    anchor = _stored_date(item, "reminder_anchor", reminder.anchor)
    if anchor is None:
        return
    # Nothing before the stored occurrence: those are already marked done.
    step = _first_step_on_or_after(anchor, interval, max(start, first))
    for _ in range(limit):
        day = _occurrence(anchor, interval, step)
        if day >= end:
            return
        yield _Occurrence(KIND_REMINDER, reminder, day, recurring=True)
        step += 1


def _stored_date(item: Item, field: str, stored: str) -> date | None:
    """Parse one stored date, or None; skipping costs one row its events, raising would cost the
    calendar.
    """

    try:
        return date.fromisoformat(stored)
    except ValueError:
        key = (str(item.id), field, stored)
        if key not in _REPORTED_UNREADABLE:
            _REPORTED_UNREADABLE.add(key)
            LOGGER.warning(
                "Leaving an item off the calendar: its %s is not a date this build can read",
                field,
                extra={
                    "op": "calendar_projection",
                    "item_id": str(item.id),
                    "item_name": item.name,
                    "field": field,
                    "value": stored,
                },
            )
        return None


def _first_step_on_or_after(anchor: date, interval: ReminderInterval, target: date) -> int:
    """Steps from the anchor to the first occurrence not before `target`. Month steps can land
    one short, so one correction follows.
    """

    if anchor >= target:
        return 0

    if interval.unit == "months":
        elapsed = (target.year - anchor.year) * 12 + (target.month - anchor.month)
        steps = max(0, elapsed // interval.count)
    else:
        span = (target - anchor).days
        per_step = interval.count * (7 if interval.unit == "weeks" else 1)
        steps = -(-span // per_step)  # ceiling division

    return steps if _occurrence(anchor, interval, steps) >= target else steps + 1


def _first_step_after(anchor: date, interval: ReminderInterval, target: date) -> int:
    step = _first_step_on_or_after(anchor, interval, target)
    return step + 1 if _occurrence(anchor, interval, step) == target else step


def _occurrence(anchor: date, interval: ReminderInterval, step: int) -> date:
    """The occurrence `step` intervals after the anchor, measured from the anchor so a 31st
    returns after February.
    """

    if step <= 0:
        return anchor
    if interval.unit == "days":
        return anchor + timedelta(days=interval.count * step)
    if interval.unit == "weeks":
        return anchor + timedelta(weeks=interval.count * step)
    return _add_months(anchor, interval.count * step)


def _add_months(day: date, months: int) -> date:
    """`day` moved `months` on, clamped onto the target month's last day."""

    index = (day.year * 12 + day.month - 1) + months
    year, month = divmod(index, 12)
    month += 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


def _event(item: Item, occurrence: _Occurrence, *, wording: _Wording) -> ProjectedEvent:
    kind, entry, day, recurring = occurrence
    uid = f"{item.id}:{kind}"
    # An entry from before the lists has the item's id, and its event the uid it always had.
    if entry.id != item.id:
        uid = f"{uid}:{entry.id}"
    if recurring:
        # Its own date in the uid names each occurrence the same way on every read.
        uid = f"{uid}:{day.isoformat()}"
    return ProjectedEvent(
        uid=uid,
        summary=_summary(wording, item, occurrence),
        # The path tells same-named items apart. An area-placed item shows the area's name, or its
        # id once the area is gone.
        description=item.location_path.display_path
        or (wording.area_names.get(item.area_id, item.area_id) if item.area_id else ""),
        start=day,
        end=day + _ONE_DAY,
        item_id=str(item.id),
        kind=kind,
    )


def _order(event: ProjectedEvent) -> tuple[date, str, str]:
    # `uid` last so the order is total: two items can share a name and a date.
    return (event.start, event.summary, event.uid)
