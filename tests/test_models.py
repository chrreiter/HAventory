"""Tests for HAventory models and helpers.

Scenarios cover creation defaults, invalid payloads, tag normalization, field
clearing via updates, denormalized location path generation, attachment
metadata, and status definitions.
"""

from __future__ import annotations

import re
import uuid

import pytest
from custom_components.haventory.const import (
    DEFAULT_STATUS_COLOR,
    DEFAULT_STATUS_ICON,
    STATUS_COLORS,
)
from custom_components.haventory.exceptions import ValidationError
from custom_components.haventory.item_writes import (
    ItemCreate,
    ItemUpdate,
    apply_item_update,
    create_item_from_create,
)
from custom_components.haventory.location_paths import (
    build_location_path,
    build_location_path_from_map,
    walk_location_chain,
)
from custom_components.haventory.models import (
    EMPTY_LOCATION_PATH,
    Item,
    Location,
    LocationPath,
    ReminderInterval,
    load_attachments,
    load_reminder_interval,
    seed_status_definitions,
    serialize_attachment_meta,
    serialize_reminder_interval,
    serialize_status_definition,
    validate_attachment_meta,
    validate_status_definition,
)
from custom_components.haventory.timestamps import (
    is_canonical_utc_timestamp,
    iso_utc_now,
    monotonic_timestamp_after,
)
from custom_components.haventory.validation import (
    ATTACHMENT_TITLE_MAX_LENGTH,
    validate_optional_date,
    validate_tags,
)

UUID4_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I
)


def _make_location(id: str, name: str, parent_id: str | None) -> Location:
    return Location(
        id=uuid.UUID(id),
        parent_id=(uuid.UUID(parent_id) if parent_id is not None else None),
        name=name,
        path=EMPTY_LOCATION_PATH,
    )


def test_create_with_defaults_and_optionals() -> None:
    payload: ItemCreate = {"name": "Hammer", "tags": ["Tools", "  tools  ", "DIY"]}
    item = create_item_from_create(payload)

    assert isinstance(item, Item)
    assert item.name == "Hammer"
    assert item.quantity == 1
    assert item.checked_out is False
    assert item.due_date is None
    assert item.location_id is None
    assert item.tags == ("tools", "diy")
    assert item.version == 1
    assert UUID4_RE.match(str(item.id))
    assert item.created_at.endswith("Z") and item.updated_at.endswith("Z")
    assert item.location_path == EMPTY_LOCATION_PATH


def test_invalid_due_date_requires_checked_out() -> None:
    with pytest.raises(ValidationError):
        create_item_from_create({"name": "Cordless Drill", "due_date": "2024-12-31"})


def test_tag_normalization_and_update_clears_fields() -> None:
    item = create_item_from_create({"name": "Battery", "tags": ["Li-Ion", " li-ion ", "Spare"]})
    assert item.tags == ("li-ion", "spare")

    updated = apply_item_update(item, ItemUpdate(tags=[]))
    assert updated.tags == ()

    updated2 = apply_item_update(updated, ItemUpdate(description=None, category=None))
    assert updated2.description is None and updated2.category is None


@pytest.mark.parametrize(
    "value",
    [
        "chisel",
        {"kitchen": True},
        7,
        ["tools", 7],
        ["tools", None],
    ],
)
def test_a_tags_value_that_is_not_a_list_of_strings_is_refused(value: object) -> None:
    """The type is checked before the list is iterated.

    A string iterates as its characters, so `tags: "chisel"` would store six
    one-letter tags — a write the caller never asked for, from a type slip that
    nothing else on the path can catch. An entry that is not a string is the
    same slip one level down.
    """

    with pytest.raises(ValidationError, match="tags must be a list of strings"):
        validate_tags(value)


def test_a_tag_list_is_normalized_and_a_null_clears() -> None:
    """`None` is how a caller empties the list, and a list is normalized as before."""

    assert validate_tags(None) == []
    assert validate_tags([]) == []
    assert validate_tags(["Tools", "  tools  ", "DIY"]) == ["tools", "diy"]


