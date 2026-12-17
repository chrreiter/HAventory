"""JSON import and export over a real WebSocket connection.

Covers a backup restored into an emptied instance, the commands' refusals, the missing-file
caveat of a metadata-only export, and what an import does to attachment files.
"""

from __future__ import annotations

import json
import shutil
from http import HTTPStatus
from typing import Any

import pytest
from aiohttp import FormData
from custom_components.haventory import media
from custom_components.haventory.models import validate_attachment_meta
from custom_components.haventory.repository import Repository
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION
from homeassistant.core import HomeAssistant

PICTURE = {
    "id": "3f0c6d2a-1b4e-4a9c-9f3d-2a7b8c1d0e5f",
    "kind": "picture",
    "filename": "photo.png",
    "mime": "image/png",
    "size": 8,
    "uploaded_at": "2026-08-05T10:00:00Z",
}


def _store_with_a_picture() -> tuple[Repository, str]:
    """A store whose one item names a picture; no file is written."""

    repo = Repository()
    item = repo.create_item({"name": "Drill"})
    repo.add_attachment(item.id, validate_attachment_meta(PICTURE))
    return repo, str(item.id)


async def test_export_then_import_into_emptied_instance(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """Export, empty the instance, import the document, and verify data returns."""

    await setup_entry()
    client = await hass_ws_client(hass)
    quantity = 3

    # Create a location and an item inside it.
    await client.send_json({"id": 1, "type": "haventory/location/create", "name": "Garage"})
    loc = await client.receive_json()
    assert loc["success"] is True, loc
    location_id = loc["result"]["id"]

    await client.send_json(
        {
            "id": 2,
            "type": "haventory/item/create",
            "name": "Hammer",
            "quantity": quantity,
            "location_id": location_id,
            "tags": ["tools"],
        }
    )
    created = await client.receive_json()
    assert created["success"] is True, created
    item_id = created["result"]["id"]

    # Export the full dataset.
    await client.send_json({"id": 3, "type": "haventory/export"})
    exported = await client.receive_json()
    assert exported["success"] is True, exported
    document = exported["result"]
    assert document["schema_version"] == CURRENT_SCHEMA_VERSION
    assert len(document["items"]) == 1
    assert len(document["locations"]) == 1
    # The store leaves the path out, and an export still carries it.
    assert document["items"][0]["location_path"]["display_path"] == "Garage"

    # Empty the instance: delete the item, then its (now empty) location.
    await client.send_json({"id": 4, "type": "haventory/item/delete", "item_id": item_id})
    assert (await client.receive_json())["success"] is True
    await client.send_json(
        {"id": 5, "type": "haventory/location/delete", "location_id": location_id}
    )
    assert (await client.receive_json())["success"] is True

    await client.send_json({"id": 6, "type": "haventory/stats"})
    stats = await client.receive_json()
    assert stats["result"]["items_total"] == 0
    assert stats["result"]["locations_total"] == 0

    # Import the document back into the now-empty instance.
    await client.send_json(
        {"id": 7, "type": "haventory/import/execute", "document": document, "policy": "merge"}
    )
    applied = await client.receive_json()
    assert applied["success"] is True, applied
    assert applied["result"]["applied"] is True
    assert applied["result"]["totals"]["items_total"] == 1

    # The item is reproduced with its original id and fields.
    await client.send_json({"id": 8, "type": "haventory/item/get", "item_id": item_id})
    fetched = await client.receive_json()
    assert fetched["success"] is True, fetched
    assert fetched["result"]["name"] == "Hammer"
    assert fetched["result"]["quantity"] == quantity
    assert fetched["result"]["location_id"] == location_id
    assert fetched["result"]["location_path"]["display_path"] == "Garage"


async def _upload_document(http, content: bytes) -> str:
    form = FormData()
    form.add_field("file", content, filename="backup.json", content_type="application/json")
    response = await http.post("/api/file_upload", data=form)
    assert response.status == HTTPStatus.OK, await response.text()
    return (await response.json())["file_id"]


async def test_a_backup_imports_from_an_upload(
    hass: HomeAssistant, hass_ws_client, hass_client, setup_entry
) -> None:
    """Home Assistant refuses a WebSocket message over 4 MiB, so a backup travels as a file."""

    await setup_entry()
    ws = await hass_ws_client(hass)
    http = await hass_client()
    msg_id = iter(range(1, 100))

    async def send(**msg: Any) -> dict[str, Any]:
        await ws.send_json({"id": next(msg_id), **msg})
        return await ws.receive_json()

    item = (await send(type="haventory/item/create", name="Hammer"))["result"]
    document = (await send(type="haventory/export"))["result"]
    assert (await send(type="haventory/item/delete", item_id=item["id"]))["success"] is True
    content = json.dumps(document).encode()

    preview = await send(
        type="haventory/import/preview", file_id=await _upload_document(http, content)
    )
    assert preview["success"] is True, preview
    assert preview["result"]["counts"]["items"]["add"] == 1

    file_id = await _upload_document(http, content)
    applied = await send(type="haventory/import/execute", file_id=file_id, policy="merge")
    assert applied["success"] is True, applied
    assert (await send(type="haventory/item/get", item_id=item["id"]))["result"]["name"] == "Hammer"

    # The command consumed the upload.
    again = await send(type="haventory/import/preview", file_id=file_id)
    assert again["error"]["translation_key"] == "upload_not_found"

    unreadable = await send(
        type="haventory/import/preview", file_id=await _upload_document(http, b"not json")
    )
    assert unreadable["result"]["valid"] is False
    assert [e["path"] for e in unreadable["result"]["errors"]] == ["document"]

    both = await send(type="haventory/import/preview", document=document, file_id="x")
    assert both["error"]["code"] == "validation_error"
    neither = await send(type="haventory/import/preview")
    assert neither["error"]["code"] == "validation_error"


async def test_import_preview_reports_errors_without_mutating(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """A structurally invalid document is reported, not applied."""

    await setup_entry()
    client = await hass_ws_client(hass)

    bad_document = {
        "haventory_export_version": 1,
        "schema_version": CURRENT_SCHEMA_VERSION,
        "items": [{"id": "not-a-uuid", "name": ""}],
        "locations": [],
    }

    await client.send_json({"id": 1, "type": "haventory/import/preview", "document": bad_document})
    preview = await client.receive_json()
    assert preview["success"] is True, preview
    assert preview["result"]["valid"] is False
    assert preview["result"]["errors"]

    # Executing the same invalid document is a structured validation error.
    await client.send_json({"id": 2, "type": "haventory/import/execute", "document": bad_document})
    executed = await client.receive_json()
    assert executed["success"] is False, executed
    assert executed["error"]["code"] == "validation_error"

    # Nothing was written.
    await client.send_json({"id": 3, "type": "haventory/stats"})
    stats = await client.receive_json()
    assert stats["result"]["items_total"] == 0


async def test_import_preview_name_collision_survives_the_wire(
    hass: HomeAssistant, hass_ws_client, setup_entry
) -> None:
    """The warning entry serializes through the real result envelope.

    ``ws_import_preview`` passes the report to ``websocket_api.result_message``
    unmodified, so only the real command layer proves the payload survives it.
    """

    await setup_entry()
    client = await hass_ws_client(hass)

    await client.send_json({"id": 1, "type": "haventory/item/create", "name": "Hammer"})
    created = await client.receive_json()
    stored_id = created["result"]["id"]

    document = {
        "haventory_export_version": 1,
        "schema_version": CURRENT_SCHEMA_VERSION,
        # A hand-rebuilt "Hammer": the same name under an id this install has
        # never seen, which import adds rather than merges.
        "items": [
            {
                "id": "44444444-4444-4444-8444-444444444444",
                "name": "Hammer",
                "quantity": 1,
                "tags": [],
                "custom_fields": {},
            }
        ],
        "locations": [],
    }

    await client.send_json({"id": 2, "type": "haventory/import/preview", "document": document})
    preview = await client.receive_json()

    assert preview["success"] is True, preview
    # A warning tells; it does not gate.
    assert preview["result"]["valid"] is True
    warnings = preview["result"]["warnings"]
    assert [w["code"] for w in warnings] == ["name_collision"]
    assert warnings[0]["existing_ids"] == [stored_id]
    assert warnings[0]["name"] == "Hammer"

    # And a document with nothing to flag reports the key as an empty list.
    await client.send_json(
        {
            "id": 3,
            "type": "haventory/import/preview",
            "document": {**document, "items": []},
        }
    )
    clean = await client.receive_json()
    assert clean["result"]["warnings"] == []


@pytest.mark.parametrize(
    ("command", "payload", "fragment"),
    [
        ("haventory/export", {"filter": "not-an-object"}, ""),
        ("haventory/export", {"filter": {"search": "hammer"}}, "search"),
        ("haventory/import/preview", {"policy": "bogus"}, ""),
        ("haventory/import/execute", {"policy": "bogus"}, ""),
    ],
)
async def test_a_bad_filter_or_policy_is_refused_and_nothing_is_written(
    setup_entry, ws_connect, command: str, payload: dict[str, Any], fragment: str
) -> None:
    await setup_entry()
    ws = await ws_connect()
    document = {
        "haventory_export_version": 1,
        "schema_version": CURRENT_SCHEMA_VERSION,
        "items": [{"id": "44444444-4444-4444-8444-444444444444", "name": "Screwdriver"}],
        "locations": [],
    }
    if command.startswith("haventory/import"):
        payload = {**payload, "document": document}

    res = await ws.send(command, **payload)

    assert res["success"] is False, res
    assert res["error"]["code"] == "validation_error"
    assert fragment in res["error"]["message"]
    assert (await ws.send("haventory/stats"))["result"]["items_total"] == 0


async def test_import_preview_reports_references_with_no_file_on_this_install(
    setup_entry, ws_connect
) -> None:
    """A JSON export carries metadata and not bytes, so this is a caveat, not an error."""

    repo, _ = _store_with_a_picture()
    await setup_entry(stored=repo)
    ws = await ws_connect()
    document = (await ws.send("haventory/export"))["result"]

    res = await ws.send("haventory/import/preview", document=document, policy="merge")

    assert res["success"] is True, res
    assert res["result"]["attachments"] == {"referenced": 1, "missing": 1}


@pytest.mark.parametrize(
    ("policy", "file_kept", "attachment_ids"),
    [("replace", False, []), ("merge", True, [PICTURE["id"]])],
)
async def test_import_and_an_attachment_file_the_document_does_not_carry(  # noqa: PLR0913, PLR0917 - one fixture per step
    hass: HomeAssistant,
    setup_entry,
    ws_connect,
    policy: str,
    file_kept: bool,
    attachment_ids: list[str],
) -> None:
    """`replace` overwrites an item's attachment list, so the bytes of an entry it drops go too;
    `merge` unions the lists, so nothing is orphaned."""

    repo, item_id = _store_with_a_picture()
    await setup_entry(stored=repo)
    ws = await ws_connect()
    path = media.attachment_path(media.media_root(hass), item_id, PICTURE["id"], "image/png")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n")
    try:
        document = (await ws.send("haventory/export"))["result"]
        document["items"][0]["attachments"] = []
        document["items"][0]["name"] = "Drill (restored)"

        res = await ws.send("haventory/import/execute", document=document, policy=policy)

        assert res["success"] is True, res
        item = (await ws.send("haventory/item/get", item_id=item_id))["result"]
        assert item["name"] == "Drill (restored)"
        assert [a["id"] for a in item["attachments"]] == attachment_ids
        assert path.exists() is file_kept
    finally:
        shutil.rmtree(media.media_root(hass), ignore_errors=True)


def _document(
    *items: dict[str, Any], locations: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    return {
        "haventory_export_version": 1,
        "schema_version": CURRENT_SCHEMA_VERSION,
        "items": list(items),
        "locations": locations or [],
    }


async def test_an_area_travels_in_an_export_and_an_older_file_without_one_imports(
    setup_entry, ws_connect
) -> None:
    """The area is not checked against this install's registry: an export may come from another."""

    await setup_entry()
    ws = await ws_connect()
    floor_id, old_id = (
        "0b9f2f1c-4d0e-4b8e-9d57-1c3b6a5e7a10",
        "5d8a2c4e-9b1f-4e3a-8a6d-7f2c1b9e0d33",
    )
    document = _document(
        {"id": floor_id, "name": "On floor", "area_id": "area_from_elsewhere"},
        {"id": old_id, "name": "Old file row"},
    )

    applied = await ws.send("haventory/import/execute", document=document, policy="replace")
    assert applied["success"] is True, applied

    exported = (await ws.send("haventory/export"))["result"]
    rows = {row["name"]: row for row in exported["items"]}
    assert rows["On floor"]["area_id"] == "area_from_elsewhere"
    assert rows["On floor"]["location_id"] is None
    assert rows["Old file row"]["area_id"] is None
    # Another install's export, replayed, gives the same inventory.
    again = await ws.send("haventory/import/execute", document=exported, policy="replace")
    assert again["success"] is True, again
    assert (await ws.send("haventory/export"))["result"]["items"] == exported["items"]


@pytest.mark.parametrize(
    ("row", "path", "key"),
    [
        pytest.param(
            {"location_id": "9c1d7e52-3a40-4f6b-8c2e-5b7d0a1f4e68", "area_id": "cellar"},
            "items[0].area_id",
            "placement_conflict",
            id="both_set",
        ),
        pytest.param(
            {
                "location_id": "9c1d7e52-3a40-4f6b-8c2e-5b7d0a1f4e68",
                "container_id": "5d8a2c4e-9b1f-4e3a-8a6d-7f2c1b9e0d33",
            },
            "items[0].container_id",
            "placement_conflict",
            id="location_and_container",
        ),
        pytest.param(
            {"area_id": "cellar", "container_id": "5d8a2c4e-9b1f-4e3a-8a6d-7f2c1b9e0d33"},
            "items[0].container_id",
            "placement_conflict",
            id="area_and_container",
        ),
        pytest.param({"area_id": ""}, "items[0].area_id", "area_blank", id="blank"),
        pytest.param({"area_id": 7}, "items[0].area_id", "area_blank", id="not_text"),
    ],
)
async def test_a_document_that_places_an_item_twice_or_badly_is_refused_whole(
    setup_entry, ws_connect, row: dict[str, Any], path: str, key: str
) -> None:
    await setup_entry()
    ws = await ws_connect()
    location = {"id": "9c1d7e52-3a40-4f6b-8c2e-5b7d0a1f4e68", "name": "Shelf"}
    document = _document(
        {"id": "0b9f2f1c-4d0e-4b8e-9d57-1c3b6a5e7a10", "name": "Item", **row},
        locations=[location],
    )

    preview = (await ws.send("haventory/import/preview", document=document))["result"]
    executed = await ws.send("haventory/import/execute", document=document)

    assert preview["valid"] is False
    assert [(e["path"], e["translation_key"]) for e in preview["errors"]] == [(path, key)]
    assert executed["error"]["code"] == "validation_error"
    assert (await ws.send("haventory/stats"))["result"]["items_total"] == 0
