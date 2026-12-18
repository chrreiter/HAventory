"""The stored and exported shape of an item and a location, and the way back off it.

`tests/fixtures/stored_payload.json` is the golden document: loaded and exported
again it must come back byte for byte. `stored_payload_schema1.json` is the same
inventory as schema 1 saved it, item paths included. The wire's extra fields are
checked in `tests/integration/test_wire_shapes.py`.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from custom_components.haventory.exceptions import ValidationError
from custom_components.haventory.import_export import build_export_document
from custom_components.haventory.models import (
    EMPTY_LOCATION_PATH,
    ITEM_ROW_TEMPLATE,
    Item,
    Location,
    LocationPath,
    full_item_row,
)
from custom_components.haventory.repository import Repository
from custom_components.haventory.serialization import serialize_location
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION

FIXTURES = Path(__file__).resolve().parent / "fixtures"
GOLDEN = FIXTURES / "stored_payload.json"
GOLDEN_SCHEMA_1 = FIXTURES / "stored_payload_schema1.json"

#: Exactly what an item carries in an export document, in order.
EXPORTED_ITEM_KEYS = (
    "id",
    "name",
    "description",
    "quantity",
    "status",
    "checked_out",
    "due_date",
    "checkout_note",
    "inspection_date",
    "inspection_note",
    "reminder_date",
    "reminder_anchor",
    "reminder_interval",
    "reminder_note",
    "location_id",
    "area_id",
    "container_id",
    "tags",
    "category",
    "low_stock_threshold",
    "custom_fields",
    "related_ids",
    "created_at",
    "updated_at",
    "version",
    "location_path",
    "attachments",
)
#: What the store saves of an item: the path is derived from the location rows.
STORED_ITEM_KEYS = tuple(key for key in EXPORTED_ITEM_KEYS if key != "location_path")
NOTE_KEYS = ("checkout_note", "inspection_note", "reminder_note")
STORED_LOCATION_KEYS = ("id", "name", "parent_id", "area_id", "path")


def golden_text() -> str:
    return GOLDEN.read_text(encoding="utf-8")


def golden_payload() -> dict[str, Any]:
    return json.loads(golden_text())  # type: ignore[no-any-return]


def dumped(payload: dict[str, Any]) -> str:
    return json.dumps(payload, indent=2, ensure_ascii=False) + "\n"


def loaded_repository() -> Repository:
    return Repository.from_state(golden_payload())


def test_the_stored_payload_is_byte_for_byte_what_it_was() -> None:
    """The golden document, loaded and exported again, is the golden document.

    Refactoring the serializers is exactly the kind of change that moves a byte
    without meaning to — a lost key, a reordered field, an ``int()`` dropped —
    and every one of those is a store this build writes differently from the
    last one a household ran.
    """
    exported = loaded_repository().export_state()

    assert dumped(exported) == golden_text()
    # A key at its default is left out; the rest keep the full row's order.
    drill, spare = exported["items"].values()
    unset = {"area_id", "container_id", "related_ids"}
    assert tuple(drill) == tuple(key for key in STORED_ITEM_KEYS if key not in unset)
    assert tuple(spare) == ("id", "name", "created_at", "updated_at")


def test_a_schema_1_store_saves_as_the_golden_document() -> None:
    """Upgrading leaves out each item's saved path and changes nothing else.

    The schema-1 golden's paths are the ones its tree builds, so the export,
    which still carries them, gives back the schema-1 item rows exactly.
    """
    repo = Repository.from_state(json.loads(GOLDEN_SCHEMA_1.read_text(encoding="utf-8")))

    # Schema 1 saved no notes, so the golden's are the one thing it cannot give back.
    golden = golden_payload()
    for row in golden["items"].values():
        for note in NOTE_KEYS:
            row.pop(note, None)
    assert dumped(repo.export_state()) == dumped(golden)
    document = build_export_document(repo, schema_version=CURRENT_SCHEMA_VERSION)
    schema_1 = json.loads(GOLDEN_SCHEMA_1.read_text(encoding="utf-8"))
    # Schema 1 saved no `area_id`, `container_id`, `related_ids` or notes: an older
    # row reads as in no area, in no container, linked to nothing and with no notes.
    later = {"area_id", "container_id", "related_ids", *NOTE_KEYS}
    assert {
        entry["id"]: {key: value for key, value in entry.items() if key not in later}
        for entry in document["items"]
    } == schema_1["items"]


def test_every_stored_field_reads_back_into_the_model() -> None:
    """``from_dict`` is the inverse of the saved row, field for field.

    The load path and the import path both build their models through it, so a
    field one half of the pair learns and the other does not is a field a
    restart drops without saying so.
    """
    payload = golden_payload()
    known = frozenset(payload["statuses"])
    item = next(entry for entry in payload["items"].values() if entry["name"] == "Cordless drill")
    location = next(entry for entry in payload["locations"].values() if entry["name"] == "Bin 3")

    assert Item.from_dict(item, known_statuses=known).stored_form() == item
    assert Location.from_dict(location).to_dict() == location


def test_a_key_left_out_of_a_stored_row_loads_as_the_value_it_was_left_out_for() -> None:
    """Each omitted key reads back as exactly the default it was omitted at.

    A table entry that differs from what ``from_dict`` reads for the absent key
    is a field a save and a load would silently change.
    """
    bare = Item.from_dict(
        {
            "id": str(uuid.uuid4()),
            "name": "Bare",
            "created_at": "2026-08-01T10:00:00Z",
            "updated_at": "2026-08-01T10:00:00Z",
        }
    )

    row = bare._row()
    assert tuple(row) == tuple(ITEM_ROW_TEMPLATE)
    assert {key: row[key] for key in ITEM_ROW_TEMPLATE if key in bare.stored_form()} == {
        key: row[key] for key in ("id", "name", "created_at", "updated_at")
    }
    for key, default in ITEM_ROW_TEMPLATE.items():
        if key not in bare.stored_form():
            assert row[key] == default, key
    assert full_item_row(bare.stored_form()) == row


def test_a_row_that_carries_no_path_reads_as_the_empty_one() -> None:
    """The nesting may be absent altogether — an import document leaves it out."""

    location = Location.from_dict({"id": str(uuid.uuid4()), "name": "Garage"})

    assert location.path == EMPTY_LOCATION_PATH


@pytest.mark.parametrize("broken", ["garbage", 7, []])
def test_a_path_of_the_wrong_shape_is_refused(broken: object) -> None:
    """Absent is old; present and not an object is corrupt.

    The load path turns this refusal into a dropped row named in the report,
    rather than an entity carrying a path no write path could have written.
    """

    with pytest.raises(ValidationError):
        LocationPath.from_dict(broken)


def test_the_export_document_carries_the_saved_item_plus_its_path() -> None:
    """The document is a restore that stays readable on its own.

    ``docs/data_shapes.md`` describes it as every source field plus the paths,
    so an item row is the saved row with its defaults and ``location_path``
    added back.
    """
    repo = loaded_repository()

    document = build_export_document(repo, schema_version=CURRENT_SCHEMA_VERSION)

    assert [tuple(entry) for entry in document["items"]] == [EXPORTED_ITEM_KEYS] * 2
    assert [tuple(entry) for entry in document["locations"]] == [STORED_LOCATION_KEYS] * 4
    stored = golden_payload()
    assert {
        entry["id"]: {key: value for key, value in entry.items() if key != "location_path"}
        for entry in document["items"]
    } == {key: full_item_row(row) for key, row in stored["items"].items()}
    assert {entry["id"]: entry for entry in document["locations"]} == stored["locations"]


def test_the_wire_location_is_the_stored_location() -> None:
    """A location has no derived field, so the two shapes are one."""
    repo = loaded_repository()
    location = next(loc for loc in repo.iter_locations() if loc.name == "Bin 3")

    assert serialize_location(location) == location.to_dict()
    assert tuple(serialize_location(location)) == STORED_LOCATION_KEYS


def test_a_serialized_payload_cannot_be_edited_back_into_the_repository() -> None:
    """Every caller gets a payload it owns.

    The collections are copied out, so an import plan or a card-bound frame can
    be rewritten in place without the repository's own item changing under it —
    which, for a mutable field on a live object, would be a corruption with no
    write path behind it and nothing in a log.
    """
    item = Item(
        id=uuid.uuid4(),
        name="Drill",
        tags=["power"],  # type: ignore[arg-type]
        custom_fields={"serial": "X-1"},
        location_path=LocationPath(
            id_path=[],  # type: ignore[arg-type]
            name_path=["Garage"],  # type: ignore[arg-type]
            display_path="Garage",
            sort_key="garage",
        ),
    )
    location = Location(id=item.id, parent_id=None, name="Garage", path=item.location_path)

    payload = item.to_dict()
    payload["tags"].append("stolen")
    payload["custom_fields"]["serial"] = "tampered"
    payload["location_path"]["name_path"].append("Nowhere")
    location.to_dict()["path"]["name_path"].append("Nowhere")

    assert list(item.tags) == ["power"]
    assert item.custom_fields == {"serial": "X-1"}
    assert list(item.location_path.name_path) == ["Garage"]
    assert list(location.path.name_path) == ["Garage"]