def test_denormalized_location_path_generation() -> None:
    root_id = str(uuid.uuid4())
    mid_id = str(uuid.uuid4())
    leaf_id = str(uuid.uuid4())
    root = _make_location(root_id, "Garage", None)
    mid = _make_location(mid_id, "Shelf A", root_id)
    leaf = _make_location(leaf_id, "Bin 3", mid_id)
    path = build_location_path([root, mid, leaf])

    assert isinstance(path, LocationPath)
    assert [str(x) for x in path.id_path] == [root_id, mid_id, leaf_id]
    assert list(path.name_path) == ["Garage", "Shelf A", "Bin 3"]
    assert path.display_path == "Garage / Shelf A / Bin 3"
    assert path.sort_key == "garage / shelf a / bin 3"

    by_id: dict[str, Location] = {root_id: root, mid_id: mid, leaf_id: leaf}
    item = create_item_from_create(
        {"name": "Tape", "location_id": leaf_id, "checked_out": True, "due_date": "2024-01-02"},
        locations_by_id=by_id,
    )
    assert str(item.location_id) == leaf_id
    assert item.location_path.display_path == "Garage / Shelf A / Bin 3"

    path2 = build_location_path_from_map(uuid.UUID(leaf_id), locations_by_id=by_id)
    assert path2.display_path == path.display_path


def test_the_chain_walk_ends_on_a_loop_instead_of_following_it() -> None:
    """A store edited into a cycle must not cost the walk more than the cycle.

    Every walk up the parent chain shares this one, including the ones the
    item-index path takes on each mutation, so a loop has to end the walk
    rather than spin in it.
    """

    first_id = str(uuid.uuid4())
    second_id = str(uuid.uuid4())
    by_id = {
        first_id: _make_location(first_id, "First", second_id),
        second_id: _make_location(second_id, "Second", first_id),
    }

    walked = list(walk_location_chain(first_id, locations_by_id=by_id))

    assert [loc.name for loc in walked] == ["First", "Second"]


@pytest.mark.parametrize(
    ("parent_id", "message"),
    [
        (None, "existing location chain"),
        ("cycle", "too deep or cyclic"),
    ],
)
def test_a_chain_that_reaches_no_root_is_refused(parent_id: str | None, message: str) -> None:
    """A path is stored on every item under the node, so a partial one is refused.

    The two ways a chain fails to reach a root are named apart: a parent no
    location carries, and a parent the walk has already passed.
    """

    leaf_id = str(uuid.uuid4())
    missing_id = str(uuid.uuid4())
    leaf = _make_location(leaf_id, "Bin 3", missing_id if parent_id is None else leaf_id)

    with pytest.raises(ValidationError, match=message):
        build_location_path_from_map(leaf_id, locations_by_id={leaf_id: leaf})


def test_invalid_location_reference() -> None:
    fake_id = str(uuid.uuid4())
    with pytest.raises(ValidationError):
        create_item_from_create(
            {"name": "Glue", "location_id": fake_id, "checked_out": True, "due_date": "2024-01-02"},
            locations_by_id={},
        )


def test_update_version_and_updated_at_changes() -> None:
    item = create_item_from_create({"name": "Saw"})
    updated = apply_item_update(item, ItemUpdate(quantity=3))
    assert updated.version == item.version + 1
    assert updated.updated_at != item.updated_at


def test_monotonic_timestamp_after_strictly_increases() -> None:
    prev = iso_utc_now()
    nxt = monotonic_timestamp_after(prev)
    assert nxt.endswith("Z")
    assert nxt > prev


def test_monotonic_timestamp_after_steps_past_a_timestamp_in_the_future() -> None:
    """A stamp the clock has not reached is stepped past by one second.

    The path a store written on a machine whose clock ran ahead reaches, and the
    one an item edited twice in the same second reaches.
    """

    ahead = "2999-01-01T00:00:00Z"

    nxt = monotonic_timestamp_after(ahead)

    assert nxt == "2999-01-01T00:00:01Z"
    assert is_canonical_utc_timestamp(nxt)


def test_monotonic_timestamp_after_reads_the_clock_itself() -> None:
    """One argument, so there is no clock the function can be told and ignore.

    A caller-supplied "now" was read on the fast path only and dropped on the
    other — exactly the input a caller passing it would be trying to control.
    Whoever needs one brings it back with the behaviour on both paths.
    """

    with pytest.raises(TypeError):
        monotonic_timestamp_after("2026-07-23T10:00:00Z", now_ts="2026-07-23T11:00:00Z")  # type: ignore[call-arg]


