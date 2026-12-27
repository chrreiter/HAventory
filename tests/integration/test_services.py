"""Integration: ``haventory.*`` services through the real service registry.

``HassJob`` sends any handler that is not a coroutine function to the executor, where a returned
coroutine is never awaited. Only ``hass.services.async_call`` exercises that, so every service is
driven through it.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import probatio as vol
import pytest
import yaml
from custom_components.haventory import services as services_mod
from custom_components.haventory.const import DOMAIN, EVENT_ITEM_CHANGED
from custom_components.haventory.exceptions import NotFoundError, StorageError, ValidationError
from custom_components.haventory.repository import Repository
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.serialization import serialize_item
from custom_components.haventory.storage import STORAGE_KEY
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import translation
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_capture_events

DUE_DATE = "2030-01-01"


async def _call(hass: HomeAssistant, service: str, data: dict) -> None:
    await hass.services.async_call(DOMAIN, service, data, blocking=True)
    await hass.async_block_till_done()


def _only_item_id(repo: Repository) -> str:
    items = repo.list_items()["items"]
    assert len(items) == 1, items
    return str(items[0].id)


async def test_all_services_are_registered(hass: HomeAssistant, setup_entry) -> None:
    """Setup registers the full ``haventory.*`` catalog."""

    await setup_entry()

    assert hass.services.async_services_for_domain(DOMAIN).keys() == {
        "item_find",
        "item_create",
        "item_update",
        "item_delete",
        "item_move",
        "item_adjust_quantity",
        "item_set_quantity",
        "item_check_out",
        "item_check_in",
        "reminder_bump",
        "location_create",
        "location_update",
        "location_delete",
    }


async def test_every_service_dispatches_its_handler(
    hass: HomeAssistant, setup_entry, call_service
) -> None:
    """Each service through HA runs and answers with the whole entity (including `version`)."""

    await setup_entry()
    repo = find_runtime(hass).repository

    async def item_step(service: str, **data: Any) -> dict:
        response = await call_service(service, **data)
        assert set(response) == {"item"}, service
        assert response["item"]["id"] == item_id, service
        assert response["item"]["version"] == repo.get_item(item_id).version, service
        return response["item"]

    created_location = await call_service("location_create", name="Garage")
    assert set(created_location) == {"location"}
    location_id = created_location["location"]["id"]

    renamed = await call_service("location_update", location_id=location_id, name="Workshop")
    assert renamed["location"]["id"] == location_id
    assert renamed["location"]["name"] == "Workshop"

    created = await call_service(
        "item_create",
        name="Hammer",
        quantity=1,
        location_id=location_id,
        tags=["tools"],
        status="missing",
    )
    item_id = created["item"]["id"]
    assert created["item"]["tags"] == ["tools"]
    assert created["item"]["status"] == "missing"
    assert created["item"]["location_path"]["display_path"] == "Workshop"

    updated = await item_step(
        "item_update", item_id=item_id, description="Claw hammer", status="ok"
    )
    assert (updated["description"], updated["status"]) == ("Claw hammer", "ok")
    adjusted, reset = 5, 2
    assert (await item_step("item_adjust_quantity", item_id=item_id, delta=4))[
        "quantity"
    ] == adjusted
    assert (await item_step("item_set_quantity", item_id=item_id, quantity=reset))[
        "quantity"
    ] == reset

    checked_out = await item_step("item_check_out", item_id=item_id, due_date=DUE_DATE)
    assert (checked_out["checked_out"], checked_out["due_date"]) == (True, DUE_DATE)
    assert (await item_step("item_check_in", item_id=item_id))["checked_out"] is False

    assert (await item_step("item_move", item_id=item_id, location_id=None))["location_id"] is None

    await item_step(
        "item_update",
        item_id=item_id,
        reminder_date="2026-09-01",
        reminder_interval={"unit": "months", "count": 3},
    )
    await item_step("reminder_bump", item_id=item_id)

    removed_item = await call_service("item_delete", item_id=item_id)
    assert set(removed_item) == {"item"}
    assert removed_item["item"]["id"] == item_id
    assert repo.get_counts()["items_total"] == 0

    removed_location = await call_service("location_delete", location_id=location_id)
    assert set(removed_location) == {"location"}
    assert removed_location["location"]["id"] == location_id
    assert repo.get_counts()["locations_total"] == 0


async def test_service_call_persists_through_the_store(
    hass: HomeAssistant, hass_storage: dict, setup_entry
) -> None:
    """A service mutation reaches the HA Store, not just the in-memory repository."""

    await setup_entry()

    await _call(hass, "item_create", {"name": "Flashlight", "quantity": 2})

    persisted = hass_storage[STORAGE_KEY]["data"]
    assert any(i["name"] == "Flashlight" for i in persisted["items"].values())


async def test_service_call_surfaces_domain_errors(hass: HomeAssistant, setup_entry) -> None:
    """A repository error reaches the caller instead of being swallowed mid-dispatch."""

    await setup_entry()

    with pytest.raises(NotFoundError):
        await _call(hass, "item_update", {"item_id": "does-not-exist", "name": "Nope"})


async def test_service_call_after_removal_refuses(hass: HomeAssistant, hass_storage) -> None:
    """After unload the services stay registered and refuse like the commands."""

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await _call(hass, "item_create", {"name": "Torch"})

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert "item_create" in hass.services.async_services_for_domain(DOMAIN)
    with pytest.raises(StorageError):
        await _call(hass, "item_create", {"name": "Ghost"})

    assert [i["name"] for i in hass_storage[STORAGE_KEY]["data"]["items"].values()] == ["Torch"]


async def test_service_call_rejects_a_bad_payload(
    hass: HomeAssistant, setup_entry, call_service
) -> None:
    """HA's schema refuses malformed calls; the model refuses the rest with a message naming the
    field.
    """

    await setup_entry()
    repo = find_runtime(hass).repository
    item_id = (await call_service("item_create", name="Boiler"))["item"]["id"]

    with pytest.raises(vol.Invalid):
        await call_service("item_create", quantity=1)
    with pytest.raises(ValidationError):
        await call_service("item_create", name="   ")
    with pytest.raises(ValidationError) as refusal:
        await call_service("item_update", item_id=item_id, inspection_date="2026-02-30")

    assert str(refusal.value) == "inspection_date must be a valid calendar date (YYYY-MM-DD)"
    assert repo.get_item(item_id).inspection_date is None
    assert repo.get_counts()["items_total"] == 1


async def test_services_answer_when_the_caller_asks_for_a_response(
    hass: HomeAssistant, setup_entry, hass_ws_client
) -> None:
    """``return_response`` returns the entity, and it survives Home Assistant's JSON encoding
    over a WebSocket.
    """

    await setup_entry()
    repo = find_runtime(hass).repository

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {
            "type": "call_service",
            "domain": DOMAIN,
            "service": "item_create",
            "service_data": {
                "name": "Torch",
                "quantity": 2,
                "tags": ["blue"],
                "checked_out": True,
                "due_date": DUE_DATE,
                "inspection_date": "2031-06-30",
                "custom_fields": {"sku": "A-1", "count": 3, "fragile": True},
            },
            "return_response": True,
        }
    )
    answer = await client.receive_json()
    assert answer["success"] is True, answer
    created = answer["result"]["response"]

    assert set(created) == {"item"}
    item_id = created["item"]["id"]
    assert created["item"]["name"] == "Torch"
    assert created["item"]["inspection_date"] == "2031-06-30"
    assert created["item"]["custom_fields"] == {"sku": "A-1", "count": 3, "fragile": True}
    assert item_id == _only_item_id(repo)
    assert created["item"]["version"] == repo.get_item(item_id).version

    # The chain the issue asks for: the response's id and version drive the next call.
    location = await hass.services.async_call(
        DOMAIN, "location_create", {"name": "Shed"}, blocking=True, return_response=True
    )
    await hass.async_block_till_done()
    moved = await hass.services.async_call(
        DOMAIN,
        "item_move",
        {
            "item_id": item_id,
            "location_id": location["location"]["id"],
            "expected_version": created["item"]["version"],
        },
        blocking=True,
        return_response=True,
    )
    await hass.async_block_till_done()

    assert moved["item"]["location_id"] == location["location"]["id"]
    assert moved["item"]["location_path"]["display_path"] == "Shed"
    assert moved["item"]["version"] == created["item"]["version"] + 1

    # A Python caller may edit what it got back; the next save and the next
    # answer must not carry the edit.
    moved["item"]["tags"].append("edited")
    moved["item"]["custom_fields"]["sku"] = "edited"
    moved["item"]["location_path"]["display_path"] = "edited"
    saved = repo.export_state()["items"][item_id]
    assert saved["tags"] == ["blue"]
    assert saved["custom_fields"]["sku"] == "A-1"
    answered = serialize_item(hass, repo.get_item(item_id))
    assert answered["location_path"]["display_path"] == "Shed"


async def test_a_caller_that_ignores_the_response_still_mutates(
    hass: HomeAssistant, setup_entry
) -> None:
    """``OPTIONAL`` means the pre-existing call shape keeps working unchanged."""

    await setup_entry()
    repo = find_runtime(hass).repository

    # No `return_response`: HA returns None and the mutation still lands.
    answer = await hass.services.async_call(DOMAIN, "item_create", {"name": "Torch"}, blocking=True)
    await hass.async_block_till_done()
    assert answer is None

    assert repo.get_counts()["items_total"] == 1


async def test_delete_answers_with_the_body_it_removed(hass: HomeAssistant, setup_entry) -> None:
    """The response is the item as it last stood; nothing is left, and a repeat refuses."""

    quantity = 3
    await setup_entry()
    repo = find_runtime(hass).repository
    await _call(hass, "item_create", {"name": "Torch", "quantity": quantity})
    item_id = _only_item_id(repo)

    removed = await hass.services.async_call(
        DOMAIN, "item_delete", {"item_id": item_id}, blocking=True, return_response=True
    )
    await hass.async_block_till_done()

    assert removed["item"]["id"] == item_id
    assert removed["item"]["name"] == "Torch"
    assert removed["item"]["quantity"] == quantity
    assert repo.get_counts()["items_total"] == 0

    # A second delete is an error, not an empty envelope.
    with pytest.raises(NotFoundError):
        await _call(hass, "item_delete", {"item_id": item_id})


async def test_reminders_are_reachable_from_an_automation(hass: HomeAssistant, setup_entry) -> None:
    """Reminders are reachable from automations through the services."""

    await setup_entry()

    created = await hass.services.async_call(
        DOMAIN,
        "item_create",
        {
            "name": "HVAC filter",
            "reminder_date": "2020-01-01",
            "reminder_interval": {"unit": "days", "count": 7},
        },
        blocking=True,
        return_response=True,
    )
    item_id = created["item"]["id"]
    assert created["item"]["reminder_interval"] == {"unit": "days", "count": 7}

    bumped = await hass.services.async_call(
        DOMAIN, "reminder_bump", {"item_id": item_id}, blocking=True, return_response=True
    )

    landed = date.fromisoformat(bumped["item"]["reminder_date"])
    assert landed > dt_util.now().date()
    # Series-aligned, exactly as the WebSocket command leaves it.
    assert (landed - date(2020, 1, 1)).days % 7 == 0

    cleared = await hass.services.async_call(
        DOMAIN,
        "item_update",
        {"item_id": item_id, "reminder_date": None, "reminder_interval": None},
        blocking=True,
        return_response=True,
    )
    assert cleared["item"]["reminder_date"] is None


async def test_an_automation_lends_part_of_an_item_and_works_one_entry_at_a_time(
    hass: HomeAssistant, setup_entry, call_service
) -> None:
    await setup_entry()
    events = async_capture_events(hass, EVENT_ITEM_CHANGED)
    monthly = {"unit": "months", "count": 1}

    created = await call_service(
        "item_create",
        name="Drill",
        quantity=3,
        reminders=[
            {"date": "2099-01-01", "interval": monthly},
            {"date": "2099-02-01", "interval": monthly},
        ],
    )
    item_id = created["item"]["id"]

    await call_service("item_check_out", item_id=item_id, quantity=1, checkout_note="Tom")
    lent = (await call_service("item_check_out", item_id=item_id, checkout_note="Anna"))["item"]
    assert [(c["quantity"], c["note"]) for c in lent["checkouts"]] == [(1, "Tom"), (2, "Anna")]

    first = lent["checkouts"][0]["id"]
    back = (await call_service("item_check_in", item_id=item_id, checkout_id=first))["item"]
    assert [c["note"] for c in back["checkouts"]] == ["Anna"]

    second = back["reminders"][1]["id"]
    bumped = (await call_service("reminder_bump", item_id=item_id, reminder_id=second))["item"]
    assert [r["date"] for r in bumped["reminders"]] == ["2099-01-01", "2099-03-01"]

    updated = (await call_service("item_update", item_id=item_id, checkouts=None))["item"]
    assert updated["checkouts"] == []

    await hass.async_block_till_done()
    assert [event.data["checked_out_quantity"] for event in events] == [0, 1, 3, 2, 2, 0]


async def test_services_exist_and_refuse_before_any_entry_is_loaded(hass: HomeAssistant) -> None:
    """With no entry, a call raises `ServiceValidationError` (no traceback)."""

    assert await async_setup_component(hass, DOMAIN, {})
    await hass.async_block_till_done()

    assert "item_create" in hass.services.async_services_for_domain(DOMAIN)
    with pytest.raises(ServiceValidationError) as raised:
        await _call(hass, "item_create", {"name": "Torch"})
    assert raised.value.translation_domain == DOMAIN
    assert raised.value.translation_key == "not_loaded"


async def test_a_refused_service_call_reaches_a_german_caller_by_its_key(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """What Developer Tools gets: the key and placeholders, worded from `de.json`."""

    await setup_entry()
    await _call(hass, "item_create", {"name": "Torch"})
    repo = find_runtime(hass).repository
    item_id = _only_item_id(repo)

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {
            "type": "call_service",
            "domain": DOMAIN,
            "service": "item_update",
            "service_data": {"item_id": item_id, "name": "Lamp", "expected_version": 99},
        }
    )
    error = (await client.receive_json())["error"]

    assert error["code"] == "service_validation_error"
    assert error["translation_domain"] == DOMAIN
    assert error["translation_key"] == "version_conflict"
    placeholders = error["translation_placeholders"]
    assert placeholders == {"expected": "99", "actual": "1"}

    german = await translation.async_get_translations(hass, "de", "exceptions", {DOMAIN})
    template = german[f"component.{DOMAIN}.exceptions.version_conflict.message"]
    assert template.format(**placeholders) == (
        "Dieser Gegenstand wurde zwischenzeitlich geändert (erwartete Version 99, aktuell 1). "
        "Lade ihn neu und wiederhole die Änderung."
    )


async def test_service_catalog_agrees_across_registration_yaml_and_strings(
    hass: HomeAssistant, setup_entry
) -> None:
    """Every service and field is declared in `services.yaml` and translated in `strings.json`.

    A gap still works over the API but shows a bare key in the UI. `services.yaml` holds no text (it
    would override every language). Each field needs an `example`, and a field name keeps one
    selector across services.
    """

    await setup_entry()
    package = Path(services_mod.__file__).parent
    registered = hass.services.async_services_for_domain(DOMAIN)
    documented = yaml.safe_load((package / "services.yaml").read_text(encoding="utf-8"))
    translated = json.loads((package / "strings.json").read_text(encoding="utf-8"))["services"]

    assert set(documented) == set(registered), "services.yaml and the registry disagree"
    assert set(translated) == set(registered), "strings.json and the registry disagree"

    selectors: dict[str, tuple[str, object]] = {}
    for service, registration in registered.items():
        accepted = {str(marker) for marker in registration.schema.schema}
        declared = documented[service]["fields"]
        entry = translated[service]

        assert set(documented[service]) == {"fields"}, (
            f"services.yaml's {service} carries text that belongs in strings.json"
        )
        assert set(declared) == accepted, (
            f"services.yaml and the schema disagree about {service}'s fields"
        )
        for field, spec in declared.items():
            assert {"name", "description"}.isdisjoint(spec), (
                f"services.yaml's {service}.{field} carries text that belongs in strings.json"
            )
            assert "example" in spec, f"services.yaml's {service}.{field} shows no example"
            first_service, first = selectors.setdefault(field, (service, spec["selector"]))
            assert spec["selector"] == first, (
                f"{service}.{field} and {first_service}.{field} declare different selectors"
            )

        assert entry.keys() == {"name", "description", "fields"}, service
        assert all(entry[key].strip() for key in ("name", "description")), service
        assert set(entry["fields"]) == accepted, (
            f"strings.json and the schema disagree about {service}'s fields"
        )
        for field, text in entry["fields"].items():
            assert text.keys() == {"name", "description"}, f"{service}.{field}"
            assert all(value.strip() for value in text.values()), f"{service}.{field}"


async def test_a_service_takes_the_fields_the_websocket_command_takes(
    hass: HomeAssistant, setup_entry, ws_connect
) -> None:
    """Containers, links and an undated check-out, under the WebSocket's own field names."""

    await setup_entry()
    ws = await ws_connect()
    box = (await ws.send("haventory/item/create", name="Toolbox"))["result"]
    lamp = (await ws.send("haventory/item/create", name="Lamp"))["result"]

    async def call(service: str, data: dict[str, Any]) -> dict[str, Any]:
        answer = await hass.services.async_call(
            DOMAIN, service, data, blocking=True, return_response=True
        )
        return answer["item"]

    drill = await call(
        "item_create", {"name": "Drill", "container_id": box["id"], "related_ids": [lamp["id"]]}
    )
    assert drill["container_id"] == box["id"]
    assert drill["related_ids"] == [lamp["id"]]

    drill = await call(
        "item_update",
        {"item_id": drill["id"], "container_id": None, "related_remove": [lamp["id"]]},
    )
    assert (drill["container_id"], drill["related_ids"]) == (None, [])
    drill = await call("item_update", {"item_id": drill["id"], "related_add": [lamp["id"]]})
    assert drill["related_ids"] == [lamp["id"]]

    drill = await call("item_move", {"item_id": drill["id"], "container_id": box["id"]})
    assert drill["container_id"] == box["id"]

    drill = await call("item_check_out", {"item_id": drill["id"]})
    assert (drill["checked_out"], drill["due_date"]) == (True, None)


