"""Integration: the repairs issues and the guarded lossy load, against real Home Assistant.

The whole point of the feature (a card appears, the button works, the entry comes
up) is asserted through the issue registry, the repairs flow manager and a
config-entry reload.
"""

from __future__ import annotations

import uuid
from copy import deepcopy

import pytest
from custom_components.haventory import repairs as repairs_module
from custom_components.haventory.const import (
    CONF_ALLOW_LOSSY_LOAD,
    CONF_CARD_TITLE,
    CORRUPT_BACKUP_STORAGE_KEY,
    DOMAIN,
    ISSUE_CORRUPT_STORE,
    ISSUE_SCHEMA_DOWNGRADE,
    REPAIR_ISSUE_IDS,
)
from custom_components.haventory.item_writes import ItemUpdate
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION, STORAGE_KEY
from homeassistant.components.repairs import repairs_flow_manager
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import issue_registry as ir
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from record_helpers import stored_payload

EDITED_QUANTITY = 2
READABLE_ITEM_ID = str(uuid.uuid4())
NAMELESS_ITEM_ID = str(uuid.uuid4())

FROM_A_NEWER_BUILD = CURRENT_SCHEMA_VERSION + 1


def _stored(data: dict) -> dict:
    return stored_payload(data)


def _corrupt_store_data() -> dict:
    """One item this build can read, one whose id is not a uuid and cannot be."""

    return {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "items": {
            READABLE_ITEM_ID: {"id": READABLE_ITEM_ID, "name": "Hammer", "quantity": 2},
            "not-a-uuid": {"id": "not-a-uuid", "name": "Broken"},
        },
        "locations": {},
    }


async def _added_entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    return entry


async def test_a_newer_store_leaves_a_non_fixable_issue(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The refusal reaches Settings → Repairs, and the file it refuses is untouched."""

    stored = _stored({"schema_version": FROM_A_NEWER_BUILD, "items": {}, "locations": {}})
    hass_storage[STORAGE_KEY] = stored
    before = dict(stored["data"])

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_SCHEMA_DOWNGRADE)
    assert issue is not None
    assert issue.is_fixable is False
    assert issue.severity is ir.IssueSeverity.ERROR
    # The card quotes the refusal, so the number this build supports reaches the
    # user through it.
    assert f"({CURRENT_SCHEMA_VERSION})" in issue.translation_placeholders["error"]
    assert issue.translation_placeholders["storage_key"] == STORAGE_KEY
    assert hass_storage[STORAGE_KEY]["data"] == before


async def test_a_corrupt_row_offers_a_fix_that_backs_up_reloads_and_clears(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The whole flow: refuse, offer, copy aside, opt in, reload, clear the card."""

    assert await async_setup_component(hass, "repairs", {})
    hass_storage[STORAGE_KEY] = _stored(_corrupt_store_data())

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    # The entry's error state names the file, how much it could not read, and which row.
    assert all(part in entry.reason for part in ("1 item(s)", STORAGE_KEY, "not-a-uuid"))
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE)
    assert issue is not None
    assert issue.is_fixable is True
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_placeholders["items"] == "1"
    assert issue.translation_placeholders["backup_key"] == CORRUPT_BACKUP_STORAGE_KEY

    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "confirm"

    result = await flow_manager.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY

    # The copy is what makes the load reversible, and it holds the row the load
    # dropped — a cleaned-up copy would be worth nothing.
    backup = hass_storage[CORRUPT_BACKUP_STORAGE_KEY]["data"]
    assert backup["items"]["not-a-uuid"]["name"] == "Broken"

    assert entry.state is ConfigEntryState.LOADED
    assert ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE) is None

    # Loaded with the readable remainder, and the opt-in spent rather than kept.
    repo = find_runtime(hass).repository
    assert repo.get_counts()["items_total"] == 1
    assert repo.get_item(READABLE_ITEM_ID).name == "Hammer"
    assert CONF_ALLOW_LOSSY_LOAD not in entry.options


@pytest.mark.parametrize("how", ["the_copy_raises", "the_store_file_is_gone"])
async def test_a_failed_copy_aborts_the_fix_and_loads_nothing_lossily(
    hass: HomeAssistant, hass_storage: dict, monkeypatch: pytest.MonkeyPatch, how: str
) -> None:
    assert await async_setup_component(hass, "repairs", {})
    hass_storage[STORAGE_KEY] = _stored(_corrupt_store_data())
    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    if how == "the_copy_raises":

        async def _boom(_hass: HomeAssistant) -> bool:
            raise RuntimeError("unreadable")

        monkeypatch.setattr(repairs_module, "async_backup_store", _boom)
    else:
        # Nothing to copy: no guard can be offered, so the fix must not go on.
        hass_storage.pop(STORAGE_KEY)
    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    result = await flow_manager.async_configure(result["flow_id"], {})

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "backup_failed"
    assert CONF_ALLOW_LOSSY_LOAD not in entry.options
    assert entry.state is ConfigEntryState.SETUP_ERROR