def test_create_trims_name_and_accepts_trailing_spaces() -> None:
    item = create_item_from_create({"name": "  Widget  "})
    assert item.name == "Widget"


def test_update_trims_name_and_accepts_trailing_spaces() -> None:
    item = create_item_from_create({"name": "Start"})
    updated = apply_item_update(item, ItemUpdate(name="  Wrench  "))
    assert updated.name == "Wrench"


def test_rejects_name_empty_after_trim_on_create_and_update() -> None:
    with pytest.raises(ValidationError):
        create_item_from_create({"name": "   "})

    item = create_item_from_create({"name": "Valid"})
    with pytest.raises(ValidationError):
        apply_item_update(item, ItemUpdate(name="    "))


def test_inspection_date_accepted_without_checked_out() -> None:
    # inspection_date can be set without checked_out=True (unlike due_date)
    item = create_item_from_create({"name": "Battery", "inspection_date": "2024-12-31"})
    assert item.inspection_date == "2024-12-31"
    assert item.checked_out is False

    updated = apply_item_update(item, ItemUpdate(inspection_date="2025-01-15"))
    assert updated.inspection_date == "2025-01-15"
    assert updated.checked_out is False


def test_invalid_inspection_date_format_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        create_item_from_create({"name": "Equipment", "inspection_date": "12/31/2024"})

    with pytest.raises(ValidationError):
        create_item_from_create({"name": "Equipment", "inspection_date": "2024-13-01"})

    item = create_item_from_create({"name": "Equipment"})
    with pytest.raises(ValidationError):
        apply_item_update(item, ItemUpdate(inspection_date="invalid-date"))


FORMAT_REFUSAL = "{field} must be in 'YYYY-MM-DD' format"
CALENDAR_REFUSAL = "{field} must be a valid calendar date (YYYY-MM-DD)"

DATE_FIELDS = ["due_date", "inspection_date", "reminder_date"]


def _item_payload_with_date(field: str, value: str) -> dict:
    """An otherwise valid create payload carrying one date field."""

    payload: dict = {"name": "Boiler", field: value}
    if field == "due_date":
        # A due date only exists on a checked-out item; without this the create
        # is refused by that rule instead of by the date's format.
        payload["checked_out"] = True
    return payload


@pytest.mark.parametrize("field", DATE_FIELDS)
@pytest.mark.parametrize(
    ("value", "message"),
    [("2026-1-1", FORMAT_REFUSAL), ("2026-02-30", CALENDAR_REFUSAL)],
)
def test_a_refused_date_names_the_field_that_carried_it(
    field: str, value: str, message: str
) -> None:
    """The message is all a script or import author gets to work from.

    It also pins the two texts themselves: all three fields share them, so a
    reworded refusal changes what every automation surface reports.
    """

    with pytest.raises(ValidationError) as refusal:
        create_item_from_create(_item_payload_with_date(field, value))

    assert str(refusal.value) == message.format(field=field)


@pytest.mark.parametrize("field", DATE_FIELDS)
def test_a_real_calendar_date_is_kept_on_every_date_field(field: str) -> None:
    item = create_item_from_create(_item_payload_with_date(field, "2026-02-28"))

    assert getattr(item, field) == "2026-02-28"


def test_an_update_names_the_date_field_it_refused() -> None:
    item = create_item_from_create({"name": "Boiler"})

    with pytest.raises(ValidationError) as refusal:
        apply_item_update(item, ItemUpdate(inspection_date="2026-13-01"))

    assert str(refusal.value) == CALENDAR_REFUSAL.format(field="inspection_date")


def test_an_absent_optional_date_is_not_a_refusal() -> None:
    assert validate_optional_date(None, field_name="inspection_date") is None
    assert validate_optional_date("2026-02-28", field_name="inspection_date") == "2026-02-28"


def _attachment_doc(**overrides) -> dict:
    doc = {
        "id": str(uuid.uuid4()),
        "kind": "picture",
        "filename": "photo.png",
        "mime": "image/png",
        "size": 1234,
        "uploaded_at": iso_utc_now(),
    }
    doc.update(overrides)
    return doc


def test_a_fresh_item_carries_no_attachments() -> None:
    item = create_item_from_create(ItemCreate(name="Drill"))

    assert item.attachments == ()


