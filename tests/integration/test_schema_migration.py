"""Integration: what setup does with each schema stamp a stored file can carry.

Seeds HA's storage backend and sets the entry up through `hass.config_entries`. A
readable stamp loads, and is restamped only when it was below the current one.
A stamp this build will not read, or a payload that is no mapping, ends in the
entry state HA gives that failure, with the file left exactly as it was. Abort
instead of retry is HA's own dispatch.
"""

from __future__ import annotations

import logging
import uuid
from copy import deepcopy

import pytest
from custom_components.haventory.const import (
    DOMAIN,
    ISSUE_CORRUPT_SCHEMA_VERSION,
    ISSUE_SCHEMA_DOWNGRADE,
)
from custom_components.haventory.models import full_item_row
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION, STORAGE_KEY
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

ITEM_ID = str(uuid.uuid4())
FLAGGED_ITEM_ID = str(uuid.uuid4())

HUGE_STAMP = "x" * 5000

FROM_A_NEWER_BUILD = CURRENT_SCHEMA_VERSION + 1


def _store_data(schema_version: int) -> dict:
    """A store with no statuses collection and one item on a built-in status."""

    return {
        "schema_version": schema_version,
        "items": {
            ITEM_ID: {"id": ITEM_ID, "name": "Hammer", "quantity": 2},
            FLAGGED_ITEM_ID: {
                "id": FLAGGED_ITEM_ID,
                "name": "Drill",
                "quantity": 1,
                "status": "needs_repair",
            },
        },
        "locations": {},
    }


def _seed_store(hass_storage: dict, data: object) -> None:
    """Put ``data`` on disk under HAventory's key, exactly as written."""

    hass_storage[STORAGE_KEY] = {"version": 1, "key": STORAGE_KEY, "data": data}


async def _setup_expecting_failure(hass: HomeAssistant) -> MockConfigEntry:
    """Set the entry up knowing it will not load, and hand it back to be read."""

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()
    return entry


@pytest.mark.parametrize(
    "stored_version",
    [
        pytest.param(FROM_A_NEWER_BUILD, id="next_schema"),
        # The last stamp a 0.8.x build wrote before the schema was collapsed to 1.
        # Only a schema-1 build could tell it from a newer one, so it now gets the
        # same refusal as any other stamp above this build's.
        pytest.param(9, id="former_pre_collapse_stamp"),
    ],
)
async def test_a_store_from_a_newer_build_stops_setup_and_is_left_alone(
    hass: HomeAssistant, hass_storage: dict, stored_version: int
) -> None:
    stored = _store_data(stored_version)
    hass_storage[STORAGE_KEY] = {"version": 1, "key": STORAGE_KEY, "data": deepcopy(stored)}

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # ConfigEntryError, so HA stops instead of retrying forever, and the message
    # names both numbers in the entry's error state.
    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert str(stored_version) in entry.reason
    assert f"({CURRENT_SCHEMA_VERSION})" in entry.reason
    assert "Upgrade HAventory" in entry.reason
    assert find_runtime(hass) is None

    # Refusing means refusing to write: the file is what it was.
    assert hass_storage[STORAGE_KEY]["data"] == stored


@pytest.mark.parametrize(
    ("extra", "rewritten"),
    [
        pytest.param({}, True, id="absent"),
        pytest.param({"schema_version": 0}, True, id="zero"),
        # A key a dev build wrote: kept as is, and no reason to rewrite the file.
        pytest.param(
            {"schema_version": CURRENT_SCHEMA_VERSION, "_generation": 17},
            False,
            id="stale_generation",
        ),
        pytest.param({"schema_version": CURRENT_SCHEMA_VERSION}, False, id="current"),
    ],
)
async def test_a_store_at_or_below_the_current_stamp_loads(
    hass_storage: dict, setup_entry, ws_connect, extra: dict, rewritten: bool
) -> None:
    """An older or unstamped file loads and is restamped; a current one is not rewritten.

    `hass_storage` replaces its entry on every write, so the seeded object still
    being there means nothing wrote the store.
    """

    rows = {ITEM_ID: {"id": ITEM_ID, "name": "Hammer", "quantity": 2}}
    seeded = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {**extra, "items": deepcopy(rows), "locations": {}},
    }
    hass_storage[STORAGE_KEY] = seeded

    await setup_entry()
    ws = await ws_connect()
    listed = await ws.send("haventory/item/list")

    assert [item["name"] for item in listed["result"]["items"]] == ["Hammer"]
    if rewritten:
        assert hass_storage[STORAGE_KEY] is not seeded
        data = hass_storage[STORAGE_KEY]["data"]
        assert data["schema_version"] == CURRENT_SCHEMA_VERSION
        # Written by the repository, which leaves a key out at its default.
        saved = full_item_row(data["items"][ITEM_ID])
        assert {key: saved[key] for key in rows[ITEM_ID]} == rows[ITEM_ID]
    else:
        assert hass_storage[STORAGE_KEY] is seeded


