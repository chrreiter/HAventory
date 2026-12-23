"""Item create and update inputs, and the rules that apply them.

Both walk ``_ITEM_FIELD_RULES`` in order, so cross-field rules judge what the write leaves behind; a
rule skips when its keys are absent. ``Item`` is frozen, so rules edit an ``_ItemDraft``. Only
``apply_item_update`` moves ``version`` and ``updated_at``.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Any, Final, NotRequired, TypedDict

from .calendar_projection import next_occurrence_after
from .exceptions import ValidationError
from .item_functions import (
    Checkout,
    Inspection,
    Reminder,
    parse_checkouts,
    parse_inspections,
    parse_reminders,
    quantity_out,
    validate_reminder_rules,
)
from .location_paths import build_location_path_from_map
from .models import (
    EMPTY_LOCATION_PATH,
    ITEM_STATUSES,
    Item,
    ItemStatus,
    Location,
    LocationPath,
    new_uuid4,
    validate_item_status,
)
from .timestamps import iso_utc_now, monotonic_timestamp_after
from .validation import (
    CATEGORY_MAX_LENGTH,
    CUSTOM_FIELDS_MAX_KEYS,
    DESCRIPTION_MAX_LENGTH,
    ScalarValue,
    parse_uuid4,
    require_reference,
    require_single_placement,
    require_string_list,
    validate_area_id,
    validate_custom_fields,
    validate_due_date_rules,
    validate_low_stock_threshold,
    validate_note,
    validate_optional_date,
    validate_optional_text,
    validate_quantity,
    validate_tags,
    validate_write_name,
)


class ItemCreate(TypedDict, total=False):
    """Creation input for Item. Only 'name' is required."""

    name: str
    description: str | None
    quantity: int
    status: ItemStatus
    # The whole lists. The flat fields below write the same thing for an item with one entry.
    checkouts: list[dict[str, Any]] | None
    inspections: list[dict[str, Any]] | None
    reminders: list[dict[str, Any]] | None
    checked_out: bool
    due_date: str | None
    checkout_note: str | None
    inspection_date: str | None
    inspection_note: str | None
    reminder_date: str | None
    reminder_interval: dict[str, Any] | None
    reminder_note: str | None
    location_id: str | None
    area_id: str | None
    container_id: str | None
    tags: list[str]
    category: str | None
    low_stock_threshold: int | None
    custom_fields: dict[str, ScalarValue]
    related_ids: list[str]


class ItemUpdate(TypedDict, total=False):
    """Update input for Item. All fields are optional; None clears nullable fields."""

    name: str
    description: str | None
    quantity: int
    status: ItemStatus
    # The whole lists. The flat fields below write the same thing for an item with one entry.
    checkouts: list[dict[str, Any]] | None
    inspections: list[dict[str, Any]] | None
    reminders: list[dict[str, Any]] | None
    checked_out: bool
    due_date: str | None
    checkout_note: str | None
    inspection_date: str | None
    inspection_note: str | None
    reminder_date: str | None
    reminder_interval: dict[str, Any] | None
    reminder_note: str | None
    location_id: str | None
    area_id: str | None
    container_id: str | None
    tags: list[str] | None
    category: str | None
    low_stock_threshold: int | None
    custom_fields_set: NotRequired[dict[str, ScalarValue]]
    custom_fields_unset: NotRequired[list[str]]
    related_add: NotRequired[list[str]]
    related_remove: NotRequired[list[str]]


@dataclass(slots=True)
class _ItemDraft:
    """The client-writable fields of ``Item``. ``tests/test_frozen_records.py`` holds this list
    equal to ``Item``'s.
    """

    name: str
    description: str | None
    quantity: int
    status: ItemStatus
    checkouts: tuple[Checkout, ...]
    inspections: tuple[Inspection, ...]
    reminders: tuple[Reminder, ...]
    location_id: uuid.UUID | None
    area_id: str | None
    container_id: uuid.UUID | None
    location_path: LocationPath
    tags: tuple[str, ...]
    category: str | None
    low_stock_threshold: int | None
    custom_fields: Mapping[str, ScalarValue]

    @classmethod
    def of(cls, item: Item) -> _ItemDraft:
        return cls(
            name=item.name,
            description=item.description,
            quantity=item.quantity,
            status=item.status,
            checkouts=item.checkouts,
            inspections=item.inspections,
            reminders=item.reminders,
            location_id=item.location_id,
            area_id=item.area_id,
            container_id=item.container_id,
            location_path=item.location_path,
            tags=item.tags,
            category=item.category,
            low_stock_threshold=item.low_stock_threshold,
            custom_fields=item.custom_fields,
        )

    def build(self, base: Item, *, updated_at: str, version: int) -> Item:
        """``base`` with the drafted fields, as a new item."""

        return replace(
            base,
            name=self.name,
            description=self.description,
            quantity=self.quantity,
            status=self.status,
            checkouts=self.checkouts,
            inspections=self.inspections,
            reminders=self.reminders,
            location_id=self.location_id,
            area_id=self.area_id,
            container_id=self.container_id,
            location_path=self.location_path,
            tags=self.tags,
            category=self.category,
            low_stock_threshold=self.low_stock_threshold,
            custom_fields=self.custom_fields,
            updated_at=updated_at,
            version=version,
        )


@dataclass(frozen=True, slots=True)
class _ItemWrite:
    """One item write in progress: ``draft`` starts as the fields of ``base``, the defaults on a
    create and the stored item on an update, and the rules fill it in."""

    base: Item
    draft: _ItemDraft
    payload: Mapping[str, Any]
    creating: bool
    locations_by_id: dict[str, Location] | None
    known_statuses: Collection[str]
    items_by_id: Mapping[str, Item] | None


def _write_name(write: _ItemWrite) -> None:
    """Required on a create; a null on an update leaves the stored name alone."""

    value = write.payload.get("name")
    if value is None and not write.creating:
        return
    write.draft.name = validate_write_name(value)


def _write_description(write: _ItemWrite) -> None:
    if "description" in write.payload:
        value = write.payload["description"]
        validate_optional_text(
            value,
            "description",
            max_length=DESCRIPTION_MAX_LENGTH,
            previous=write.draft.description,
        )
        write.draft.description = value


def _write_category(write: _ItemWrite) -> None:
    if "category" in write.payload:
        value = write.payload["category"]
        validate_optional_text(
            value, "category", max_length=CATEGORY_MAX_LENGTH, previous=write.draft.category
        )
        write.draft.category = value


def _write_quantity(write: _ItemWrite) -> None:
    if "quantity" in write.payload:
        write.draft.quantity = validate_quantity(write.payload["quantity"])


def _write_status(write: _ItemWrite) -> None:
    if "status" in write.payload:
        write.draft.status = validate_item_status(
            write.payload["status"], known_statuses=write.known_statuses
        )


#: Each list, and the flat fields that write the same thing.
_CHECKOUT_FIELDS: Final = ("checked_out", "due_date", "checkout_note")
_INSPECTION_FIELDS: Final = ("inspection_date", "inspection_note")
_REMINDER_FIELDS: Final = ("reminder_date", "reminder_interval", "reminder_note")


def _names_list(payload: Mapping[str, Any], field: str, flat_fields: tuple[str, ...]) -> bool:
    """Whether the write names the whole list, refusing one that also names a flat field of it."""

    if field not in payload:
        return False
    if any(flat in payload for flat in flat_fields):
        raise ValidationError(f"name either {field} or {', '.join(flat_fields)}, not both")
    return True


def _flat_write(
    payload: Mapping[str, Any], base: Item, field: str, flat_fields: tuple[str, ...]
) -> bool:
    """Whether the flat fields a write names ask for a change.

    They describe one entry, so on an item with several a change is refused rather than guessed at.
    """

    stored = base.flat_functions()
    # An empty note is no note.
    named = {
        flat: None if flat.endswith("_note") and payload[flat] == "" else payload[flat]
        for flat in flat_fields
        if flat in payload
    }
    if all(value == stored[flat] for flat, value in named.items()):
        return False
    if len(getattr(base, field)) > 1:
        raise ValidationError(
            f"the item has several {field}; name the whole {field} list instead",
            key="function_has_several",
            placeholders={"field": field},
        )
    return True


def _write_checkouts(write: _ItemWrite) -> None:
    payload, draft = write.payload, write.draft
    if _names_list(payload, "checkouts", _CHECKOUT_FIELDS):
        draft.checkouts = parse_checkouts(payload["checkouts"], stored=draft.checkouts)
    elif _checks_everything_in(payload):
        draft.checkouts = ()
    elif _flat_write(payload, write.base, "checkouts", _CHECKOUT_FIELDS):
        draft.checkouts = _flat_checkout(write)
    _require_stock_for_checkouts(write)


def _checks_everything_in(payload: Mapping[str, Any]) -> bool:
    """``checked_out: false`` with nothing beside it that only an item that is out can have."""

    return (
        "checked_out" in payload
        and not payload["checked_out"]
        and payload.get("due_date") is None
        and payload.get("checkout_note") is None
    )


def _flat_checkout(write: _ItemWrite) -> tuple[Checkout, ...]:
    """The one check-out the flat fields describe. A new one takes the whole quantity."""

    payload, base = write.payload, write.base
    out = bool(payload.get("checked_out", base.checked_out))
    due_date = validate_due_date_rules(
        checked_out=out, due_date=payload.get("due_date", base.due_date)
    )
    note = validate_note(
        payload.get("checkout_note", base.checkout_note), field_name="checkout_note"
    )
    if not out:
        if note is not None:
            raise ValidationError(
                "checkout_note needs the item to be checked out",
                key="checkout_note_not_checked_out",
            )
        return ()
    if base.checkouts:
        return (replace(base.checkouts[0], due_date=due_date, note=note),)
    if write.draft.quantity < 1:
        raise nothing_to_check_out(out=0)
    # The item's own id, as an item loaded from before the lists has.
    return (Checkout(base.id, write.draft.quantity, due_date, note),)


def nothing_to_check_out(*, out: int) -> ValidationError:
    """The refusal when nothing is left: all of it is out, or there was none to begin with."""

    if out == 0:
        return ValidationError(
            "the item's quantity is 0, so there is nothing to check out; raise the quantity first",
            key="checkout_no_stock",
        )
    return ValidationError(
        f"all of the item is already checked out ({out} in total); check it in first, or use "
        "item_update to change the due date or note",
        key="checkout_none_left",
        placeholders={"out": out},
    )


def _require_stock_for_checkouts(write: _ItemWrite) -> None:
    """No more may be out than there is. An item already past that (an older store could hold a
    checked-out item with none in stock) stays editable while the gap does not grow.
    """

    draft, base = write.draft, write.base
    out, was_out = quantity_out(draft.checkouts), quantity_out(base.checkouts)
    if out <= draft.quantity or (out <= was_out and draft.quantity >= base.quantity):
        return
    if out > was_out:
        raise ValidationError(
            f"{out} would be checked out of {draft.quantity} in stock",
            key="checkouts_over_stock",
            placeholders={"out": out, "quantity": draft.quantity},
        )
    raise ValidationError(
        f"checked out now: {out}; the quantity cannot be {draft.quantity}, check in first",
        key="quantity_below_checked_out",
        placeholders={"out": out},
    )


def _write_inspections(write: _ItemWrite) -> None:
    payload, base = write.payload, write.base
    if _names_list(payload, "inspections", _INSPECTION_FIELDS):
        write.draft.inspections = parse_inspections(payload["inspections"], stored=base.inspections)
        return
    if not _flat_write(payload, base, "inspections", _INSPECTION_FIELDS):
        return
    day = validate_optional_date(
        payload.get("inspection_date", base.inspection_date), field_name="inspection_date"
    )
    note = _flat_note(
        payload,
        "inspection_note",
        base.inspection_note,
        date=day,
        without_date=ValidationError(
            "inspection_note needs an inspection_date", key="inspection_note_without_date"
        ),
    )
    entry_id = base.inspections[0].id if base.inspections else base.id
    write.draft.inspections = () if day is None else (Inspection(entry_id, day, note),)


def _keeping_its_series(written: Reminder, stored: Collection[Reminder]) -> Reminder:
    """``written``, on its old anchor if it moves back to an earlier date of its own series. That
    is how a client undoes "done", and a new anchor would pull a month-end series off the 31st.
    """

    before = next((r for r in stored if r.id == written.id), None)
    if (
        before is None
        or written.interval is None
        or written.interval != before.interval
        or not before.anchor <= written.date < before.date
    ):
        return written
    try:
        anchor, day = date.fromisoformat(before.anchor), date.fromisoformat(written.date)
    except ValueError:  # a stored anchor this build cannot read
        return written
    on_series = next_occurrence_after(anchor, written.interval, day - timedelta(days=1)) == day
    return replace(written, anchor=before.anchor) if on_series else written


def _write_reminders(write: _ItemWrite) -> None:
    """Only a date off the series re-anchors it; a resent stored date must not, or a month-end
    series drifts.
    """

    payload, base = write.payload, write.base
    if _names_list(payload, "reminders", _REMINDER_FIELDS):
        parsed = parse_reminders(payload["reminders"], stored=base.reminders)
        write.draft.reminders = tuple(_keeping_its_series(r, base.reminders) for r in parsed)
        return
    if not _flat_write(payload, base, "reminders", _REMINDER_FIELDS):
        return
    day, interval = validate_reminder_rules(
        reminder_date=payload.get("reminder_date", base.reminder_date),
        reminder_interval=payload.get("reminder_interval", base.reminder_interval),
    )
    note = _flat_note(
        payload,
        "reminder_note",
        base.reminder_note,
        date=day,
        without_date=ValidationError(
            "reminder_note needs a reminder_date", key="reminder_note_without_date"
        ),
    )
    if day is None:
        write.draft.reminders = ()
        return
    entry_id = base.reminders[0].id if base.reminders else base.id
    anchor = base.reminder_anchor if day == base.reminder_date else None
    written = Reminder(entry_id, day, anchor or day, interval, note)
    write.draft.reminders = (_keeping_its_series(written, base.reminders),)


def _flat_note(
    payload: Mapping[str, Any],
    name: str,
    stored: str | None,
    *,
    date: str | None,
    without_date: ValidationError,
) -> str | None:
    """A flat note, which goes with its date: an unnamed one is dropped with it, and one named
    without a date is refused as ``without_date``.
    """

    if name not in payload:
        return stored if date is not None else None
    note = validate_note(payload[name], field_name=name)
    if note is not None and date is None:
        raise without_date
    return note


def _write_location(write: _ItemWrite) -> None:
    """Place the item in a location, an area, a container, or nowhere.

    The three ids are one placement: a value clears the other two, two values are refused, a null
    leaves the rest alone. Area existence is checked in ``ops``; container cycles in the repository.
    """

    draft = write.draft
    payload = write.payload
    locations_by_id = write.locations_by_id
    new_area = validate_area_id(payload.get("area_id"))
    require_single_placement(payload.get("location_id"), new_area, payload.get("container_id"))

    if "location_id" in payload:
        raw = payload["location_id"]
        location_id: uuid.UUID | None = None
        if raw is not None:
            location_id = parse_uuid4(raw, field_name="location_id")
            # A payload field, not the addressed entity, so not `not_found`.
            require_reference(
                location_id,
                locations_by_id or {},
                field_name="location_id",
                entity="location",
                key="item_location_not_found",
            )
            draft.area_id = None
            draft.container_id = None
        draft.location_id = location_id
    if "area_id" in payload:
        draft.area_id = new_area
        if new_area is not None:
            draft.location_id = None
            draft.container_id = None
    if "container_id" in payload:
        raw = payload["container_id"]
        container_id: uuid.UUID | None = None
        if raw is not None:
            container_id = parse_uuid4(raw, field_name="container_id")
            require_reference(
                container_id,
                write.items_by_id or {},
                field_name="container_id",
                entity="item",
                key="container_not_found",
            )
            draft.location_id = None
            draft.area_id = None
        draft.container_id = container_id

    # A contained item keeps the path the repository derived from its containers.
    if draft.container_id is None:
        if draft.location_id is None:
            draft.location_path = EMPTY_LOCATION_PATH
        elif locations_by_id:
            draft.location_path = build_location_path_from_map(
                draft.location_id, locations_by_id=locations_by_id
            )


def _write_tags(write: _ItemWrite) -> None:
    if "tags" in write.payload:
        write.draft.tags = tuple(validate_tags(write.payload["tags"], previous=write.draft.tags))


def _write_low_stock_threshold(write: _ItemWrite) -> None:
    if "low_stock_threshold" in write.payload:
        write.draft.low_stock_threshold = validate_low_stock_threshold(
            write.payload["low_stock_threshold"]
        )


def _write_custom_fields(write: _ItemWrite) -> None:
    """Patch the map: a create names it whole, an update by set and unset. The key cap applies
    only when the map grew.
    """

    draft = write.draft
    set_key = "custom_fields" if write.creating else "custom_fields_set"
    to_set = write.payload.get(set_key)
    to_unset = set(
        require_string_list(
            write.payload.get("custom_fields_unset"), field_name="custom_fields_unset"
        )
    )
    before = len(draft.custom_fields)
    if to_set is not None:
        validate_custom_fields(to_set, previous=draft.custom_fields, field_name=set_key)
        draft.custom_fields = {**draft.custom_fields, **to_set}
    if to_unset:
        draft.custom_fields = {k: v for k, v in draft.custom_fields.items() if k not in to_unset}
    after = len(draft.custom_fields)
    if after > CUSTOM_FIELDS_MAX_KEYS and after > before:
        raise ValidationError(
            f"custom_fields must have at most {CUSTOM_FIELDS_MAX_KEYS} keys",
            key="custom_fields_too_many",
            placeholders={"max": CUSTOM_FIELDS_MAX_KEYS},
        )


#: Every client-writable item field and its rule, walked in this order by create and update.
_ITEM_FIELD_RULES: Final[tuple[Callable[[_ItemWrite], None], ...]] = (
    _write_name,
    _write_description,
    _write_quantity,
    _write_status,
    _write_checkouts,
    _write_inspections,
    _write_reminders,
    _write_location,
    _write_tags,
    _write_category,
    _write_low_stock_threshold,
    _write_custom_fields,
)


def create_item_from_create(
    payload: ItemCreate,
    *,
    locations_by_id: dict[str, Location] | None = None,
    known_statuses: Collection[str] = ITEM_STATUSES,
    items_by_id: Mapping[str, Item] | None = None,
) -> Item:
    """Create a validated Item; ``locations_by_id`` resolves ``location_id``,
    ``items_by_id`` ``container_id``."""

    created_ts = iso_utc_now()
    defaults = Item(id=new_uuid4(), name="", created_at=created_ts, updated_at=created_ts)
    draft = _ItemDraft.of(defaults)
    write = _ItemWrite(defaults, draft, payload, True, locations_by_id, known_statuses, items_by_id)
    for rule in _ITEM_FIELD_RULES:
        rule(write)
    return draft.build(defaults, updated_at=created_ts, version=defaults.version)


def apply_item_update(
    item: Item,
    update: ItemUpdate,
    *,
    locations_by_id: dict[str, Location] | None = None,
    known_statuses: Collection[str] = ITEM_STATUSES,
    items_by_id: Mapping[str, Item] | None = None,
) -> Item:
    """Apply an update payload to an Item and return a new updated instance."""

    draft = _ItemDraft.of(item)
    write = _ItemWrite(item, draft, update, False, locations_by_id, known_statuses, items_by_id)
    for rule in _ITEM_FIELD_RULES:
        rule(write)
    return draft.build(
        item, updated_at=monotonic_timestamp_after(item.updated_at), version=item.version + 1
    )


def bumped(item: Item, **changes: Any) -> Item:
    """``item`` with ``changes``, bumping ``version`` and ``updated_at`` as an update does."""
    return replace(
        item,
        **changes,
        updated_at=monotonic_timestamp_after(item.updated_at),
        version=item.version + 1,
    )