def test_attachments_are_not_settable_through_create_or_update() -> None:
    """The two attachment commands are the only writers of the field."""

    item = create_item_from_create({"name": "Drill", "attachments": [_attachment_doc()]})
    assert item.attachments == ()

    updated = apply_item_update(item, {"attachments": [_attachment_doc()]})
    assert updated.attachments == ()


def test_valid_attachment_metadata_round_trips() -> None:
    doc = _attachment_doc()

    meta = validate_attachment_meta(doc)

    assert serialize_attachment_meta(meta) == {**doc, "title": "", "order": 0}


@pytest.mark.parametrize(
    ("overrides", "match"),
    [
        ({"id": "not-a-uuid"}, "attachment.id"),
        ({"id": "00000000-0000-0000-0000-000000000000"}, "attachment.id"),
        ({"kind": "video"}, "kind must be one of"),
        ({"filename": ""}, "filename"),
        ({"mime": None}, "mime"),
        ({"size": -1}, "size"),
        ({"size": True}, "size"),
        ({"uploaded_at": "2026-08-05"}, "uploaded_at"),
    ],
)
def test_malformed_attachment_metadata_is_rejected(overrides: dict, match: str) -> None:
    with pytest.raises(ValidationError, match=re.escape(match)):
        validate_attachment_meta(_attachment_doc(**overrides))


def test_attachments_absent_or_non_list_read_as_none() -> None:
    """A store written before the field existed must not fail the whole item."""

    assert load_attachments(None) == ()
    assert load_attachments("garbage") == ()


def test_a_malformed_entry_is_not_silently_dropped() -> None:
    """Dropping one would lose the only reference to a file the sweep then deletes."""

    with pytest.raises(ValidationError):
        load_attachments([_attachment_doc(), {"id": "nope"}])


def test_attachment_metadata_carries_a_title_and_an_order() -> None:
    doc = _attachment_doc(title="Dishwasher manual (EN)", order=2)

    assert serialize_attachment_meta(validate_attachment_meta(doc)) == doc


def test_title_and_order_default_when_a_document_predates_them() -> None:
    """An empty title reads as "use the filename" rather than duplicating it."""

    meta = validate_attachment_meta(_attachment_doc())

    assert meta.title == ""
    assert meta.order == 0


@pytest.mark.parametrize(
    ("overrides", "match"),
    [
        ({"order": -1}, "order"),
        ({"order": "first"}, "order"),
        ({"order": True}, "order"),
        ({"title": 7}, "title"),
        ({"title": "x" * (ATTACHMENT_TITLE_MAX_LENGTH + 1)}, "title"),
    ],
)
def test_a_malformed_title_or_order_is_rejected(overrides: dict, match: str) -> None:
    with pytest.raises(ValidationError, match=re.escape(match)):
        validate_attachment_meta(_attachment_doc(**overrides))


def test_the_seed_is_the_three_built_ins_in_display_order() -> None:
    seeded = seed_status_definitions()

    assert [d.slug for d in sorted(seeded.values(), key=lambda d: d.order)] == [
        "ok",
        "missing",
        "needs_repair",
    ]


def test_a_status_definition_round_trips() -> None:
    doc = {
        "slug": "lent_out",
        "label": "Lent out",
        "order": 7,
        "color": "blue",
        "icon": "hand",
    }

    assert serialize_status_definition(validate_status_definition(doc)) == doc


def test_appearance_defaults_when_a_document_predates_it() -> None:
    """Every v6 store written before this change carries neither field."""

    definition = validate_status_definition({"slug": "lent_out", "label": "Lent out"})

    assert definition.color == DEFAULT_STATUS_COLOR
    assert definition.icon == DEFAULT_STATUS_ICON


def test_the_seed_carries_the_built_in_appearance() -> None:
    seeded = seed_status_definitions()

    assert (seeded["ok"].color, seeded["ok"].icon) == ("green", "check")
    assert (seeded["missing"].color, seeded["missing"].icon) == ("amber", "alert")
    assert (seeded["needs_repair"].color, seeded["needs_repair"].icon) == ("amber", "wrench")


