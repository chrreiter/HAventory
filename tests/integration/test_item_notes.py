"""Integration: the check-out, inspection and reminder notes over the real surfaces.

A note belongs to one function and exists only while the item uses it. These
tests drive the rule through the WebSocket commands, the services, search,
import and the log, which is where each half of it is observable.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

import pytest
from custom_components.haventory.models import Item
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION
from custom_components.haventory.validation import NOTE_MAX_LENGTH
from homeassistant.exceptions import ServiceValidationError

NOTE_FIELDS = ("checkout_note", "inspection_note", "reminder_note")
# One write that turns on each function with its note.
WITH_ALL_NOTES: dict[str, Any] = {
    "checked_out": True,
    "checkout_note": "lent to Tom",
    "inspection_date": "2026-12-24",
    "inspection_note": "DGUV V3",
    "reminder_date": "2027-01-15",
    "reminder_note": "yearly maintenance",
}
# What each write that ends a function does to the notes left on the others.
ENDINGS = [
    pytest.param(
        "item/update", {"checked_out": False}, "checkout_note", id="update_checked_out_false"
    ),
    pytest.param("item/check_in", {}, "checkout_note", id="check_in"),
    pytest.param(
        "item/update", {"inspection_date": None}, "inspection_note", id="update_inspection_null"
    ),
    pytest.param(
        "item/update",
        {"reminder_date": None, "reminder_interval": None},
        "reminder_note",
        id="update_reminder_null",
    ),
    pytest.param("reminder/clear", {}, "reminder_note", id="reminder_clear"),
]
REFUSALS = [
    pytest.param({"checkout_note": "Tom"}, "checkout_note_not_checked_out", id="checkout"),
    pytest.param({"inspection_note": "DGUV"}, "inspection_note_without_date", id="inspection"),
    pytest.param({"reminder_note": "Filter"}, "reminder_note_without_date", id="reminder"),
    pytest.param(
        {"checked_out": False, "checkout_note": "Tom"},
        "checkout_note_not_checked_out",
        id="checkout_named_while_ending",
    ),
]
BAD_TEXT = [
    pytest.param("a" * (NOTE_MAX_LENGTH + 1), "text_too_long", id="too_long"),
    pytest.param("two\nlines", "note_line_break", id="newline"),
    pytest.param("two\rlines", "note_line_break", id="carriage_return"),
    pytest.param("two\u2028lines", "note_line_break", id="line_separator"),
    pytest.param("two\x0blines", "note_line_break", id="vertical_tab"),
]


async def _create(ws, **fields: Any) -> dict[str, Any]:
    res = await ws.send("haventory/item/create", name="Bohrer", **fields)
    assert res["success"] is True, res
    return res["result"]  # type: ignore[no-any-return]


def _notes(item: dict[str, Any]) -> dict[str, Any]:
    return {field: item[field] for field in NOTE_FIELDS}


async def test_the_notes_are_written_on_create_and_read_back(setup_entry, ws_connect) -> None:
    await setup_entry()
    ws = await ws_connect()

    created = await _create(ws, **WITH_ALL_NOTES)

    assert _notes(created) == {
        "checkout_note": "lent to Tom",
        "inspection_note": "DGUV V3",
        "reminder_note": "yearly maintenance",
    }
    fetched = (await ws.send("haventory/item/get", item_id=created["id"]))["result"]
    assert _notes(fetched) == _notes(created)


@pytest.mark.parametrize(("payload", "key"), REFUSALS)
async def test_a_note_on_an_unused_function_is_refused_by_create_and_update(
    setup_entry, ws_connect, payload: dict[str, Any], key: str
) -> None:
    await setup_entry()
    ws = await ws_connect()
    base = {"checked_out": True} if payload.get("checked_out") is False else {}
    stored = await _create(ws, **base)

    created = await ws.send("haventory/item/create", name="Zange", **payload)
    updated = await ws.send("haventory/item/update", item_id=stored["id"], **payload)

    for res in (created, updated):
        assert res["success"] is False
        assert res["error"]["code"] == "validation_error"
        assert res["error"]["translation_key"] == key
    unchanged = (await ws.send("haventory/item/get", item_id=stored["id"]))["result"]
    assert unchanged["version"] == stored["version"]


@pytest.mark.parametrize(("raw", "kept"), [("  lent to Tom \t", "lent to Tom"), ("   ", None)])
async def test_a_note_is_trimmed_and_an_empty_one_is_none(
    setup_entry, ws_connect, raw: str, kept: str | None
) -> None:
    await setup_entry()
    ws = await ws_connect()

    created = await _create(ws, checked_out=True, checkout_note=raw)

    assert created["checkout_note"] == kept


async def test_a_note_at_the_cap_is_kept(setup_entry, ws_connect) -> None:
    await setup_entry()
    ws = await ws_connect()

    created = await _create(ws, checked_out=True, checkout_note="a" * NOTE_MAX_LENGTH)

    assert len(created["checkout_note"]) == NOTE_MAX_LENGTH


@pytest.mark.parametrize(("text", "key"), BAD_TEXT)
@pytest.mark.parametrize("field", NOTE_FIELDS)
async def test_a_note_too_long_or_over_several_lines_is_refused(
    setup_entry, ws_connect, field: str, text: str, key: str
) -> None:
    await setup_entry()
    ws = await ws_connect()

    res = await ws.send("haventory/item/create", name="Bohrer", **{**WITH_ALL_NOTES, field: text})

    assert res["success"] is False
    assert res["error"]["translation_key"] == key


@pytest.mark.parametrize(("command", "payload", "ended"), ENDINGS)
async def test_ending_a_function_without_naming_its_note_clears_it(
    setup_entry, ws_connect, command: str, payload: dict[str, Any], ended: str
) -> None:
    await setup_entry()
    ws = await ws_connect()
    created = await _create(ws, **WITH_ALL_NOTES)

    res = await ws.send(f"haventory/{command}", item_id=created["id"], **payload)

    assert res["success"] is True, res
    after = res["result"]
    assert after[ended] is None
    # The notes of the functions still in use stay.
    assert {f: after[f] for f in NOTE_FIELDS if f != ended} == {
        f: created[f] for f in NOTE_FIELDS if f != ended
    }
    assert after["version"] == created["version"] + 1


async def test_a_note_edit_is_an_item_edit_and_a_write_that_names_nothing_keeps_it(
    setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    created = await _create(ws, **WITH_ALL_NOTES)

    edited = (
        await ws.send("haventory/item/update", item_id=created["id"], checkout_note="lent to Anna")
    )["result"]
    unrelated = (await ws.send("haventory/item/update", item_id=created["id"], quantity=3))[
        "result"
    ]
    cleared = (await ws.send("haventory/item/update", item_id=created["id"], inspection_note=None))[
        "result"
    ]

    assert edited["version"] == created["version"] + 1
    assert edited["updated_at"] >= created["updated_at"]
    assert unrelated["checkout_note"] == "lent to Anna"
    assert cleared["inspection_note"] is None
    assert cleared["inspection_date"] == "2026-12-24"


async def test_check_out_takes_a_note_and_a_bulk_check_out_gives_it_to_every_row(
    setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    first = await _create(ws)
    second = await _create(ws)

    single = (
        await ws.send(
            "haventory/item/check_out",
            item_id=first["id"],
            due_date="2026-12-31",
            checkout_note=" an Tom ",
        )
    )["result"]
    bulk = await ws.send(
        "haventory/items/bulk",
        operations=[
            {
                "op_id": "a",
                "kind": "item_check_out",
                "payload": {"item_id": second["id"], "checkout_note": "Werkstatt"},
            },
            {
                "op_id": "b",
                "kind": "item_check_out",
                "payload": {"item_id": first["id"], "checkout_note": "Werkstatt"},
            },
        ],
    )

    assert single["checkout_note"] == "an Tom"
    assert bulk["result"]["results"]["a"]["success"] is True
    for item_id in (first["id"], second["id"]):
        fetched = (await ws.send("haventory/item/get", item_id=item_id))["result"]
        assert fetched["checkout_note"] == "Werkstatt"
    # A check-out names the whole check-out: one without a note leaves none, also on an item
    # that is already out.
    plain = (await ws.send("haventory/item/check_out", item_id=(await _create(ws))["id"]))["result"]
    again = (await ws.send("haventory/item/check_out", item_id=first["id"]))["result"]
    assert plain["checkout_note"] is None
    assert again["checkout_note"] is None


async def test_a_reminder_set_names_the_whole_reminder_and_a_bump_keeps_its_note(
    setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    item = await _create(ws)
    monthly = {"unit": "months", "count": 1}

    first = (
        await ws.send(
            "haventory/reminder/set",
            item_id=item["id"],
            reminder_date="2027-01-15",
            reminder_interval=monthly,
            reminder_note="Filter tauschen",
        )
    )["result"]
    bumped = (await ws.send("haventory/reminder/bump", item_id=item["id"]))["result"]
    reset = (
        await ws.send(
            "haventory/reminder/set",
            item_id=item["id"],
            reminder_date="2027-03-15",
            reminder_interval=monthly,
        )
    )["result"]

    assert first["reminder_note"] == "Filter tauschen"
    assert bumped["reminder_note"] == "Filter tauschen"
    assert bumped["reminder_date"] != first["reminder_date"]
    assert reset["reminder_note"] is None


async def test_search_finds_an_item_by_a_note_with_case_and_accents_folded(
    setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    await _create(ws, checked_out=True, checkout_note="An Tom Müller verliehen")
    await _create(ws, reminder_date="2027-01-15", reminder_note="Jährliche Wartung")
    await ws.send("haventory/item/create", name="Zange")

    async def found(query: str) -> list[str]:
        res = await ws.send("haventory/item/list", filter={"q": query})
        return [item["name"] for item in res["result"]["items"]]

    assert await found("muller") == ["Bohrer"]
    assert await found("JAHRLICHE") == ["Bohrer"]
    assert await found("nothing like it") == []


async def test_the_log_never_carries_a_note(setup_entry, ws_connect, caplog) -> None:
    """A refused write is logged with its context, and the note is the household's own words."""

    await setup_entry()
    ws = await ws_connect()
    item = await _create(ws)
    words = "an Frau Brandt verliehen"

    with caplog.at_level(logging.DEBUG):
        await ws.send("haventory/item/update", item_id=item["id"], checkout_note=words)
        await ws.send(
            "haventory/items/bulk",
            operations=[
                {
                    "op_id": "r",
                    "kind": "item_check_out",
                    "payload": {
                        "item_id": item["id"],
                        "checkout_note": words,
                        "expected_version": 99,
                    },
                }
            ],
        )

    ours = [r.getMessage() for r in caplog.records if r.name.startswith("custom_components")]
    assert not [line for line in ours if words in line]