async def test_a_schema_1_store_drops_its_saved_item_paths_and_reads_them_off_the_tree(
    hass: HomeAssistant, hass_storage: dict, setup_entry, ws_connect
) -> None:
    """Schema 1 saved a path on every item row; from 2 on it is derived and never saved.

    The saved copies here are stale, as a bug or a hand edit could leave them,
    so a path read back from the row and one built from the tree answer apart.
    """

    root_id, shelf_id, placed_id, unplaced_id = (str(uuid.uuid4()) for _ in range(4))
    stale = {
        "id_path": [root_id, shelf_id],
        "name_path": ["Keller", "Altes Regal"],
        "display_path": "Keller / Altes Regal",
        "sort_key": "keller / altes regal",
    }
    rows = {
        placed_id: {"id": placed_id, "name": "Bohrer", "location_id": shelf_id},
        unplaced_id: {"id": unplaced_id, "name": "Zange", "location_id": None},
    }
    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {
            "schema_version": 1,
            "items": {
                placed_id: {**rows[placed_id], "location_path": stale},
                unplaced_id: {**rows[unplaced_id], "location_path": stale},
            },
            "locations": {
                root_id: {"id": root_id, "name": "Keller", "parent_id": None},
                shelf_id: {"id": shelf_id, "name": "Regal", "parent_id": root_id, "path": stale},
            },
        },
    }

    entry = await setup_entry()

    async def listed_paths() -> dict[str, str]:
        ws = await ws_connect()
        listed = await ws.send("haventory/item/list")
        return {
            item["name"]: item["location_path"]["display_path"]
            for item in listed["result"]["items"]
        }

    async def location_path(location_id: str) -> str:
        ws = await ws_connect()
        answer = await ws.send("haventory/location/get", location_id=location_id)
        return answer["result"]["path"]["display_path"]

    assert await listed_paths() == {"Bohrer": "Keller / Regal", "Zange": ""}
    assert await location_path(shelf_id) == "Keller / Regal"

    data = deepcopy(hass_storage[STORAGE_KEY]["data"])
    assert data["schema_version"] == CURRENT_SCHEMA_VERSION
    for item_id, row in rows.items():
        saved = data["items"][item_id]
        assert "location_path" not in saved
        assert {key: full_item_row(saved)[key] for key in row} == row

    # A second start reads the restamped file as it is; the unload before it
    # flushes, and what it writes is the same file.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert hass_storage[STORAGE_KEY]["data"] == data
    assert await listed_paths() == {"Bohrer": "Keller / Regal", "Zange": ""}


async def test_a_schema_2_store_loads_with_no_area_and_is_saved_as_the_current_schema(
    hass_storage: dict, setup_entry, ws_connect
) -> None:
    """Schema 3 adds the item's `area_id`; the stamp is what keeps a schema-2 build out."""

    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {**_store_data(2), "items": {ITEM_ID: {"id": ITEM_ID, "name": "Hammer"}}},
    }

    await setup_entry()
    ws = await ws_connect()

    listed = (await ws.send("haventory/item/list"))["result"]["items"]
    assert [(item["name"], item["area_id"]) for item in listed] == [("Hammer", None)]
    data = hass_storage[STORAGE_KEY]["data"]
    assert data["schema_version"] == CURRENT_SCHEMA_VERSION
    assert "area_id" not in data["items"][ITEM_ID]