async def test_a_clean_store_leaves_no_issue_behind(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """A card the previous boot left describes a store that now reads, so setup clears it."""

    registry = ir.async_get(hass)
    for issue_id in REPAIR_ISSUE_IDS:
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key=issue_id,
        )

    hass_storage[STORAGE_KEY] = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {READABLE_ITEM_ID: {"id": READABLE_ITEM_ID, "name": "Hammer"}},
            "locations": {},
        }
    )

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert [registry.async_get_issue(DOMAIN, issue_id) for issue_id in REPAIR_ISSUE_IDS] == [
        None
    ] * len(REPAIR_ISSUE_IDS)


async def test_the_repair_survives_a_restart_with_no_mutation_in_between(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """A household that repairs and then restarts must not land back at the refusal.

    The lossy load leaves the unreadable rows on disk unless something writes the
    store, and nothing does until the next edit — so a repair that visibly worked
    came undone at the next start-up, with the backup file the only sign it ran.
    """

    assert await async_setup_component(hass, "repairs", {})
    hass_storage[STORAGE_KEY] = _stored(_corrupt_store_data())

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    result = await flow_manager.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY

    # The file now holds what was loaded, and the row it lost is in the copy.
    assert set(hass_storage[STORAGE_KEY]["data"]["items"]) == {READABLE_ITEM_ID}
    assert "not-a-uuid" in hass_storage[CORRUPT_BACKUP_STORAGE_KEY]["data"]["items"]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.LOADED
    assert ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE) is None
    assert find_runtime(hass).repository.get_counts()["items_total"] == 1


async def test_a_clean_load_spends_an_opt_in_left_on_the_entry(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """Where the waiver lingers is where it is most dangerous.

    A backup restored by hand before the button is pressed, or a boot after the
    flow's own reload failed, both land on a store that reads fine — and an
    opt-in left armed there is spent by the *next* corruption, which then loads
    with no copy taken and no card raised.
    """

    hass_storage[STORAGE_KEY] = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {READABLE_ITEM_ID: {"id": READABLE_ITEM_ID, "name": "Hammer"}},
            "locations": {},
        }
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={},
        title="HAventory",
        options={CONF_ALLOW_LOSSY_LOAD: True, CONF_CARD_TITLE: "Pantry"},
    )
    entry.add_to_hass(hass)

    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.LOADED
    assert CONF_ALLOW_LOSSY_LOAD not in entry.options
    # Only the opt-in is taken back; the household's own options stay.
    assert entry.options[CONF_CARD_TITLE] == "Pantry"


async def test_a_row_with_no_name_reaches_the_repairs_card_and_its_fix(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """A stored ``"name": null`` is corruption, and behaves like every other kind.

    Coerced with ``str(None)`` it loads as an item literally called ``"None"``,
    which no write path could have created and which the next edit would have
    made permanent. Now it is refused, and the consequences are asserted:
    whether an issue is registered, whether the fix flow runs, and whether the
    entry comes back up with the readable remainder.
    """

    assert await async_setup_component(hass, "repairs", {})
    hass_storage[STORAGE_KEY] = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {
                READABLE_ITEM_ID: {"id": READABLE_ITEM_ID, "name": "Hammer", "quantity": 2},
                NAMELESS_ITEM_ID: {"id": NAMELESS_ITEM_ID, "name": None, "quantity": 1},
            },
            "locations": {},
        }
    )

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE)
    assert issue is not None
    assert issue.is_fixable is True
    assert issue.translation_placeholders["items"] == "1"

    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    result = await flow_manager.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY

    assert entry.state is ConfigEntryState.LOADED
    assert ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE) is None

    repo = find_runtime(hass).repository
    assert repo.get_counts()["items_total"] == 1
    assert repo.get_item(READABLE_ITEM_ID).name == "Hammer"
    # The dropped row survives in the copy, with its name still null — a backup
    # that had "repaired" it to something would be worth nothing.
    backup = hass_storage[CORRUPT_BACKUP_STORAGE_KEY]["data"]
    assert backup["items"][NAMELESS_ITEM_ID]["name"] is None


