"""Integration: related items and items inside other items, through the WebSocket API.

A write reaches every item it changed: a link is saved on the other item, which
gets an ``updated`` event and an ``haventory_item_changed``; an item that only
moved with its container gets a ``moved`` event on the items topic and no bus
event, as with a location move. Imports and exports keep both relations.
"""

from __future__ import annotations

from typing import Any

from custom_components.haventory import media
from custom_components.haventory.const import EVENT_ITEM_CHANGED
from pytest_homeassistant_custom_component.common import async_capture_events


async def _ok(ws, type_: str, **payload: Any) -> dict[str, Any]:
    res = await ws.send(type_, **payload)
    assert res["success"] is True, res
    return res["result"]


def _item_events(ws) -> list[tuple[str, str]]:
    return [
        (f["event"]["action"], f["event"]["item"]["name"])
        for f in ws.event_frames
        if f["event"].get("topic") == "items"
    ]


async def test_a_link_reaches_the_other_item_as_a_saved_edit(hass, setup_entry, ws_connect):
    await setup_entry()
    ws = await ws_connect()
    vacuum = await _ok(ws, "haventory/item/create", name="Vacuum")
    await ws.subscribe("items")
    changed = async_capture_events(hass, EVENT_ITEM_CHANGED)

    bags = await _ok(ws, "haventory/item/create", name="Bags", related_ids=[vacuum["id"]])
    await hass.async_block_till_done()

    assert bags["related_ids"] == [vacuum["id"]]
    assert _item_events(ws) == [("created", "Bags"), ("updated", "Vacuum")]
    assert [(e.data["action"], e.data["name"]) for e in changed] == [
        ("created", "Bags"),
        ("updated", "Vacuum"),
    ]
    stored = await _ok(ws, "haventory/item/get", item_id=vacuum["id"])
    assert stored["related_ids"] == [bags["id"]]
    assert stored["version"] == vacuum["version"] + 1


async def test_moving_a_box_reaches_lists_filtered_on_either_place(hass, setup_entry, ws_connect):
    await setup_entry()
    ws = await ws_connect()
    garage = await _ok(ws, "haventory/location/create", name="Garage")
    van = await _ok(ws, "haventory/location/create", name="Van")
    box = await _ok(ws, "haventory/item/create", name="Toolbox", location_id=garage["id"])
    meter = await _ok(ws, "haventory/item/create", name="Meter", container_id=box["id"])
    assert meter["container_path"] == [{"id": box["id"], "name": "Toolbox"}]
    assert meter["location_path"]["display_path"] == "Garage"
    assert (await _ok(ws, "haventory/item/get", item_id=box["id"]))["content_count"] == 1
    # Direct, not subtree: the contained item sits where its box does.
    await ws.subscribe("items", location_id=van["id"], include_subtree=False)
    changed = async_capture_events(hass, EVENT_ITEM_CHANGED)

    await _ok(ws, "haventory/item/move", item_id=box["id"], location_id=van["id"])
    await hass.async_block_till_done()

    assert _item_events(ws) == [("moved", "Toolbox"), ("moved", "Meter")]
    assert [e.data["name"] for e in changed] == ["Toolbox"]
    moved = await _ok(ws, "haventory/item/get", item_id=meter["id"])
    assert moved["location_path"]["display_path"] == "Van"
    assert moved["version"] == meter["version"]
    listed = await _ok(ws, "haventory/item/list", filter={"container_id": box["id"]})
    assert [it["name"] for it in listed["items"]] == ["Meter"]


async def test_a_box_is_deleted_only_with_its_contents_released(hass, setup_entry, ws_connect):
    await setup_entry()
    ws = await ws_connect()
    garage = await _ok(ws, "haventory/location/create", name="Garage")
    box = await _ok(ws, "haventory/item/create", name="Toolbox", location_id=garage["id"])
    meter = await _ok(ws, "haventory/item/create", name="Meter", container_id=box["id"])

    refused = await ws.send("haventory/item/delete", item_id=box["id"])
    assert refused["success"] is False
    assert refused["error"]["translation_key"] == "item_has_contents", refused

    await ws.subscribe("items")
    await _ok(ws, "haventory/item/delete", item_id=box["id"], contents="release")

    assert _item_events(ws) == [("deleted", "Toolbox"), ("moved", "Meter")]
    released = await _ok(ws, "haventory/item/get", item_id=meter["id"])
    assert (released["location_id"], released["container_id"]) == (garage["id"], None)