@pytest.mark.parametrize(
    "overrides",
    [
        {"slug": "Lent Out"},
        {"slug": "lent-out"},
        {"slug": ""},
        {"slug": None},
        {"label": "  "},
        {"label": 3},
        {"order": "first"},
        {"color": "puce"},
        # Neither shorthand nor a named CSS colour: one spelling reaches the
        # card, and anything else is a fill a browser silently drops.
        {"color": "#f00"},
        {"color": "#ff00zz"},
        {"color": "rebeccapurple"},
        {"color": 3},
        {"icon": "mdi:hand-extended"},
        {"icon": ""},
    ],
)
def test_a_malformed_status_definition_is_rejected(overrides: dict) -> None:
    doc = {"slug": "lent_out", "label": "Lent out", "order": 0, **overrides}

    with pytest.raises(ValidationError):
        validate_status_definition(doc)


def test_a_literal_colour_is_accepted_beside_the_tokens() -> None:
    """A household wanting its own colour is not confined to the ten.

    The ten stay the offered palette; a `#rrggbb` is the escape hatch beside
    them, and the card derives the ink for it rather than looking one up.
    """

    doc = {"slug": "lent_out", "label": "Lent out", "order": 0, "color": "#2F6F4F"}

    definition = validate_status_definition(doc)

    # Case-folded, so one colour has one spelling in the store.
    assert definition.color == "#2f6f4f"


def test_a_document_written_under_the_narrow_rule_still_loads() -> None:
    """Widening the rule is additive: every stored token stays valid."""

    for token in STATUS_COLORS:
        doc = {"slug": "s", "label": "S", "order": 0, "color": token}
        assert validate_status_definition(doc).color == token


def test_every_colour_has_a_light_and_a_strong_variant() -> None:
    """Ten tokens, five hues. The card renders each as a chip fill, so the two
    vocabularies must stay symmetric or a hue arrives with no strong form."""

    light = [c for c in STATUS_COLORS if not c.endswith("_strong")]
    strong = [c for c in STATUS_COLORS if c.endswith("_strong")]

    assert light
    assert sorted(f"{hue}_strong" for hue in light) == sorted(strong)


def test_a_stored_reminder_without_an_anchor_reads_as_its_own_date() -> None:
    """A store written before the anchor existed carries none, and nothing rewrites it.

    Before the anchor was stored, `reminder_date` was both the next occurrence
    and the series origin, because a bump wrote one over the other. Reading the
    absent anchor as the date is what keeps such a series walking; without it a
    stored reminder would come back with no origin at all.
    """

    item = Item.from_dict(
        {
            "id": "3f0c6d2a-1b4e-4a9c-9f3d-2a7b8c1d0e5f",
            "name": "HVAC filter",
            "reminder_date": "2026-09-30",
            "reminder_interval": {"unit": "months", "count": 1},
        }
    )

    assert item.reminder_anchor == "2026-09-30"
    # No reminder, no anchor: the pair does not exist one half at a time.
    assert Item.from_dict({"id": str(item.id), "name": "Ladder"}).reminder_anchor is None


def test_a_stored_row_without_a_quantity_loads_as_one() -> None:
    """The dataclass, the service schema and the create path all default to one."""

    item = Item.from_dict({"id": "3f0c6d2a-1b4e-4a9c-9f3d-2a7b8c1d0e5f", "name": "Ladder"})

    assert item.quantity == 1


def test_a_stored_quantity_of_zero_stays_zero() -> None:
    item = Item.from_dict(
        {"id": "3f0c6d2a-1b4e-4a9c-9f3d-2a7b8c1d0e5f", "name": "Ladder", "quantity": 0}
    )

    assert item.quantity == 0


def test_a_reminder_survives_creation_and_serialization() -> None:
    item = create_item_from_create(
        ItemCreate(
            name="HVAC filter",
            reminder_date="2026-09-01",
            reminder_interval={"unit": "months", "count": 3},
        )
    )

    assert item.reminder_date == "2026-09-01"
    assert item.reminder_interval == ReminderInterval(unit="months", count=3)
    assert serialize_reminder_interval(item.reminder_interval) == {"unit": "months", "count": 3}


@pytest.mark.parametrize("count", [0, -1, -1000])
def test_a_zero_or_negative_count_is_refused(count: int) -> None:
    """Occurrences zero apart have no next one, and expanding them would not end."""

    with pytest.raises(ValidationError, match="count"):
        create_item_from_create(
            ItemCreate(
                name="HVAC filter",
                reminder_date="2026-09-01",
                reminder_interval={"unit": "months", "count": count},
            )
        )


