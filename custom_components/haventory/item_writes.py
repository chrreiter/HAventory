"""The item create and update inputs, and the rules that apply them.

A create and an update walk the one table ``_ITEM_FIELD_RULES`` in its order, so
a field is checked the same way on both, and a rule that depends on another field
(a due date on ``checked_out``, a reminder interval on its date) judges what the
write leaves behind. A rule leaves the draft alone when the payload does not name
its keys, which is how an update keeps a field. Only ``apply_item_update`` moves
``version`` and ``updated_at``.

``Item`` is frozen, so the rules edit an ``_ItemDraft`` of the client-writable
fields, and the new item is built from it once every rule has passed.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass, replace
from typing import Any, Final, NotRequired, TypedDict

from .exceptions import ValidationError
from .location_paths import build_location_path_from_map
from .models import (
    EMPTY_LOCATION_PATH,
    ITEM_STATUSES,
    Item,
    ItemStatus,
    Location,
    LocationPath,
    ReminderInterval,
    new_uuid4,
    validate_item_status,
    validate_reminder_rules,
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
    """The fields of ``Item`` a client writes, editable while the rules run.

    Every other field (``id``, the timestamps, ``version``, ``attachments``, and
    ``related_ids`` and ``containment``, which reach other items) is decided
    outside the rule table, and ``tests/test_frozen_records.py`` holds this
    list equal to ``Item``'s.
    """

    name: str
    description: str | None
    quantity: int
    status: ItemStatus
    checked_out: bool
    due_date: str | None
    checkout_note: str | None
    inspection_date: str | None
    inspection_note: str | None
    reminder_date: str | None
    reminder_anchor: str | None
    reminder_interval: ReminderInterval | None
    reminder_note: str | None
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
            checked_out=item.checked_out,
            due_date=item.due_date,
            checkout_note=item.checkout_note,
            inspection_date=item.inspection_date,
            inspection_note=item.inspection_note,
            reminder_date=item.reminder_date,
            reminder_anchor=item.reminder_anchor,
            reminder_interval=item.reminder_interval,
            reminder_note=item.reminder_note,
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
            checked_out=self.checked_out,
            due_date=self.due_date,
            checkout_note=self.checkout_note,
            inspection_date=self.inspection_date,
            inspection_note=self.inspection_note,
            reminder_date=self.reminder_date,
            reminder_anchor=self.reminder_anchor,
            reminder_interval=self.reminder_interval,
            reminder_note=self.reminder_note,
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
    """One item write in progress: ``draft`` starts as the field defaults on a
    create and as the stored item's fields on an update, and the rules fill it in."""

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


def _write_checkout(write: _ItemWrite) -> None:
    """The checkout flag and its due date, judged on what the write leaves behind."""

    draft = write.draft
    if "checked_out" in write.payload:
        draft.checked_out = bool(write.payload["checked_out"])
    if "due_date" in write.payload:
        draft.due_date = write.payload["due_date"]
    draft.due_date = validate_due_date_rules(checked_out=draft.checked_out, due_date=draft.due_date)


def _write_inspection_date(write: _ItemWrite) -> None:
    if "inspection_date" in write.payload:
        write.draft.inspection_date = validate_optional_date(
            write.payload["inspection_date"], field_name="inspection_date"
        )


def _write_reminder(write: _ItemWrite) -> None:
    """Apply either half of the reminder, validated against the item's other half.

    Writing a *different* date re-anchors the series on it. Re-sending the
    stored date must not: clients legally resend unchanged fields, and that
    would walk a bumped month-end series off its day.
    `Repository.bump_reminder` moves the date and keeps the anchor.
    """

    payload = write.payload
    draft = write.draft
    if "reminder_date" not in payload and "reminder_interval" not in payload:
        return
    previous_reminder_date = draft.reminder_date
    date_value = payload["reminder_date"] if "reminder_date" in payload else draft.reminder_date
    interval_value = (
        payload["reminder_interval"] if "reminder_interval" in payload else draft.reminder_interval
    )
    draft.reminder_date, draft.reminder_interval = validate_reminder_rules(
        reminder_date=date_value, reminder_interval=interval_value
    )
    if "reminder_date" in payload and draft.reminder_date != previous_reminder_date:
        draft.reminder_anchor = draft.reminder_date
    elif draft.reminder_date is None:
        draft.reminder_anchor = None