async def test_unquoted_yaml_dates_are_taken_as_dates(setup_entry, call_service) -> None:
    """YAML reads an unquoted ``2030-01-01`` as a date, and nobody quotes it in an automation."""

    await setup_entry()
    created = yaml.safe_load("""
        name: Ladder
        checked_out: true
        due_date: 2030-01-01
        inspection_date: 2031-06-30
        reminders:
          - date: 2030-02-01
        custom_fields:
          bought: 2024-05-06
    """)
    item = (await call_service("item_create", **created))["item"]

    assert (item["due_date"], item["inspection_date"]) == ("2030-01-01", "2031-06-30")
    assert [r["date"] for r in item["reminders"]] == ["2030-02-01"]
    assert item["custom_fields"] == {"bought": "2024-05-06"}

    moved = yaml.safe_load("inspection_date: 2032-01-01")
    item = (await call_service("item_update", item_id=item["id"], **moved))["item"]
    assert item["inspection_date"] == "2032-01-01"


async def test_a_whole_number_may_arrive_as_a_float(setup_entry, call_service) -> None:
    """An `input_number` reads ``3.0``, and a template hands exactly that to the action."""

    await setup_entry()
    monthly = {"date": "2030-02-01", "interval": {"unit": "months", "count": 2.0}}
    item = (
        await call_service(
            "item_create",
            name="Batteries",
            quantity=6.0,
            low_stock_threshold=2.0,
            checkouts=[{"quantity": 1.0}],
            reminders=[monthly],
        )
    )["item"]
    assert (item["quantity"], item["low_stock_threshold"]) == (6, 2)
    assert item["checkouts"][0]["quantity"] == 1
    assert item["reminders"][0]["interval"] == {"unit": "months", "count": 2}

    at = {"item_id": item["id"], "expected_version": float(item["version"])}
    item = (await call_service("item_adjust_quantity", delta=-1.0, **at))["item"]
    assert repr(item["quantity"]) == "5"
    item = (await call_service("item_set_quantity", item_id=item["id"], quantity=9.0))["item"]
    assert repr(item["quantity"]) == "9"

    with pytest.raises(vol.Invalid):
        await call_service("item_set_quantity", item_id=item["id"], quantity=2.5)


