"""Integration: the count sensors on the HAventory device. The catalog is tested in
`tests/test_sensor_catalog.py`.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from custom_components.haventory.const import DOMAIN
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.sensor import SENSOR_DESCRIPTIONS
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed

LOW_THRESHOLD = 3

# 13:30 UTC on 22 August is 01:30 on the **23rd** in New Zealand — the window a
# UTC-reading count and the household's own calendar disagree over.
NZ_ZONE = "Pacific/Auckland"
NZ_LATE_EVENING = datetime(2026, 8, 22, 11, 0, tzinfo=UTC)
NZ_JUST_PAST_MIDNIGHT = datetime(2026, 8, 22, 12, 0, 30, tzinfo=UTC)
NZ_EARLY_MORNING = datetime(2026, 8, 22, 13, 30, tzinfo=UTC)
NZ_TODAY = "2026-08-23"


def _local_day_offset(days: int) -> str:
    """A date `days` from today in the instance's zone, as YYYY-MM-DD; the harness is not in UTC."""

    return (dt_util.now().date() + timedelta(days=days)).isoformat()


def _sensor_entries(hass: HomeAssistant, entry: MockConfigEntry) -> list[er.RegistryEntry]:
    """Only this platform's entities — the entry also owns `calendar.haventory`."""

    registry = er.async_get(hass)
    return [
        e
        for e in er.async_entries_for_config_entry(registry, entry.entry_id)
        if e.domain == "sensor"
    ]


def _entity_ids(hass: HomeAssistant, entry: MockConfigEntry) -> list[str]:
    return sorted(e.entity_id for e in _sensor_entries(hass, entry))


def _entity_id_for(hass: HomeAssistant, entry: MockConfigEntry, key: str) -> str:
    """Find a sensor by its count key via `unique_id`, not by the generated entity_id."""

    registry = er.async_get(hass)
    return next(
        e.entity_id
        for e in er.async_entries_for_config_entry(registry, entry.entry_id)
        if e.unique_id == f"{entry.entry_id}_{key}"
    )


async def test_every_sensor_lands_on_one_device(hass: HomeAssistant, setup_entry) -> None:
    """One service device, one entity per catalog entry, `unique_id`s scoped to it."""

    entry = await setup_entry()

    entries = _sensor_entries(hass, entry)
    assert len(entries) == len(SENSOR_DESCRIPTIONS)

    assert {e.unique_id for e in entries} == {
        f"{entry.entry_id}_{d.key}" for d in SENSOR_DESCRIPTIONS
    }

    device_registry = dr.async_get(hass)
    (device,) = dr.async_entries_for_config_entry(device_registry, entry.entry_id)
    assert device.identifiers == {(DOMAIN, entry.entry_id)}
    assert {e.device_id for e in entries} == {device.id}

    # The friendly name comes from the device name and the `entity.sensor` translation; a missing
    # entry shows as an entity_id.
    for entity_id in _entity_ids(hass, entry):
        state = hass.states.get(entity_id)
        assert state is not None, entity_id
        assert state.attributes["friendly_name"].startswith("HAventory ")
        assert not state.attributes["friendly_name"].endswith("HAventory ")


async def test_the_device_names_no_model(hass: HomeAssistant, setup_entry) -> None:
    """The device page prints the model as stored, in no language but the one written."""

    entry = await setup_entry()

    (device,) = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    assert device.manufacturer == "HAventory"
    assert device.model is None


async def test_a_stored_model_is_cleared_on_the_next_setup(
    hass: HomeAssistant, setup_entry
) -> None:
    """An omitted field is left as stored, so an upgraded install needs the explicit clear."""

    entry = await setup_entry()
    device_registry = dr.async_get(hass)
    (device,) = dr.async_entries_for_config_entry(device_registry, entry.entry_id)
    device_registry.async_update_device(device.id, model="Inventory")
    assert device_registry.async_get(device.id).model == "Inventory"

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert device_registry.async_get(device.id).model is None