async def test_an_item_whose_location_is_gone_is_named_and_the_fix_unplaces_it(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """No item path is saved, so an item whose location is gone has nowhere to show.

    The refusal names the item and the missing location id, and leaves the
    file as it was, saved path included: that is what the user reads to decide
    where it was. The fix loads it unplaced, and the copy keeps the old id.
    """

    assert await async_setup_component(hass, "repairs", {})
    missing_location_id = str(uuid.uuid4())
    saved_path = {
        "id_path": [missing_location_id],
        "name_path": ["Keller"],
        "display_path": "Keller",
        "sort_key": "keller",
    }
    stored = _stored(
        {
            "schema_version": 1,
            "items": {
                READABLE_ITEM_ID: {
                    "id": READABLE_ITEM_ID,
                    "name": "Hammer",
                    "location_id": missing_location_id,
                    "location_path": saved_path,
                },
            },
            "locations": {},
        }
    )
    hass_storage[STORAGE_KEY] = stored
    before = deepcopy(stored["data"])

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert (
        f"item {READABLE_ITEM_ID} ({missing_location_id} names no location or container)"
        in entry.reason
    )
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE)
    assert issue is not None
    assert issue.translation_placeholders["items_missing_location"] == "1"
    assert hass_storage[STORAGE_KEY]["data"] == before

    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    result = await flow_manager.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.state is ConfigEntryState.LOADED

    repo = find_runtime(hass).repository
    assert repo.get_item(READABLE_ITEM_ID).location_id is None
    assert repo.get_item(READABLE_ITEM_ID).location_path.display_path == ""
    renamed = repo.update_item(READABLE_ITEM_ID, {"name": "Claw hammer"})
    assert renamed.location_id is None
    # Written back unplaced, so the next start loads it without a refusal.
    saved = hass_storage[STORAGE_KEY]["data"]
    assert saved["schema_version"] == CURRENT_SCHEMA_VERSION
    assert "location_id" not in saved["items"][READABLE_ITEM_ID]
    backup = hass_storage[CORRUPT_BACKUP_STORAGE_KEY]["data"]
    assert backup["items"][READABLE_ITEM_ID]["location_id"] == missing_location_id
    assert backup["items"][READABLE_ITEM_ID]["location_path"] == saved_path


async def test_a_container_loop_is_named_as_a_loop(hass: HomeAssistant, hass_storage: dict) -> None:
    """Both boxes exist, so the refusal says the chain leads back, not that a box is gone."""

    first, second = sorted([str(uuid.uuid4()), str(uuid.uuid4())])
    stored = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {
                first: {"id": first, "name": "Box A", "container_id": second},
                second: {"id": second, "name": "Box B", "container_id": first},
            },
            "locations": {},
        }
    )
    hass_storage[STORAGE_KEY] = stored

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert f"item {second} (its container {first} leads back to it)" in entry.reason
    assert "names no location or container" not in entry.reason
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE)
    assert issue is not None
    assert issue.translation_placeholders["items_missing_location"] == "1"


async def test_a_location_whose_parent_is_gone_is_named_and_the_fix_makes_it_a_root(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The lossy load drops Regal and keeps Fach, which the settle save writes as a root."""

    assert await async_setup_component(hass, "repairs", {})
    keller, regal, fach = (str(uuid.uuid4()) for _ in range(3))

    def row(loc_id: str, name: str, parent_id: str | None) -> dict[str, object]:
        return {"id": loc_id, "name": name, "parent_id": parent_id, "area_id": None}

    hass_storage[STORAGE_KEY] = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {
                READABLE_ITEM_ID: {
                    "id": READABLE_ITEM_ID,
                    "name": "Hammer",
                    "location_id": fach,
                },
            },
            "locations": {
                keller: row(keller, "Keller", None),
                regal: "unreadable",
                fach: row(fach, "Fach", regal),
            },
        }
    )
    before = deepcopy(hass_storage[STORAGE_KEY]["data"])

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is False
    await hass.async_block_till_done()

    assert f"location {fach} (parent_id {regal} names no location)" in entry.reason
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE)
    assert issue is not None
    assert issue.translation_placeholders["locations_missing_parent"] == "1"
    assert hass_storage[STORAGE_KEY]["data"] == before

    flow_manager = repairs_flow_manager(hass)
    assert flow_manager is not None
    result = await flow_manager.async_init(DOMAIN, data={"issue_id": ISSUE_CORRUPT_STORE})
    result = await flow_manager.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert result["type"] is FlowResultType.CREATE_ENTRY

    repo = find_runtime(hass).repository
    assert repo.children_of(None) == {keller, fach}
    assert repo.update_item(READABLE_ITEM_ID, ItemUpdate(quantity=2)).quantity == EDITED_QUANTITY
    saved = hass_storage[STORAGE_KEY]["data"]
    assert saved["locations"][fach]["parent_id"] is None
    assert regal not in saved["locations"]

    # A reload reads it clean, with the location still a root.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    reloaded = find_runtime(hass).repository
    assert not reloaded.last_load_report.has_corruption
    assert reloaded.children_of(None) == {keller, fach}


async def test_a_stored_name_over_the_cap_is_not_corruption(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The refusal blocks setup, so what it refuses has to be exactly right.

    The load path checks non-emptiness and not the 120-character cap. An
    over-cap name predates the cap and is data this integration itself wrote;
    refusing it would put a household's whole instance behind a Repairs card
    for a name that is merely long.
    """

    hass_storage[STORAGE_KEY] = _stored(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {READABLE_ITEM_ID: {"id": READABLE_ITEM_ID, "name": "L" * 400}},
            "locations": {},
        }
    )

    entry = await _added_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.LOADED
    assert ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORRUPT_STORE) is None
    assert find_runtime(hass).repository.get_item(READABLE_ITEM_ID).name == "L" * 400