async def test_a_schema_3_store_loads_with_no_containers_or_links_and_saves_none(
    hass_storage: dict, setup_entry, ws_connect
) -> None:
    """Schema 4 adds `container_id` and `related_ids`, left out of a row while unset.

    The stamp is what keeps a schema-3 build, which would drop both on its
    first save, out of the store.
    """

    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {**_store_data(3), "items": {ITEM_ID: {"id": ITEM_ID, "name": "Hammer"}}},
    }

    await setup_entry()
    ws = await ws_connect()

    listed = (await ws.send("haventory/item/list"))["result"]["items"]
    assert [(i["name"], i["container_id"], i["related_ids"]) for i in listed] == [
        ("Hammer", None, [])
    ]
    await ws.send("haventory/item/update", item_id=ITEM_ID, quantity=2)
    data = hass_storage[STORAGE_KEY]["data"]
    assert data["schema_version"] == CURRENT_SCHEMA_VERSION
    assert not {"container_id", "related_ids"} & set(data["items"][ITEM_ID])


async def test_a_schema_4_store_loads_with_no_notes_and_is_stamped_5(
    hass_storage: dict, setup_entry, ws_connect
) -> None:
    """Schema 5 adds the three function notes, left out of a row while unset.

    The stamp keeps a schema-4 build, which would drop them on its first save, out.
    """

    assert CURRENT_SCHEMA_VERSION == 5  # noqa: PLR2004 - the stamp the notes introduced
    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {
            **_store_data(4),
            "items": {ITEM_ID: {"id": ITEM_ID, "name": "Hammer", "checked_out": True}},
        },
    }

    await setup_entry()
    ws = await ws_connect()

    listed = (await ws.send("haventory/item/list"))["result"]["items"]
    assert [(i["checkout_note"], i["inspection_note"], i["reminder_note"]) for i in listed] == [
        (None, None, None)
    ]
    await ws.send("haventory/item/update", item_id=ITEM_ID, quantity=2)
    data = hass_storage[STORAGE_KEY]["data"]
    assert data["schema_version"] == CURRENT_SCHEMA_VERSION
    assert not {"checkout_note", "inspection_note", "reminder_note"} & set(data["items"][ITEM_ID])


async def test_a_store_written_before_the_status_field_reads_every_item_as_ok(
    setup_entry, ws_connect
) -> None:
    """A row with no status, or one naming an undefined slug, reads as the default."""

    ids = [str(uuid.uuid4()) for _ in range(3)]
    rows = {
        ids[0]: {"id": ids[0], "name": "Hammer"},
        ids[1]: {"id": ids[1], "name": "Drill", "status": "needs_repair"},
        ids[2]: {"id": ids[2], "name": "Wrench", "status": "shattered"},
    }
    await setup_entry(stored={"schema_version": 0, "items": rows, "locations": {}})
    ws = await ws_connect()

    listed = await ws.send("haventory/item/list")
    statuses = {item["name"]: item["status"] for item in listed["result"]["items"]}
    assert statuses == {"Hammer": "ok", "Drill": "needs_repair", "Wrench": "ok"}
    defined = await ws.send("haventory/status/list")
    assert sorted(s["slug"] for s in defined["result"]) == ["missing", "needs_repair", "ok"]


@pytest.mark.parametrize(
    "stamp",
    [
        pytest.param(None, id="none"),
        pytest.param("4", id="numeric_string"),
        pytest.param("abc", id="word"),
        pytest.param(4.0, id="float"),
        pytest.param(True, id="bool"),
        pytest.param([4], id="list"),
        pytest.param({"v": 4}, id="dict"),
        pytest.param(HUGE_STAMP, id="huge"),
    ],
)
async def test_an_unreadable_schema_version_stops_the_entry_with_its_own_message(
    hass: HomeAssistant, hass_storage: dict, stamp: object
) -> None:
    """A hand-edited store says nothing about its schema; guessing is the bug.

    The message quotes the stamp, so `"4"` is told from `4`, and cuts a huge one
    short instead of pasting it into the entry's error state.
    """

    data = {"schema_version": stamp, "items": {}, "locations": {}}
    _seed_store(hass_storage, deepcopy(data))

    entry = await _setup_expecting_failure(hass)

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert "corrupt schema_version" in entry.reason
    if stamp is HUGE_STAMP:
        assert stamp not in entry.reason
        assert "…" in entry.reason
        assert len(entry.reason) < len(stamp)
    else:
        assert repr(stamp) in entry.reason
    # Its own Repairs card, so restoring a store clears one card rather than the wrong one.
    registry = ir.async_get(hass)
    assert registry.async_get_issue(DOMAIN, ISSUE_CORRUPT_SCHEMA_VERSION) is not None
    assert registry.async_get_issue(DOMAIN, ISSUE_SCHEMA_DOWNGRADE) is None
    assert find_runtime(hass) is None
    assert hass_storage[STORAGE_KEY]["data"] == data


