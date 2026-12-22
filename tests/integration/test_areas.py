"""Integration: areas on a real core, `effective_area_id`, and the area filters."""

from __future__ import annotations

from typing import Any

import pytest
from custom_components.haventory.const import DOMAIN
from custom_components.haventory.exceptions import ValidationError
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from pytest_homeassistant_custom_component.common import MockConfigEntry

# Values that name no area; a blank string would otherwise read as no filter at all.
NO_AREA = ["", " ", "\t\n", 5, [], {}, True]


async def test_areas_list_reads_real_registry(hass: HomeAssistant, hass_ws_client) -> None:
    """An area created in the real registry appears in haventory/area/list."""

    area_reg = ar.async_get(hass)
    created = area_reg.async_create("Garage")

    entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    client = await hass_ws_client(hass)
    await client.send_json({"id": 1, "type": "haventory/area/list"})
    resp = await client.receive_json()

    assert resp["success"] is True, resp
    areas = resp["result"]
    by_id = {a["id"]: a["name"] for a in areas}
    assert by_id.get(created.id) == "Garage"


async def _create(ws: Any, type_: str, **payload: Any) -> dict[str, Any]:
    res = await ws.send(type_, **payload)
    assert res["success"] is True, res
    return res["result"]


async def test_location_area_must_be_a_real_registry_area(
    setup_entry, ws_connect, add_areas
) -> None:
    """Home Assistant's registry decides which area a location may name."""

    await setup_entry()
    ws = await ws_connect()
    garage = add_areas("Garage")["Garage"]
    loc = await _create(ws, "haventory/location/create", name="Shed")

    refused = [
        await ws.send("haventory/location/create", name="Bad", area_id="missing"),
        await ws.send("haventory/location/update", location_id=loc["id"], area_id="missing"),
        await ws.send("haventory/location/create", name=""),
    ]
    assert [r["error"]["code"] for r in refused] == ["validation_error"] * len(refused)

    created = await _create(ws, "haventory/location/create", name="Bench", area_id=garage)
    updated = await _create(ws, "haventory/location/update", location_id=loc["id"], area_id=garage)
    assert created["area_id"] == updated["area_id"] == garage


async def test_effective_area_follows_the_tree_without_a_version_bump(
    setup_entry, ws_connect, add_areas
) -> None:
    """The nearest area above an item is its `effective_area_id`, on get and on list."""

    await setup_entry()
    ws = await ws_connect()
    garage_area = add_areas("Garage")["Garage"]
    garage = await _create(ws, "haventory/location/create", name="Garage", area_id=garage_area)
    shelf = await _create(ws, "haventory/location/create", name="Shelf", parent_id=garage["id"])
    bin_ = await _create(ws, "haventory/location/create", name="Bin", parent_id=shelf["id"])
    root = await _create(ws, "haventory/location/create", name="Root")
    child = await _create(ws, "haventory/location/create", name="Child", parent_id=root["id"])
    binned = await _create(ws, "haventory/item/create", name="Bolt", location_id=bin_["id"])
    bare = await _create(ws, "haventory/item/create", name="Nut", location_id=child["id"])

    got = await _create(ws, "haventory/item/get", item_id=binned["id"])
    listed = await _create(ws, "haventory/item/list")
    by_id = {it["id"]: it for it in listed["items"]}
    assert got["effective_area_id"] == by_id[binned["id"]]["effective_area_id"] == garage_area
    assert by_id[bare["id"]]["effective_area_id"] is None

    await _create(ws, "haventory/location/update", location_id=root["id"], area_id=garage_area)

    after = await _create(ws, "haventory/item/get", item_id=bare["id"])
    assert after["effective_area_id"] == garage_area
    assert after["version"] == bare["version"]


