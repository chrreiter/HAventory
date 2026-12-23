"""Integration: persistence round-trips through the real HA Store, including the unload flush and
reload.
"""

from __future__ import annotations

from custom_components.haventory.const import DOMAIN
from custom_components.haventory.repository import Repository
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.storage import (
    CURRENT_SCHEMA_VERSION,
    STORAGE_KEY,
    STORE_COLLECTIONS,
)
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry


async def test_store_write_and_reload_roundtrip(
    hass: HomeAssistant, hass_storage: dict, setup_entry, ws_connect
) -> None:
    """A save writes every stored collection whole and nothing else, or a forgotten collection is
    silently erased.
    """

    source = Repository()
    garage = source.create_location(name="Garage")
    source.create_item({"name": "Drill", "location_id": str(garage.id)})
    source.create_status({"slug": "lent_out", "label": "Lent out"})
    seeded = source.export_state()
    assert all(seeded[name] for name in STORE_COLLECTIONS), "seed every stored collection"

    entry = await setup_entry(stored=source)
    ws = await ws_connect()
    assert (await ws.send("haventory/item/create", name="Saw"))["success"] is True

    saved = hass_storage[STORAGE_KEY]["data"]
    assert set(saved) == {"schema_version", *STORE_COLLECTIONS}
    assert saved["schema_version"] == CURRENT_SCHEMA_VERSION
    for name in STORE_COLLECTIONS:
        assert set(saved[name]) >= set(seeded[name]), name

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    items = (await ws.send("haventory/item/list"))["result"]["items"]
    assert sorted(i["name"] for i in items) == ["Drill", "Saw"]
    statuses = (await ws.send("haventory/status/list"))["result"]
    assert "lent_out" in {s["slug"] for s in statuses}


async def test_the_unload_flush_reaches_the_store_it_is_giving_up(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The last write is flushed during unload, when the entry is no longer `LOADED` but
    `runtime_data` still exists.
    """

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Mutate the repository directly, so nothing has persisted it yet.
    find_runtime(hass).repository.create_item({"name": "Written on the way out"})

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    assert not hasattr(entry, "runtime_data")
    stored = hass_storage[STORAGE_KEY]["data"]
    assert [item["name"] for item in stored["items"].values()] == ["Written on the way out"]


async def test_setup_after_unload_reads_back_what_the_flush_wrote(
    hass: HomeAssistant, hass_storage: dict
) -> None:
    """The reload loop end to end: a fresh runtime holds the same inventory."""

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    first_runtime = find_runtime(hass)
    first_runtime.repository.create_item({"name": "Across the reload"})

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    second_runtime = find_runtime(hass)
    assert second_runtime is not first_runtime
    names = [item.name for item in second_runtime.repository.list_items()["items"]]
    assert names == ["Across the reload"]


async def test_an_older_store_loads_though_its_rewrite_fails(
    hass: HomeAssistant, hass_storage: dict, setup_entry, ws_connect, fail_next_save
) -> None:
    """A full disk at the first start of a new version: the inventory opens, and the next write
    that lands carries the current schema.
    """

    source = Repository()
    source.create_item({"name": "Drill"})
    older = {**source.export_state(), "schema_version": CURRENT_SCHEMA_VERSION - 1}
    fail_next_save()
    await setup_entry(stored=older)
    assert hass_storage[STORAGE_KEY]["data"]["schema_version"] == CURRENT_SCHEMA_VERSION - 1

    ws = await ws_connect()
    assert (await ws.send("haventory/item/create", name="Saw"))["success"] is True
    saved = hass_storage[STORAGE_KEY]["data"]
    assert saved["schema_version"] == CURRENT_SCHEMA_VERSION
    assert sorted(i["name"] for i in saved["items"].values()) == ["Drill", "Saw"]