async def test_the_services_take_and_refuse_notes_like_the_commands(
    hass, setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    item = await _create(ws)

    await hass.services.async_call(
        "haventory",
        "item_check_out",
        {"item_id": item["id"], "due_date": "2026-12-31", "checkout_note": "Tom"},
        blocking=True,
    )
    await hass.services.async_call(
        "haventory",
        "item_update",
        {"item_id": item["id"], "inspection_date": "2026-12-24", "inspection_note": "TÜV"},
        blocking=True,
    )
    with pytest.raises(ServiceValidationError, match="reminder_note"):
        await hass.services.async_call(
            "haventory",
            "item_update",
            {"item_id": item["id"], "reminder_note": "no date"},
            blocking=True,
        )

    fetched = (await ws.send("haventory/item/get", item_id=item["id"]))["result"]
    assert (fetched["checkout_note"], fetched["inspection_note"]) == ("Tom", "TÜV")


def _document(*items: dict[str, Any]) -> dict[str, Any]:
    return {
        "haventory_export_version": 1,
        "schema_version": CURRENT_SCHEMA_VERSION,
        "items": list(items),
        "locations": [],
    }


async def test_import_restores_notes_and_an_export_without_any_still_imports(
    setup_entry, ws_connect
) -> None:
    await setup_entry()
    ws = await ws_connect()
    noted, old = str(uuid.uuid4()), str(uuid.uuid4())
    document = _document(
        {"id": noted, "name": "Bohrer", "checked_out": True, "checkout_note": " an Tom "},
        {"id": old, "name": "Altes Format", "checked_out": True},
    )

    applied = await ws.send("haventory/import/execute", document=document, policy="replace")

    assert applied["success"] is True, applied
    assert (await ws.send("haventory/item/get", item_id=noted))["result"][
        "checkout_note"
    ] == "an Tom"
    assert (await ws.send("haventory/item/get", item_id=old))["result"]["checkout_note"] is None
    exported = (await ws.send("haventory/export"))["result"]
    assert all(set(NOTE_FIELDS) <= set(row) for row in exported["items"])


@pytest.mark.parametrize(
    ("row", "path"),
    [
        pytest.param({"checkout_note": "Tom"}, "items[0].checkout_note", id="unused_checkout"),
        pytest.param({"inspection_note": "DGUV"}, "items[0].inspection_note", id="unused_date"),
        pytest.param(
            {"reminder_note": "a\nb", "reminder_date": "2027-01-15"},
            "items[0].reminder_note",
            id="two_lines",
        ),
    ],
)
async def test_import_refuses_a_note_no_write_could_have_made(
    setup_entry, ws_connect, row: dict[str, Any], path: str
) -> None:
    await setup_entry()
    ws = await ws_connect()
    document = _document({"id": str(uuid.uuid4()), "name": "Bohrer", **row})

    res = await ws.send("haventory/import/preview", document=document, policy="replace")

    assert res["success"] is True, res
    assert res["result"]["valid"] is False
    assert [e["path"] for e in res["result"]["errors"]] == [path]


def test_a_stored_note_no_write_could_have_left_reads_as_none() -> None:
    """A load keeps the row and drops the note, as it does for an unreadable reminder interval."""

    base = {"id": str(uuid.uuid4()), "name": "Bohrer"}

    def read(**row: Any) -> Item:
        return Item.from_dict({**base, **row})

    assert read(checked_out=True, checkout_note="Tom").checkout_note == "Tom"
    assert read(checkout_note="Tom").checkout_note is None
    assert read(inspection_note="DGUV").inspection_note is None
    assert read(reminder_date="2027-01-15", reminder_note="a\nb").reminder_note is None
    assert read(checked_out=True, checkout_note=" padded ").checkout_note is None
    assert read(checked_out=True, checkout_note="x" * (NOTE_MAX_LENGTH + 1)).checkout_note is None
    assert read(checked_out=True, checkout_note=5).checkout_note is None