async def test_area_filter_agrees_on_item_list_and_subscribe(
    setup_entry, ws_connect, add_areas
) -> None:
    """`item/list` and an `items` subscription narrow to the same area's items."""

    await setup_entry()
    ws = await ws_connect()
    areas = add_areas("Kitchen", "Garage", "Attic")
    kitchen = await _create(
        ws, "haventory/location/create", name="Kitchen", area_id=areas["Kitchen"]
    )
    drawer = await _create(ws, "haventory/location/create", name="Drawer", parent_id=kitchen["id"])
    garage = await _create(ws, "haventory/location/create", name="Garage", area_id=areas["Garage"])
    await _create(ws, "haventory/location/create", name="Attic", area_id=areas["Attic"])

    sub = await ws.subscribe("items", area_id=areas["Kitchen"])
    assert await ws.subscribe("items", area_id=None)

    for name, loc in (
        ("Kitchen widget", drawer),
        ("Garage widget", garage),
        ("Loose item", None),
    ):
        await _create(
            ws, "haventory/item/create", name=name, location_id=loc["id"] if loc else None
        )

    async def names(filter_: dict[str, Any]) -> list[str]:
        page = await _create(ws, "haventory/item/list", filter=filter_)
        return sorted(it["name"] for it in page["items"])

    assert await names({"area_id": areas["Kitchen"]}) == ["Kitchen widget"]
    assert await names({"area_id": None}) == ["Garage widget", "Kitchen widget", "Loose item"]
    assert await names({"area_id": areas["Kitchen"], "q": "widget"}) == ["Kitchen widget"]
    empty = await _create(ws, "haventory/item/list", filter={"area_id": areas["Attic"]})
    assert empty["items"] == []
    assert empty["total"] == 0

    listed_ids = {
        it["id"]
        for it in (await _create(ws, "haventory/item/list", filter={"area_id": areas["Kitchen"]}))[
            "items"
        ]
    }
    streamed_ids = {f["event"]["item"]["id"] for f in ws.event_frames if f["id"] == sub}
    assert streamed_ids == listed_ids
    assert len(listed_ids) == 1


@pytest.mark.parametrize("value", NO_AREA, ids=repr)
async def test_a_degenerate_area_is_refused_on_both_doors(setup_entry, ws_connect, value) -> None:
    """An `area_id` that names no area is a validation error, not an empty or full page."""

    await setup_entry()
    ws = await ws_connect()

    listed = await ws.send("haventory/item/list", filter={"area_id": value})
    opened = await ws.send("haventory/subscribe", topic="items", area_id=value)

    for res in (listed, opened):
        assert res["success"] is False, res
        assert res["error"]["code"] == "validation_error"
        assert "area_id" in res["error"]["message"]


async def _place_world(ws: Any, add_areas: Any) -> dict[str, Any]:
    """A location in the cellar with an item, an item directly in the cellar, and a loose one."""

    areas = add_areas("Cellar", "Attic")
    shelf = await _create(ws, "haventory/location/create", name="Shelf", area_id=areas["Cellar"])
    return {
        "areas": areas,
        "shelf": shelf,
        "located": await _create(
            ws, "haventory/item/create", name="Located", location_id=shelf["id"]
        ),
        "on_floor": await _create(
            ws, "haventory/item/create", name="On floor", area_id=areas["Cellar"]
        ),
        "loose": await _create(ws, "haventory/item/create", name="Loose"),
    }


async def test_an_item_directly_in_an_area_reads_through_that_area(
    setup_entry, ws_connect, add_areas
) -> None:
    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    cellar, on_floor = world["areas"]["Cellar"], world["on_floor"]

    assert (on_floor["area_id"], on_floor["location_id"]) == (cellar, None)
    assert on_floor["effective_area_id"] == cellar
    assert on_floor["location_path"]["display_path"] == ""
    assert world["located"]["area_id"] is None
    assert world["located"]["effective_area_id"] == cellar

    sub = await ws.subscribe("items", area_id=cellar)
    await _create(ws, "haventory/item/move", item_id=world["loose"]["id"], area_id=cellar)
    moved = [f["event"] for f in ws.event_frames if f["id"] == sub]
    assert [(e["action"], e["item"]["name"]) for e in moved] == [("moved", "Loose")]

    listed = await _create(ws, "haventory/item/list", filter={"area_id": cellar})
    assert sorted(it["name"] for it in listed["items"]) == ["Located", "Loose", "On floor"]
    unplaced = await _create(ws, "haventory/item/list", filter={"orphaned_only": True})
    assert unplaced["items"] == []
    stats = await _create(ws, "haventory/stats")
    assert stats["no_location_count"] == 0