async def test_items_total_moves_on_a_service_call_with_no_polling(
    hass: HomeAssistant, setup_entry
) -> None:
    """`haventory.item_create` repaints the sensor without polling."""

    entry = await setup_entry()
    total = _entity_id_for(hass, entry, "items_total")

    assert hass.states.get(total).state == "0"

    await hass.services.async_call(DOMAIN, "item_create", {"name": "Torch"}, blocking=True)
    await hass.async_block_till_done()

    assert hass.states.get(total).state == "1"


async def test_items_total_moves_on_a_websocket_mutation(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """The other write path pushes the same way."""

    entry = await setup_entry()
    total = _entity_id_for(hass, entry, "items_total")
    client = await hass_ws_client(hass)

    await client.send_json({"id": 1, "type": "haventory/item/create", "name": "Torch"})
    assert (await client.receive_json())["success"] is True
    await hass.async_block_till_done()

    assert hass.states.get(total).state == "1"


async def test_low_stock_sensor_tracks_the_threshold(hass: HomeAssistant, setup_entry) -> None:
    entry = await setup_entry()
    low = _entity_id_for(hass, entry, "low_stock_count")

    created = await hass.services.async_call(
        DOMAIN,
        "item_create",
        {"name": "Batteries", "quantity": 10, "low_stock_threshold": LOW_THRESHOLD},
        blocking=True,
        return_response=True,
    )
    await hass.async_block_till_done()
    assert hass.states.get(low).state == "0"

    await hass.services.async_call(
        DOMAIN,
        "item_set_quantity",
        {"item_id": created["item"]["id"], "quantity": 1},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert hass.states.get(low).state == "1"


async def test_unload_removes_the_entities(hass: HomeAssistant, setup_entry) -> None:
    """An unloaded entry serves nothing, entities included."""

    entry = await setup_entry()
    entity_ids = _entity_ids(hass, entry)
    assert entity_ids

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    for entity_id in entity_ids:
        state = hass.states.get(entity_id)
        assert state is None or state.state == "unavailable", entity_id


@pytest.mark.parametrize("descriptor", SENSOR_DESCRIPTIONS, ids=lambda d: d.key)
async def test_each_sensor_reports_its_count(hass: HomeAssistant, descriptor, setup_entry) -> None:
    """Every entity reads its own key, so none of them is wired to the wrong one."""

    entry = await setup_entry()
    repo = find_runtime(hass).repository

    entity_id = _entity_id_for(hass, entry, descriptor.key)

    assert hass.states.get(entity_id).state == str(repo.get_counts()[descriptor.key])


async def test_an_item_due_back_today_is_due_and_not_overdue(
    hass: HomeAssistant, setup_entry
) -> None:
    """The two check-out sensors differ by exactly the items due back today."""

    entry = await setup_entry()
    due = _entity_id_for(hass, entry, "checked_out_due_count")
    overdue = _entity_id_for(hass, entry, "overdue_count")

    borrowed = await hass.services.async_call(
        DOMAIN, "item_create", {"name": "Drill"}, blocking=True, return_response=True
    )
    await hass.services.async_call(
        DOMAIN,
        "item_check_out",
        {"item_id": borrowed["item"]["id"], "due_date": _local_day_offset(0)},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "1"
    assert hass.states.get(overdue).state == "0"

    late = await hass.services.async_call(
        DOMAIN, "item_create", {"name": "Ladder"}, blocking=True, return_response=True
    )
    await hass.services.async_call(
        DOMAIN,
        "item_check_out",
        {"item_id": late["item"]["id"], "due_date": _local_day_offset(-1)},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "2"
    assert hass.states.get(overdue).state == "1"

    # Checking the late one back in clears its due date, so it leaves both.
    await hass.services.async_call(
        DOMAIN, "item_check_in", {"item_id": late["item"]["id"]}, blocking=True
    )
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "1"
    assert hass.states.get(overdue).state == "0"


async def test_an_inspection_due_today_is_due_and_not_overdue(
    hass: HomeAssistant, setup_entry
) -> None:
    """`due` includes today and `overdue` does not."""

    entry = await setup_entry()
    due = _entity_id_for(hass, entry, "inspection_due_count")
    overdue = _entity_id_for(hass, entry, "inspection_overdue_count")

    await hass.services.async_call(
        DOMAIN,
        "item_create",
        {"name": "Harness", "inspection_date": _local_day_offset(0)},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "1"
    assert hass.states.get(overdue).state == "0"

    await hass.services.async_call(
        DOMAIN,
        "item_create",
        {"name": "Ladder", "inspection_date": _local_day_offset(-1)},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "2"
    assert hass.states.get(overdue).state == "1"


async def test_the_inspection_due_sensor_reads_the_instances_day(
    hass: HomeAssistant, freezer, setup_entry
) -> None:
    """#568: a count uses the local day east of UTC (01:30 on the 23rd in Auckland)."""

    await hass.config.async_set_time_zone(NZ_ZONE)
    freezer.move_to(NZ_EARLY_MORNING)

    entry = await setup_entry()
    due = _entity_id_for(hass, entry, "inspection_due_count")

    await hass.services.async_call(
        DOMAIN, "item_create", {"name": "Harness", "inspection_date": NZ_TODAY}, blocking=True
    )
    await hass.async_block_till_done()

    assert dt_util.now().date().isoformat() == NZ_TODAY
    assert hass.states.get(due).state == "1"


async def test_the_inspection_due_sensor_rolls_over_at_the_instances_midnight(
    hass: HomeAssistant, freezer, setup_entry
) -> None:
    """A date-derived count rewrites at the local rollover with nothing mutated (zone ahead of
    UTC).
    """

    await hass.config.async_set_time_zone(NZ_ZONE)
    freezer.move_to(NZ_LATE_EVENING)

    entry = await setup_entry()
    due = _entity_id_for(hass, entry, "inspection_due_count")

    await hass.services.async_call(
        DOMAIN, "item_create", {"name": "Harness", "inspection_date": NZ_TODAY}, blocking=True
    )
    await hass.async_block_till_done()
    assert hass.states.get(due).state == "0"

    freezer.move_to(NZ_JUST_PAST_MIDNIGHT)
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()

    assert hass.states.get(due).state == "1"


async def test_the_location_sensor_moves_on_a_location_mutation(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """A location create moves `locations_total` via `notify_location_mutation`."""

    entry = await setup_entry()
    locations = _entity_id_for(hass, entry, "locations_total")
    client = await hass_ws_client(hass)

    assert hass.states.get(locations).state == "0"

    await client.send_json({"id": 1, "type": "haventory/location/create", "name": "Garage"})
    created = await client.receive_json()
    assert created["success"] is True, created
    await hass.async_block_till_done()

    assert hass.states.get(locations).state == "1"

    await hass.services.async_call(DOMAIN, "location_create", {"name": "Cellar"}, blocking=True)
    await hass.async_block_till_done()

    assert hass.states.get(locations).state == "2"

    await client.send_json(
        {"id": 2, "type": "haventory/location/delete", "location_id": created["result"]["id"]}
    )
    assert (await client.receive_json())["success"] is True
    await hass.async_block_till_done()

    assert hass.states.get(locations).state == "1"


async def test_a_write_repaints_every_sensor_from_one_pass_over_the_inventory(
    hass: HomeAssistant, setup_entry, monkeypatch
) -> None:
    """Sensors read the counts the signal carries instead of walking the inventory each."""

    entry = await setup_entry()
    repo = find_runtime(hass).repository
    calls: list[None] = []
    original = type(repo).get_counts

    def _counted(self):  # type: ignore[no-untyped-def]
        calls.append(None)
        return original(self)

    monkeypatch.setattr(type(repo), "get_counts", _counted)

    await hass.services.async_call(DOMAIN, "item_create", {"name": "Torch"}, blocking=True)
    await hass.async_block_till_done()

    assert len(calls) == 1
    counts = repo.get_counts()
    for descriptor in SENSOR_DESCRIPTIONS:
        entity_id = _entity_id_for(hass, entry, descriptor.key)
        assert hass.states.get(entity_id).state == str(counts[descriptor.key])
