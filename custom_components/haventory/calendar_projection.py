"""Projection of stored item dates onto calendar occurrences. Pure: no Home Assistant import,
nothing stored.
"""

from __future__ import annotations

import re
from calendar import monthrange
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from operator import attrgetter
from types import MappingProxyType

from .logs import context_logger
from .models import Item, ReminderInterval

LOGGER = context_logger(__name__)

# ``(item_id, field, value)`` already warned about: the projection runs on every
# calendar read, and one line per distinct bad value is enough.
_REPORTED_UNREADABLE: set[tuple[str, str, str]] = set()

# The dated fields on `Item`. `due_date` only exists while an item is checked out.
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

    return sorted(
        _iter_events(items, start, end, wording=_Wording(summaries, area_names)), key=_order
    )


def next_event(
    items: Iterable[Item],
    on_or_after: date,
    *,
    summaries: Mapping[str, str] = SUMMARY_PATTERNS,
    area_names: Mapping[str, str] = _NO_AREA_NAMES,
) -> ProjectedEvent | None:
    """The earliest occurrence on or after `on_or_after` (today counts), or none."""

    return min(
        _iter_events(
            items, on_or_after, date.max, limit=1, wording=_Wording(summaries, area_names)
        ),
        key=_order,
        default=None,
    )


def next_occurrence_after(anchor: date, interval: ReminderInterval, after: date) -> date:
    """Where a recurring reminder lands once it has been done."""

    return _occurrence(anchor, interval, _first_step_after(anchor, interval, after))


def _iter_events(
    items: Iterable[Item],
    start: date,
    end: date,
    *,
    limit: int = MAX_REMINDER_OCCURRENCES,
    wording: _Wording,
) -> Iterator[ProjectedEvent]:
    for item in items:
        yield from _item_events(item, start, end, limit=limit, wording=wording)


_NOTE_OF_KIND: Mapping[str, Callable[[Item], str | None]] = MappingProxyType(
    {
        KIND_DUE: attrgetter("checkout_note"),
        KIND_INSPECTION: attrgetter("inspection_note"),
        KIND_REMINDER: attrgetter("reminder_note"),
    }
)


def _summary(wording: _Wording, kind: str, item: Item) -> str:
    """One event's title, substituted in one pass so braces in a name or note stay as written."""

    note = _NOTE_OF_KIND[kind](item)
    pattern_kind = f"{kind}_note" if note else kind
    pattern = wording.summaries.get(pattern_kind) or SUMMARY_PATTERNS[pattern_kind]
    values = {"{name}": item.name, "{note}": note or ""}
    return _PLACEHOLDER.sub(lambda match: values[match.group()], pattern)


def _item_events(
    item: Item, start: date, end: date, *, limit: int, wording: _Wording
) -> Iterator[ProjectedEvent]:
    for kind, stored in (
        (KIND_DUE, item.due_date),
        (KIND_INSPECTION, item.inspection_date),
    ):
        if stored is None:
            continue
        day = _stored_date(item, f"{kind}_date", stored)
        if day is None or not (start <= day < end):
            continue
        yield _event(item, kind, day, uid=f"{item.id}:{kind}", wording=wording)

    yield from _reminder_events(item, start, end, limit=limit, wording=wording)


def _reminder_events(
    item: Item, start: date, end: date, *, limit: int, wording: _Wording
) -> Iterator[ProjectedEvent]:
    """Every occurrence of the item's reminder inside `[start, end)`.

    Without an interval `reminder_date` is a one-off; with one, the series is measured from
    `reminder_anchor` and starts at `reminder_date`.
    """

    if item.reminder_date is None:
        return
    occurrence = _stored_date(item, "reminder_date", item.reminder_date)
    if occurrence is None:
        return
    interval = item.reminder_interval

    if interval is None:
        if start <= occurrence < end:
            yield _event(
                item, KIND_REMINDER, occurrence, uid=f"{item.id}:{KIND_REMINDER}", wording=wording
            )
        return

    anchor = _stored_date(item, "reminder_anchor", item.reminder_anchor or item.reminder_date)
    if anchor is None:
        return
    # Nothing before the stored occurrence: those are already marked done.
    step = _first_step_on_or_after(anchor, interval, max(start, occurrence))
    for _ in range(limit):
        day = _occurrence(anchor, interval, step)
        if day >= end:
            return
        # Each occurrence carries its own date in the uid, so every one is
        # named the same way on every read.
        yield _event(
            item,
            KIND_REMINDER,
            day,
            uid=f"{item.id}:{KIND_REMINDER}:{day.isoformat()}",
            wording=wording,
        )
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


def _event(item: Item, kind: str, day: date, *, uid: str, wording: _Wording) -> ProjectedEvent:
    return ProjectedEvent(
        uid=uid,
        summary=_summary(wording, kind, item),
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