async def test_naming_a_location_or_an_area_replaces_the_other_on_every_item_write(
    setup_entry, ws_connect, add_areas
) -> None:
    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    attic, shelf = world["areas"]["Attic"], world["shelf"]["id"]
    item_id = world["on_floor"]["id"]

    in_shelf = await _create(ws, "haventory/item/update", item_id=item_id, location_id=shelf)
    assert (in_shelf["location_id"], in_shelf["area_id"]) == (shelf, None)
    in_attic = await _create(ws, "haventory/item/update", item_id=item_id, area_id=attic)
    assert (in_attic["location_id"], in_attic["area_id"]) == (None, attic)
    # A move names the whole placement: what it leaves out is cleared.
    moved = await _create(ws, "haventory/item/move", item_id=item_id, location_id=shelf)
    assert (moved["location_id"], moved["area_id"]) == (shelf, None)
    nowhere = await _create(ws, "haventory/item/move", item_id=item_id)
    assert (nowhere["location_id"], nowhere["area_id"]) == (None, None)
    # Null on one field leaves the other alone.
    await _create(ws, "haventory/item/update", item_id=item_id, area_id=attic)
    kept = await _create(ws, "haventory/item/update", item_id=item_id, location_id=None)
    assert kept["area_id"] == attic


async def test_a_placement_in_a_location_and_an_area_is_refused_on_every_surface(
    setup_entry, ws_connect, add_areas, call_service
) -> None:
    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    both = {"location_id": world["shelf"]["id"], "area_id": world["areas"]["Attic"]}
    item_id, version = world["on_floor"]["id"], world["on_floor"]["version"]

    wire = [
        await ws.send("haventory/item/create", name="Both", **both),
        await ws.send("haventory/item/update", item_id=item_id, **both),
        await ws.send("haventory/item/move", item_id=item_id, **both),
    ]
    bulk = await ws.send(
        "haventory/item/bulk",
        operations=[
            {"op_id": "u", "kind": "item_update", "payload": {"item_id": item_id, **both}},
            {"op_id": "m", "kind": "item_move", "payload": {"item_id": item_id, **both}},
        ],
    )
    assert [r["error"]["code"] for r in wire] == ["validation_error"] * 3
    assert {r["error"]["translation_key"] for r in wire} == {"placement_conflict"}
    assert [row["error"]["translation_key"] for row in bulk["result"]["results"].values()] == [
        "placement_conflict"
    ] * 2

    for service, data in (
        ("item_create", {"name": "Both", **both}),
        ("item_update", {"item_id": item_id, **both}),
        (
            "item_move",
            {
                "item_id": item_id,
                "location_id": both["location_id"],
                "area_id": both["area_id"],
            },
        ),
    ):
        with pytest.raises(ValidationError) as refusal:
            await call_service(service, **data)
        assert refusal.value.translation_key == "placement_conflict"

    untouched = await _create(ws, "haventory/item/get", item_id=item_id)
    assert (untouched["version"], untouched["area_id"]) == (version, world["areas"]["Cellar"])
    assert (await _create(ws, "haventory/stats"))["items_total"] == 3  # noqa: PLR2004


async def test_an_area_is_checked_only_when_an_item_changes_it(
    hass: HomeAssistant, setup_entry, ws_connect, add_areas, call_service
) -> None:
    """An item whose area was removed stays editable; naming a new unknown area is refused."""

    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    item_id, cellar = world["on_floor"]["id"], world["areas"]["Cellar"]

    unknown = [
        await ws.send("haventory/item/create", name="X", area_id="nowhere"),
        await ws.send("haventory/item/update", item_id=item_id, area_id="nowhere"),
        await ws.send("haventory/item/move", item_id=item_id, area_id="nowhere"),
    ]
    assert [r["error"]["translation_key"] for r in unknown] == ["area_not_found"] * 3
    with pytest.raises(ValidationError):
        await call_service("item_move", item_id=item_id, area_id="nowhere")

    ar.async_get(hass).async_delete(cellar)
    edited = await _create(ws, "haventory/item/update", item_id=item_id, quantity=4, area_id=cellar)
    assert (edited["quantity"], edited["area_id"], edited["effective_area_id"]) == (
        4,
        cellar,
        cellar,
    )
    moved = await _create(ws, "haventory/item/move", item_id=item_id, area_id=cellar)
    assert moved["area_id"] == cellar