async def test_a_box_deleted_with_its_contents_frees_their_files_and_fires_for_each(
    hass, setup_entry, ws_connect, monkeypatch
):
    freed: list[str] = []

    async def record(_hass, items):
        freed.extend(it["name"] for it in items)

    monkeypatch.setattr(media, "async_delete_item_files", record)
    await setup_entry()
    ws = await ws_connect()
    box = await _ok(ws, "haventory/item/create", name="Toolbox")
    case = await _ok(ws, "haventory/item/create", name="Case", container_id=box["id"])
    await _ok(ws, "haventory/item/create", name="Crimper", container_id=case["id"])
    changed = async_capture_events(hass, EVENT_ITEM_CHANGED)

    await _ok(ws, "haventory/item/delete", item_id=box["id"], contents="delete")
    await hass.async_block_till_done()

    assert sorted(freed) == ["Case", "Crimper", "Toolbox"]
    assert sorted(e.data["name"] for e in changed if e.data["action"] == "deleted") == [
        "Case",
        "Crimper",
        "Toolbox",
    ]
    listed = await _ok(ws, "haventory/item/list")
    assert listed["items"] == []


async def test_the_services_move_into_a_box_and_release_its_contents(
    hass, setup_entry, ws_connect, call_service
):
    await setup_entry()
    ws = await ws_connect()
    box = await _ok(ws, "haventory/item/create", name="Toolbox")
    meter = await _ok(ws, "haventory/item/create", name="Meter")

    await call_service("item_move", item_id=meter["id"], new_container_id=box["id"])
    assert (await _ok(ws, "haventory/item/get", item_id=meter["id"]))["container_id"] == box["id"]

    await call_service("item_delete", item_id=box["id"], contents="release")
    assert (await _ok(ws, "haventory/item/get", item_id=meter["id"]))["container_id"] is None


async def test_a_filtered_export_carries_the_boxes_and_imports_back(hass, setup_entry, ws_connect):
    await setup_entry()
    ws = await ws_connect()
    garage = await _ok(ws, "haventory/location/create", name="Garage")
    box = await _ok(ws, "haventory/item/create", name="Toolbox", location_id=garage["id"])
    meter = await _ok(
        ws, "haventory/item/create", name="Meter", container_id=box["id"], related_ids=[box["id"]]
    )

    document = await _ok(ws, "haventory/export", filter={"q": "meter"})
    assert sorted(it["name"] for it in document["items"]) == ["Meter", "Toolbox"]
    assert [loc["name"] for loc in document["locations"]] == ["Garage"]

    await _ok(ws, "haventory/item/delete", item_id=meter["id"])
    await _ok(ws, "haventory/item/delete", item_id=box["id"])
    report = await _ok(ws, "haventory/import/execute", document=document, policy="merge")
    assert report["applied"] is True, report

    restored = await _ok(ws, "haventory/item/get", item_id=meter["id"])
    assert restored["container_id"] == box["id"]
    assert restored["related_ids"] == [box["id"]]
    assert restored["location_path"]["display_path"] == "Garage"


async def test_a_box_hears_its_count_change_without_a_bus_event(hass, setup_entry, ws_connect):
    await setup_entry()
    ws = await ws_connect()
    box = await _ok(ws, "haventory/item/create", name="Toolbox")
    await ws.subscribe("items")
    changed = async_capture_events(hass, EVENT_ITEM_CHANGED)

    meter = await _ok(ws, "haventory/item/create", name="Meter", container_id=box["id"])
    await _ok(ws, "haventory/item/move", item_id=meter["id"])
    await hass.async_block_till_done()

    counts = [
        f["event"]["item"]["content_count"]
        for f in ws.event_frames
        if f["event"].get("topic") == "items" and f["event"]["item"]["id"] == box["id"]
    ]
    assert counts == [1, 0]
    assert [e.data["name"] for e in changed] == ["Meter", "Meter"]
    assert (await _ok(ws, "haventory/item/get", item_id=box["id"]))["version"] == box["version"]