def test_a_true_count_is_refused_despite_being_an_int_in_python() -> None:
    """`True == 1`, and "every True months" is not what anybody typed."""

    with pytest.raises(ValidationError, match="count"):
        create_item_from_create(
            ItemCreate(
                name="HVAC filter",
                reminder_date="2026-09-01",
                reminder_interval={"unit": "days", "count": True},
            )
        )


def test_an_unknown_unit_is_refused() -> None:
    with pytest.raises(ValidationError, match="unit"):
        create_item_from_create(
            ItemCreate(
                name="HVAC filter",
                reminder_date="2026-09-01",
                reminder_interval={"unit": "fortnights", "count": 2},
            )
        )


def test_an_interval_with_no_anchor_is_refused() -> None:
    """A recurrence with nothing to count from can never produce an occurrence."""

    with pytest.raises(ValidationError, match="reminder_date"):
        create_item_from_create(
            ItemCreate(name="HVAC filter", reminder_interval={"unit": "months", "count": 3})
        )


def test_a_malformed_anchor_is_refused() -> None:
    with pytest.raises(ValidationError):
        create_item_from_create(ItemCreate(name="HVAC filter", reminder_date="01-09-2026"))


def test_an_update_may_change_the_interval_alone() -> None:
    """The stored anchor is what the lone interval is validated against."""

    item = create_item_from_create(
        ItemCreate(
            name="HVAC filter",
            reminder_date="2026-09-01",
            reminder_interval={"unit": "months", "count": 3},
        )
    )

    updated = apply_item_update(item, ItemUpdate(reminder_interval={"unit": "weeks", "count": 2}))

    assert updated.reminder_date == "2026-09-01"
    assert updated.reminder_interval == ReminderInterval(unit="weeks", count=2)
    assert updated.version == item.version + 1


def test_clearing_both_halves_at_once_is_allowed() -> None:
    item = create_item_from_create(
        ItemCreate(
            name="HVAC filter",
            reminder_date="2026-09-01",
            reminder_interval={"unit": "months", "count": 3},
        )
    )

    updated = apply_item_update(item, ItemUpdate(reminder_date=None, reminder_interval=None))

    assert updated.reminder_date is None
    assert updated.reminder_interval is None


def test_an_update_naming_neither_half_leaves_the_reminder_alone() -> None:
    item = create_item_from_create(
        ItemCreate(
            name="HVAC filter",
            reminder_date="2026-09-01",
            reminder_interval={"unit": "months", "count": 3},
        )
    )

    updated = apply_item_update(item, ItemUpdate(name="HVAC filter 2"))

    assert updated.reminder_date == "2026-09-01"
    assert updated.reminder_interval == ReminderInterval(unit="months", count=3)


@pytest.mark.parametrize(
    "stored", [None, {}, {"unit": "months"}, {"unit": "aeons", "count": 1}, "monthly", 3]
)
def test_an_unreadable_stored_interval_loads_as_none(stored: object) -> None:
    """The load path keeps the item and the anchor; only the recurrence is lost.

    Strict on the way in (`validate_reminder_interval`), tolerant on the way
    back out: refusing a whole store over one unreadable recurrence would cost
    more than the recurrence is worth.
    """

    assert load_reminder_interval(stored) is None


def test_a_readable_stored_interval_loads_intact() -> None:
    assert load_reminder_interval({"unit": "weeks", "count": 2}) == ReminderInterval("weeks", 2)


@pytest.mark.parametrize(
    "row",
    [
        pytest.param({"location_id": str(uuid.uuid4()), "area_id": "cellar"}, id="both_set"),
        pytest.param({"area_id": ""}, id="blank"),
        pytest.param({"area_id": 7}, id="not_text"),
    ],
)
def test_the_reader_refuses_a_placement_no_write_could_have_made(row: dict[str, object]) -> None:
    with pytest.raises(ValidationError, match="area_id"):
        Item.from_dict({"id": str(uuid.uuid4()), "name": "Ladder", **row})


def test_a_row_without_an_area_reads_as_no_area() -> None:
    assert Item.from_dict({"id": str(uuid.uuid4()), "name": "Ladder"}).area_id is None