@pytest.mark.parametrize(
    ("stamp", "logged_as"),
    [
        pytest.param(FROM_A_NEWER_BUILD, str(FROM_A_NEWER_BUILD), id="newer_build"),
        pytest.param("4", "'4'", id="unreadable"),
    ],
)
async def test_a_schema_refusal_is_one_line_naming_both_stamps(
    hass: HomeAssistant,
    hass_storage: dict,
    caplog: pytest.LogCaptureFixture,
    stamp: object,
    logged_as: str,
) -> None:
    """The refusal is expected and carded in Repairs, so its line carries no traceback.

    Core logs the `ConfigEntryError` with a traceback of its own ("Error setting
    up entry"), on its own logger at boot and on the integration's on a reload.
    That one stays, and stays one, because the refusal is not chained behind it.
    """

    caplog.set_level(logging.WARNING)
    _seed_store(hass_storage, {"schema_version": stamp, "items": {}, "locations": {}})

    await _setup_expecting_failure(hass)

    loud = [
        r
        for r in caplog.records
        if r.name.startswith("custom_components.haventory") or "haventory" in r.getMessage()
    ]
    ours = [
        r
        for r in loud
        if r.name.startswith("custom_components.haventory")
        and not r.getMessage().startswith("Error setting up entry")
    ]
    assert len(ours) == 1, [r.getMessage() for r in loud]
    assert ours[0].levelno == logging.ERROR
    assert ours[0].exc_info is None
    message = ours[0].getMessage()
    assert "op=setup_storage" in message
    assert f"stored_schema_version={logged_as}" in message
    assert f"supported_schema_version={CURRENT_SCHEMA_VERSION}" in message
    assert f"storage_key={STORAGE_KEY}" in message
    printed = "".join(logging.Formatter().formatException(r.exc_info) for r in loud if r.exc_info)
    assert printed.count("Traceback (most recent call last)") <= 1, printed


@pytest.mark.parametrize(
    ("stored", "says"),
    [
        # A payload that is not a mapping at all is a plain storage failure, not
        # a verdict about which schema wrote it.
        pytest.param(
            {"version": 1, "key": STORAGE_KEY, "data": ["not", "a", "mapping"]},
            ("op=migrate", STORAGE_KEY),
            id="payload_not_a_mapping",
        ),
        # Written by something other than this integration; a restore in the
        # background is a fix a retry picks up.
        pytest.param(
            {
                "version": 1,
                "key": STORAGE_KEY,
                "data": {"schema_version": CURRENT_SCHEMA_VERSION, "items": [], "locations": {}},
            },
            ("Storage validation failed during setup", "op=setup_storage"),
            id="collection_not_a_mapping",
        ),
        # A file a newer Home Assistant wrote, as a restored backup can be:
        # `Store` refuses to read it at all.
        pytest.param(
            {"version": 99, "key": STORAGE_KEY, "data": {}},
            ("Failed to load storage during setup", "op=setup_storage"),
            id="file_the_store_cannot_read",
        ),
    ],
)
async def test_a_store_that_cannot_be_read_right_now_is_retried_instead(
    hass: HomeAssistant, hass_storage: dict, caplog: pytest.LogCaptureFixture, stored, says
) -> None:
    """The counter-case that gives the refusals above their meaning.

    Without it "raises ConfigEntryError" and "raises ConfigEntryNotReady" would
    be indistinguishable from the outside.
    """

    caplog.set_level(logging.ERROR)
    hass_storage[STORAGE_KEY] = stored

    entry = await _setup_expecting_failure(hass)

    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert find_runtime(hass) is None
    # Home Assistant's formatter drops record attributes, so the context a log
    # reader needs is in the message text.
    logged = [
        record.getMessage()
        for record in caplog.records
        if record.levelno == logging.ERROR and says[0] in record.getMessage()
    ]
    assert len(logged) == 1, logged
    assert all(part in logged[0] for part in says), logged[0]