async def test_item_writes_leave_every_location_as_it_was(
    setup_entry, ws_connect, add_areas, call_service
) -> None:
    """Placing, moving and deleting items by any door never rewrites the tree or its areas."""

    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    attic = world["areas"]["Attic"]
    ids = [world["located"]["id"], world["on_floor"]["id"], world["loose"]["id"]]
    before = await _create(ws, "haventory/location/list")

    await _create(ws, "haventory/item/create", name="New", area_id=attic)
    await _create(ws, "haventory/item/update", item_id=ids[0], area_id=attic)
    await ws.send(
        "haventory/item/bulk",
        operations=[
            {"op_id": "a", "kind": "item_move", "payload": {"item_id": ids[1], "area_id": attic}},
            {"op_id": "b", "kind": "item_delete", "payload": {"item_id": ids[2]}},
        ],
    )
    await call_service("item_move", item_id=ids[0], location_id=world["shelf"]["id"])
    await call_service("item_update", item_id=ids[1], area_id=world["areas"]["Cellar"])
    await call_service("item_create", name="From service", area_id=attic)
    document = await _create(ws, "haventory/export")
    await _create(ws, "haventory/import/execute", document=document, policy="replace")

    assert await _create(ws, "haventory/location/list") == before


async def test_no_location_edit_changes_an_items_own_area(
    setup_entry, ws_connect, add_areas
) -> None:
    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    shelf, attic = world["shelf"]["id"], world["areas"]["Attic"]
    floor_id = world["on_floor"]["id"]
    on_floor = await _create(ws, "haventory/item/get", item_id=floor_id)

    await _create(ws, "haventory/location/update", location_id=shelf, name="Rack")
    await _create(ws, "haventory/location/update", location_id=shelf, area_id=attic)
    other = await _create(ws, "haventory/location/create", name="Other")
    await _create(ws, "haventory/location/move_subtree", location_id=shelf, parent_id=other["id"])
    await _create(ws, "haventory/item/delete", item_id=world["located"]["id"])
    await _create(ws, "haventory/location/delete", location_id=shelf)

    assert await _create(ws, "haventory/item/get", item_id=floor_id) == on_floor


async def test_area_item_counts_list_each_area_that_holds_an_item_directly(
    hass: HomeAssistant, setup_entry, ws_connect, add_areas
) -> None:
    """Counts skip items in locations and empty areas, and list an area Home Assistant lost."""

    await setup_entry()
    ws = await ws_connect()
    world = await _place_world(ws, add_areas)
    cellar, attic = world["areas"]["Cellar"], world["areas"]["Attic"]
    await _create(ws, "haventory/item/create", name="Gone", area_id=cellar)
    await _create(ws, "haventory/item/create", name="Boxes", area_id=attic)
    area_registry = ar.async_get(hass)
    removed = area_registry.async_create("Removed")
    await _create(ws, "haventory/item/move", item_id=world["loose"]["id"], area_id=removed.id)
    area_registry.async_delete(removed.id)

    whole = await _create(ws, "haventory/area/item_counts")
    assert whole == sorted(whole, key=lambda e: e["area_id"])
    assert {e["area_id"]: e["direct_item_count"] for e in whole} == {
        cellar: 2,
        attic: 1,
        removed.id: 1,
    }
    assert all("matching_direct_count" not in e for e in whole)

    filtered = await _create(ws, "haventory/area/item_counts", filter={"q": "gone"})
    assert {e["area_id"]: e["matching_direct_count"] for e in filtered} == {
        cellar: 1,
        attic: 0,
        removed.id: 0,
    }
    refused = await ws.send("haventory/area/item_counts", filter={"bogus": 1})
    assert refused["error"]["code"] == "validation_error"


async def test_a_search_finds_what_is_in_an_area_by_its_name(
    hass: HomeAssistant, setup_entry, ws_connect, add_areas
) -> None:
    """The name is Home Assistant's, so a rename there counts at once."""

    await setup_entry()
    ws = await ws_connect()
    area_id = add_areas("Küche")["Küche"]
    cupboard = await _create(ws, "haventory/location/create", name="Cupboard", area_id=area_id)
    await _create(ws, "haventory/item/create", name="Plate", location_id=cupboard["id"])
    box = await _create(ws, "haventory/item/create", name="Box", area_id=area_id)
    await _create(ws, "haventory/item/create", name="Fork", container_id=box["id"])
    await _create(ws, "haventory/item/create", name="Kitchen paper")

    async def found(q: str) -> list[str]:
        by_name = {"field": "name", "order": "asc"}
        page = await _create(ws, "haventory/item/list", filter={"q": q}, sort=by_name)
        return [item["name"] for item in page["items"]]

    assert await found("kuche") == ["Box", "Fork", "Plate"]
    assert await found("kuche fork") == ["Fork"]

    ar.async_get(hass).async_update(area_id, name="Kitchen")
    assert await found("kuche") == []
    assert await found("kitchen") == ["Box", "Fork", "Kitchen paper", "Plate"]