async def test_find_says_where_an_item_is(
    hass: HomeAssistant, setup_entry, call_service, add_areas
) -> None:
    """Every kind of place, a partial check-out, and the item named so before the one that only
    mentions it.
    """

    await setup_entry()
    garage = add_areas("Garage")["Garage"]
    shelf = (await call_service("location_create", name="Shelf B", area_id=garage))["location"]
    box = (await call_service("item_create", name="Toolbox", location_id=shelf["id"]))["item"]
    drill = await call_service("item_create", name="Cordless Drill", quantity=2)
    drill_id = drill["item"]["id"]
    await call_service("item_move", item_id=drill_id, container_id=box["id"])
    await call_service("item_check_out", item_id=drill_id, quantity=1)
    await call_service("item_create", name="Bits", description="for the drill", area_id=garage)

    found = await call_service("item_find", query=" DRILL ")

    nowhere = {"location_path": None, "container_path": None, "area": None}
    assert found["total"] == len(found["items"])
    first, second = found["items"]
    assert first == {
        "item_id": drill_id,
        "name": "Cordless Drill",
        "quantity": 2,
        "checked_out_quantity": 1,
        "location_path": "Shelf B",
        "container_path": "Toolbox",
        "area": "Garage",
    }
    assert {key: second[key] for key in ("name", *nowhere)} == {
        **nowhere,
        "name": "Bits",
        "area": "Garage",
    }
    assert await call_service("item_find", query="unicorn") == {"total": 0, "items": []}


async def test_find_limits_the_answer_and_counts_every_match(setup_entry, call_service) -> None:
    await setup_entry()
    for number in range(7):
        await call_service("item_create", name=f"Cable {number}")

    found = await call_service("item_find", query="cable")
    assert (found["total"], [item["name"] for item in found["items"]]) == (
        7,
        [f"Cable {number}" for number in range(5)],
    )
    assert len((await call_service("item_find", query="cable", limit=2.0))["items"]) == 2  # noqa: PLR2004
    for refused in ({"query": "  "}, {}, {"query": "cable", "limit": 0}):
        with pytest.raises(vol.Invalid):
            await call_service("item_find", **refused)