#: Each note, a factory for the refusal of one left on an unused function, and
#: whether the drafted item uses that function.
_NOTE_RULES: Final[
    tuple[tuple[str, Callable[[], ValidationError], Callable[[_ItemDraft], bool]], ...]
] = (
    (
        "checkout_note",
        lambda: ValidationError(
            "checkout_note needs the item to be checked out", key="checkout_note_not_checked_out"
        ),
        lambda draft: draft.checked_out,
    ),
    (
        "inspection_note",
        lambda: ValidationError(
            "inspection_note needs an inspection_date", key="inspection_note_without_date"
        ),
        lambda draft: draft.inspection_date is not None,
    ),
    (
        "reminder_note",
        lambda: ValidationError(
            "reminder_note needs a reminder_date", key="reminder_note_without_date"
        ),
        lambda draft: draft.reminder_date is not None,
    ),
)


def _write_notes(write: _ItemWrite) -> None:
    """The three notes, judged on the function each one belongs to.

    Runs after the rules that decide the functions, and reads the draft: a write
    can end a function without naming any of its keys (``_write_reminder`` returns
    early then). A note the write does not name goes with its function; one it
    names while the function is unused is refused.
    """

    draft = write.draft
    for name, refusal, in_use in _NOTE_RULES:
        used = in_use(draft)
        if name in write.payload:
            setattr(draft, name, validate_note(write.payload[name], field_name=name))
        elif not used:
            setattr(draft, name, None)
        if getattr(draft, name) is not None and not used:
            raise refusal()


def _write_location(write: _ItemWrite) -> None:
    """Place the item in a location, in an area, inside another item, or nowhere.

    ``location_id``, ``area_id`` and ``container_id`` are one placement: naming
    one as a value clears the other two, naming two as values is refused, and
    naming one as null leaves the others alone. The area is not checked against
    Home Assistant here, which this table cannot reach; ``ops`` does that for the
    writes that change it. Whether a container would hold itself is the
    repository's to check, since it needs every item's contents. The path is
    rebuilt from the tree on every write; the repository derives a contained
    item's path from its containers afterwards.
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
            # The payload's fault, so not `location_not_found`, which a
            # command addressing the location answers as `not_found`.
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
    """Patch the map by key: a create names it whole, an update by set and unset.

    The key cap bounds the resulting map, and only when the write grew it.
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


#: Every item field a client writes, and its rule. A create and an update walk
#: this one table in this order; a rule leaves the draft alone when the write
#: names none of its keys.
_ITEM_FIELD_RULES: Final[tuple[Callable[[_ItemWrite], None], ...]] = (
    _write_name,
    _write_description,
    _write_quantity,
    _write_status,
    _write_checkout,
    _write_inspection_date,
    _write_reminder,
    _write_notes,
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
    write = _ItemWrite(draft, payload, True, locations_by_id, known_statuses, items_by_id)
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
    write = _ItemWrite(draft, update, False, locations_by_id, known_statuses, items_by_id)
    for rule in _ITEM_FIELD_RULES:
        rule(write)
    return draft.build(
        item, updated_at=monotonic_timestamp_after(item.updated_at), version=item.version + 1
    )


def bumped(item: Item, **changes: Any) -> Item:
    """``item`` with ``changes``, as a versioned edit: the version moves on and
    ``updated_at`` moves strictly forward, as :func:`apply_item_update` does.

    For the edits the repository makes beside a payload (a link's far end, a
    released box's contents, a reassigned status, the attachment list).
    """

    return replace(
        item,
        **changes,
        updated_at=monotonic_timestamp_after(item.updated_at),
        version=item.version + 1,
    )
