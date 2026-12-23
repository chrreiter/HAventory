"""Integration: attachment upload, commands and serving on a real core.

Sniffing and containment are tabled without Home Assistant in `tests/test_media.py`; this covers the
transport, the view and the setup sweep.
"""

from __future__ import annotations

import asyncio
import errno
import hashlib
import io
import logging
import os
import shutil
import threading
from http import HTTPStatus
from pathlib import Path
from urllib.parse import unquote

import pytest
from aiohttp import FormData
from custom_components.haventory import media
from custom_components.haventory.const import (
    CORRUPT_BACKUP_STORAGE_KEY,
    DOMAIN,
    MEDIA_NAME_TOKEN_PARAM,
    MEDIA_SUBDIR,
    THUMBNAIL_MAX_EDGE,
)
from custom_components.haventory.runtime import find_runtime
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION, STORAGE_KEY
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import STORAGE_DIR
from PIL import Image, ImageDraw
from pytest_homeassistant_custom_component.typing import ClientSessionGenerator

from record_helpers import stored_payload

# A real, if minimal, PNG: an 8x8 greyscale image. The backend sniffs the
# leading bytes, so the signature has to be genuine.
PNG_BYTES = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000080000000808000000"
    "00e6a2a4b0000000114944415408d76360604000000400010001a5f3"
    "0f9e0000000049454e44ae426082"
)

# A minimal but genuine PDF: the backend sniffs the leading %PDF- marker, so a
# file that merely claimed the type would be refused.
PDF_BYTES = (
    b"%PDF-1.4\n"
    b"1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n"
    b"trailer<</Root 1 0 R>>\n"
    b"%%EOF\n"
)


async def _upload(client, content: bytes = PNG_BYTES, filename: str = "drill.png") -> str:
    """POST bytes to core's file_upload and return the handle.

    Multipart with field `file` and a filename, as `file_upload` requires. Declared
    `application/octet-stream` so only sniffing can produce the recorded type.
    """

    form = FormData()
    form.add_field("file", content, filename=filename, content_type="application/octet-stream")
    response = await client.post("/api/file_upload", data=form)
    assert response.status == HTTPStatus.OK, await response.text()
    return (await response.json())["file_id"]


def _rfc5987_filename(disposition: str) -> str:
    """Decode the ``filename*=UTF-8''…`` half of a Content-Disposition value."""

    marker = "filename*=UTF-8''"
    assert marker in disposition, disposition
    return unquote(disposition.split(marker, 1)[1])


@pytest.fixture
def upload_teardowns(monkeypatch) -> list[tuple[int, Path]]:
    """Record every temp-directory teardown as (thread id, directory).

    HA's blocking-call detector is disabled under unittest, so the thread is recorded directly.
    """

    calls: list[tuple[int, Path]] = []
    real_rmtree = shutil.rmtree

    def _record(path, *args, **kwargs):
        calls.append((threading.get_ident(), Path(path)))
        return real_rmtree(path, *args, **kwargs)

    monkeypatch.setattr(shutil, "rmtree", _record)
    return calls


# The picture `_photograph` builds, and how far the tile's aspect ratio may sit
# from it once both edges have been rounded to whole pixels.
PHOTO_SIZE = (1200, 800)
ASPECT_TOLERANCE = 0.01

# WebP keeps alpha losslessly, so an opaque pixel stays opaque; the lossy colour only needs to stay
# red, not black.
OPAQUE_ALPHA = 255
RED_FLOOR = 200
OTHER_CHANNEL_CEILING = 80


def _photograph(size: tuple[int, int] = PHOTO_SIZE) -> bytes:
    """A real PNG of a phone photo's shape, built so the tile's size and dimensions can be
    checked.
    """

    # Seeded noise: the encoder's worst case, so the asserted ratio is not an artifact of a tiny
    # fixture.
    wanted = size[0] * size[1] * 3
    raw = bytearray()
    digest = b"haventory"
    while len(raw) < wanted:
        digest = hashlib.sha256(digest).digest()
        raw += digest
    buffer = io.BytesIO()
    Image.frombytes("RGB", size, bytes(raw[:wanted])).save(buffer, format="PNG")
    return buffer.getvalue()


def _transparent_logo(size: tuple[int, int] = (600, 600)) -> bytes:
    """A PNG with a transparent background and one opaque shape."""

    picture = Image.new("RGBA", size, (0, 0, 0, 0))
    inset = (size[0] // 4, size[1] // 4)
    ImageDraw.Draw(picture).ellipse(
        (inset[0], inset[1], size[0] - inset[0], size[1] - inset[1]),
        fill=(255, 0, 0, 255),
    )
    buffer = io.BytesIO()
    picture.save(buffer, format="PNG")
    return buffer.getvalue()


def _palette_sprite() -> bytes:
    """A palette PNG whose transparency is an index, not a band."""

    picture = Image.new("P", (300, 300), 1)
    picture.paste(0, (100, 100, 200, 200))
    picture.putpalette([255, 0, 0] + [0, 0, 255] * 255)
    buffer = io.BytesIO()
    picture.save(buffer, format="PNG", transparency=1)
    return buffer.getvalue()


def _jpeg(size: tuple[int, int], orientation: int | None = None) -> bytes:
    """A JPEG photo, optionally tagged with an EXIF orientation."""

    picture = Image.new("RGB", size, (12, 120, 200))
    exif = picture.getexif()
    if orientation is not None:
        exif[274] = orientation
    buffer = io.BytesIO()
    picture.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


@pytest.fixture
def encodes(monkeypatch) -> list[Path]:
    """Record each thumbnail encode target while the real encoder runs."""

    calls: list[Path] = []
    real = media._encode_thumbnail_blocking

    def counting(source: Path, target: Path) -> bool:
        calls.append(target)
        return real(source, target)

    monkeypatch.setattr(media, "_encode_thumbnail_blocking", counting)
    return calls


def _picture_row(item_id: str, attachment_id: str) -> dict:
    """A stored item carrying one picture, as the store holds it."""

    return {
        "id": item_id,
        "name": "Drill",
        "attachments": [
            {
                "id": attachment_id,
                "kind": "picture",
                "filename": "drill.png",
                "mime": "image/png",
                "size": len(PNG_BYTES),
                "uploaded_at": "2026-08-01T09:00:00Z",
                "title": "",
                "order": 0,
            }
        ],
    }


def _seed_one_picture(hass_storage: dict, item_id: str, attachment_id: str) -> None:
    hass_storage[STORAGE_KEY] = stored_payload(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {item_id: _picture_row(item_id, attachment_id)},
            "locations": {},
        }
    )


STALE_VERSION = 99
MISSING_ID = "11111111-1111-4111-8111-111111111111"


async def _add(ws, client, item_id: str, **extra) -> dict:
    """Upload a picture and attach it, returning the whole answer."""

    file_id = await _upload(client)
    return await ws.send("haventory/item/attachment/add", item_id=item_id, file_id=file_id, **extra)


async def _create_item(ws_client, name: str = "Drill") -> dict:
    await ws_client.send_json({"id": 1, "type": "haventory/item/create", "name": name})
    result = await ws_client.receive_json()
    assert result["success"] is True, result
    return result["result"]


async def _attach(
    ws,
    client,
    item: dict,
    *,
    file: tuple[bytes, str] = (PNG_BYTES, "drill.png"),
    kind: str = "picture",
) -> dict:
    """Upload one file and hang it on `item`, returning the attachment."""

    content, filename = file
    file_id = await _upload(client, content=content, filename=filename)
    await ws.send_json(
        {
            "id": 90,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
            "filename": filename,
            "kind": kind,
        }
    )
    added = await ws.receive_json()
    assert added["success"] is True, added
    return added["result"]["attachments"][-1]


async def test_a_real_png_round_trips_through_upload_and_the_view(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    setup_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Upload, attach, then GET the same bytes back with an image content type."""

    await setup_entry()
    # A first boot with no files says nothing about a sweep.
    assert not [r for r in caplog.records if "op=attachment_sweep" in r.getMessage()]
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(client)
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
            "filename": "drill.png",
        }
    )
    added = await ws.receive_json()
    assert added["success"] is True, added
    attachment = added["result"]["attachments"][0]
    # The stored type is the sniffed one, not what the multipart part declared.
    assert attachment["mime"] == "image/png"
    assert attachment["size"] == len(PNG_BYTES)
    # Attaching a file is an item edit, unlike the derived location path.
    assert added["result"]["version"] == item["version"] + 1

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    served = await client.get(url)
    assert served.status == HTTPStatus.OK
    assert served.headers["Content-Type"].startswith("image/png")
    # The bytes are user-supplied, so the browser must not decide otherwise.
    assert served.headers["X-Content-Type-Options"] == "nosniff"
    # Without a disposition the browser saves the file under the last path
    # segment, which is the attachment id. `inline` keeps the click opening it.
    disposition = served.headers["Content-Disposition"]
    assert disposition.startswith("inline;")
    assert 'filename="drill.png"' in disposition
    assert await served.read() == PNG_BYTES


async def test_size_thumb_serves_a_real_webp_tile_and_writes_it_once(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    setup_entry,
    encodes: list[Path],
) -> None:
    """The whole `?size=thumb` path against the real encoder (Pillow ships with Home Assistant)."""

    photo = _photograph()
    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item, file=(photo, "shelf.png"))

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    # Two tabs opening the same page must not both decode the same file.
    served, other = await asyncio.gather(
        client.get(f"{url}?size=thumb"), client.get(f"{url}?size=thumb")
    )
    assert served.status == other.status == HTTPStatus.OK
    tile = await served.read()
    assert await other.read() == tile
    assert len(encodes) == 1

    # A tile, not the picture: WebP whatever the original was, capped on its
    # longest edge, and a fraction of the bytes the full picture costs.
    assert served.headers["Content-Type"] == "image/webp"
    assert tile[:4] == b"RIFF" and tile[8:12] == b"WEBP"
    assert len(tile) < len(photo) / 4
    with Image.open(io.BytesIO(tile)) as decoded:
        assert decoded.format == "WEBP"
        assert max(decoded.size) == THUMBNAIL_MAX_EDGE
        # 1200x800 down to 256 on its longest edge, keeping the aspect ratio within a pixel.
        wide, high = decoded.size
        assert abs(wide / high - PHOTO_SIZE[0] / PHOTO_SIZE[1]) < ASPECT_TOLERANCE

    root = Path(hass.config.path(MEDIA_SUBDIR))
    on_disk = media.thumbnail_path(root, item["id"], attachment["id"])
    assert on_disk.is_file()
    assert on_disk.read_bytes() == tile
    # Written beside the original, which is still there and still itself.
    assert on_disk.parent.name == item["id"]
    original = await client.get(url)
    assert await original.read() == photo
    assert original.headers["Content-Type"].startswith("image/png")

    # Served from the file the first request wrote, not encoded again.
    mtime = on_disk.stat().st_mtime_ns
    again = await client.get(f"{url}?size=thumb")
    assert await again.read() == tile
    assert on_disk.stat().st_mtime_ns == mtime
    assert len(encodes) == 1

    # Nothing is left behind mid-encode: the staging name never survives.
    assert not list(on_disk.parent.glob("*.part"))

    # Removing the picture takes the tile, and the directory with the last file.
    await ws.send_json(
        {
            "id": 91,
            "type": "haventory/item/attachment/remove",
            "item_id": item["id"],
            "attachment_id": attachment["id"],
        }
    )
    assert (await ws.receive_json())["success"] is True
    assert not media.attachment_path(root, item["id"], attachment["id"], "image/png").exists()
    assert not on_disk.exists()
    assert not on_disk.parent.exists()
    assert media.media_root(hass).is_dir()


@pytest.mark.parametrize(
    ("source", "mode", "tile_size", "red"),
    [
        pytest.param(_transparent_logo(), "RGBA", None, True, id="rgba_logo"),
        pytest.param(_palette_sprite(), "RGBA", None, False, id="palette_transparency"),
        pytest.param(_jpeg((300, 300)), "RGB", (THUMBNAIL_MAX_EDGE,) * 2, False, id="jpeg_photo"),
        pytest.param(
            _jpeg((400, 200), orientation=6),
            "RGB",
            (THUMBNAIL_MAX_EDGE // 2, THUMBNAIL_MAX_EDGE),
            False,
            id="exif_rotated_jpeg",
        ),
    ],
)
async def test_a_tile_keeps_the_channels_and_orientation_of_its_picture(  # noqa: PLR0913, PLR0917 - fixtures plus one parameter per expectation
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    setup_entry,
    source: bytes,
    mode: str,
    tile_size: tuple[int, int] | None,
    red: bool,
) -> None:
    """A transparent picture keeps alpha, a photo gains none, and an EXIF-tagged one comes out
    upright.
    """

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item, file=(source, "picture.img"))

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    served = await client.get(f"{url}?size=thumb")
    assert served.status == HTTPStatus.OK
    assert served.headers["Content-Type"] == "image/webp"

    with Image.open(io.BytesIO(await served.read())) as tile:
        assert tile.mode == mode
        if tile_size is None:
            assert max(tile.size) == THUMBNAIL_MAX_EDGE
        else:
            assert tile.size == tile_size
        if mode == "RGBA":
            # What was fully transparent still is.
            assert tile.getpixel((0, 0))[3] == 0
            centre = tile.getpixel((tile.width // 2, tile.height // 2))
            assert centre[3] == OPAQUE_ALPHA
            if red:
                assert centre[0] > RED_FLOOR
                assert max(centre[1], centre[2]) < OTHER_CHANNEL_CEILING

    # The original is untouched, which is the picture the opened item shows.
    assert await (await client.get(url)).read() == source


async def test_a_picture_the_decoder_refuses_serves_the_original(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    setup_entry,
    encodes: list[Path],
) -> None:
    """An undecodable PNG serves the original, and the refusal is remembered."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item)

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}?size=thumb"
    for _ in range(2):
        served = await client.get(url)
        assert served.status == HTTPStatus.OK
        assert served.headers["Content-Type"] == "image/png"
        assert await served.read() == PNG_BYTES
    assert len(encodes) == 1
    root = Path(hass.config.path(MEDIA_SUBDIR))
    assert not media.thumbnail_path(root, item["id"], attachment["id"]).exists()


async def test_an_unknown_size_is_refused_rather_than_generated(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """One accepted value: the parameter selects a derived form, it does not let
    a caller ask the server to render whatever size it likes."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item)

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    for size in ("2048", "large", "THUMB", ""):
        refused = await client.get(f"{url}?size={size}")
        assert refused.status == HTTPStatus.BAD_REQUEST, size


async def test_a_manual_asked_for_as_a_thumbnail_serves_the_pdf(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """Fail open: there is no tile of a PDF, and the answer is the document."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item, file=(PDF_BYTES, "manual.pdf"), kind="manual")

    served = await client.get(f"/api/haventory/media/{item['id']}/{attachment['id']}?size=thumb")

    assert served.status == HTTPStatus.OK
    assert served.headers["Content-Type"] == "application/pdf"
    assert await served.read() == PDF_BYTES


async def test_the_upload_handle_is_consumed_off_the_event_loop(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    upload_teardowns: list[tuple[int, Path]],
    setup_entry,
) -> None:
    """The temp directory teardown runs on a worker thread, never the loop."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    file_id = await _upload(client)

    loop_thread = threading.get_ident()
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
        }
    )
    added = await ws.receive_json()

    assert added["success"] is True, added
    assert len(upload_teardowns) == 1
    torn_down_on, temp_dir = upload_teardowns[0]
    assert torn_down_on != loop_thread
    assert not temp_dir.exists()


async def test_a_consumed_handle_cannot_be_used_again(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """The upload is consumed by the command, so a second call is a 404 telling the card to
    re-upload.
    """

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    file_id = await _upload(client)

    add = {
        "type": "haventory/item/attachment/add",
        "item_id": item["id"],
        "file_id": file_id,
    }
    await ws.send_json({"id": 2, **add})
    assert (await ws.receive_json())["success"] is True

    await ws.send_json({"id": 3, **add})
    refused = await ws.receive_json()

    assert refused["success"] is False
    assert refused["error"]["code"] == "not_found"
    assert refused["error"]["message"] == "uploaded file not found; upload it again"


async def test_the_media_view_refuses_an_unauthenticated_request(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_client_no_auth: ClientSessionGenerator,
    hass_ws_client,
    setup_entry,
) -> None:
    """An inventory photo is as private as the inventory it belongs to."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(client)
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
        }
    )
    added = await ws.receive_json()
    attachment = added["result"]["attachments"][0]

    anonymous = await hass_client_no_auth()
    refused = await anonymous.get(f"/api/haventory/media/{item['id']}/{attachment['id']}")

    assert refused.status == HTTPStatus.UNAUTHORIZED


async def test_an_id_no_metadata_claims_is_a_404(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """The handler resolves files from stored metadata, never from the URL."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    for owner in (item["id"], MISSING_ID):
        missing = await client.get(f"/api/haventory/media/{owner}/{MISSING_ID}")
        assert missing.status == HTTPStatus.NOT_FOUND, owner


async def test_a_non_image_is_refused_and_leaves_nothing_behind(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_ws_client,
    upload_teardowns: list[tuple[int, Path]],
    setup_entry,
) -> None:
    """SVG carries script and the view serves it from the Home Assistant origin."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(
        client, b'<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', "drawing.svg"
    )
    loop_thread = threading.get_ident()
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
        }
    )
    refused = await ws.receive_json()

    assert refused["success"] is False
    assert refused["error"]["code"] == "validation_error"
    assert find_runtime(hass).repository.get_item(item["id"]).attachments == ()
    # Refused bytes are torn down on the same terms as accepted ones: off the
    # loop, and gone by the time the caller is told no.
    assert len(upload_teardowns) == 1
    torn_down_on, temp_dir = upload_teardowns[0]
    assert torn_down_on != loop_thread
    assert not temp_dir.exists()


async def test_an_upload_the_disk_has_no_room_for_is_a_storage_error_and_leaves_no_file(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    ws_connect,
    setup_entry,
    monkeypatch,
) -> None:
    """A copy that fails halfway answers like any other failed save."""

    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()
    item = (await ws.send("haventory/item/create", name="Drill"))["result"]

    def _run_out_of_space(source: str, target: str) -> None:
        Path(target).write_bytes(PNG_BYTES[:8])
        raise OSError(errno.ENOSPC, "No space left on device")

    with monkeypatch.context() as patched:
        patched.setattr(media.shutil, "move", _run_out_of_space)
        refused = await _add(ws, client, item["id"])

    assert refused["error"]["code"] == "storage_error"
    assert refused["error"]["translation_key"] == "save_failed"
    assert not (media.media_root(hass) / item["id"]).exists()

    stored = await _add(ws, client, item["id"])
    assert len(stored["result"]["attachments"]) == 1


async def test_attachment_lifecycle_versions_announces_and_frees_files(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, ws_connect, setup_entry
) -> None:
    """Add, reorder, retitle and remove each bump the item's version and say so."""

    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()
    await ws.subscribe("items")
    item = (await ws.send("haventory/item/create", name="Drill"))["result"]
    ws.event_frames.clear()

    version = item["version"]
    for _ in range(2):
        added = (await _add(ws, client, item["id"]))["result"]
        assert added["version"] == version + 1
        version = added["version"]
    assert [e["action"] for e in ws.events("items")] == ["updated", "updated"]
    first, second = added["attachments"]

    reordered = await ws.send(
        "haventory/item/attachment/reorder",
        item_id=item["id"],
        kind="picture",
        attachment_ids=[second["id"], first["id"]],
    )
    ordered = sorted(reordered["result"]["attachments"], key=lambda a: a["order"])
    assert [a["id"] for a in ordered] == [second["id"], first["id"]]

    retitled = await ws.send(
        "haventory/item/attachment/update",
        item_id=item["id"],
        attachment_id=first["id"],
        title="Warranty",
    )
    assert retitled["result"]["version"] == reordered["result"]["version"] + 1

    removed = await ws.send(
        "haventory/item/attachment/remove", item_id=item["id"], attachment_id=first["id"]
    )
    assert removed["result"]["version"] == retitled["result"]["version"] + 1
    assert [a["id"] for a in removed["result"]["attachments"]] == [second["id"]]
    root = media.media_root(hass)
    assert not media.attachment_path(root, item["id"], first["id"], first["mime"]).exists()
    assert media.attachment_path(root, item["id"], second["id"], second["mime"]).is_file()


async def test_attachment_refusals(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, ws_connect, setup_entry
) -> None:
    """Each refusal names its reason, and a stale add keeps the upload for a retry."""

    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()
    item = (await ws.send("haventory/item/create", name="Drill"))["result"]
    item_id = item["id"]

    file_id = await _upload(client)
    stale = await ws.send(
        "haventory/item/attachment/add",
        item_id=item_id,
        file_id=file_id,
        expected_version=STALE_VERSION,
    )
    assert stale["error"]["code"] == "conflict"
    retry = await ws.send("haventory/item/attachment/add", item_id=item_id, file_id=file_id)
    assert retry["success"] is True
    first = retry["result"]["attachments"][0]
    await _add(ws, client, item_id)

    refusals = [
        ("add", {"item_id": MISSING_ID, "file_id": await _upload(client)}, "not_found"),
        ("remove", {"item_id": item_id, "attachment_id": MISSING_ID}, "not_found"),
        (
            "update",
            {
                "item_id": item_id,
                "attachment_id": first["id"],
                "title": "x",
                "expected_version": STALE_VERSION,
            },
            "conflict",
        ),
        (
            "reorder",
            {"item_id": item_id, "kind": "picture", "attachment_ids": [first["id"]]},
            "conflict",
        ),
    ]
    for command, payload, code in refusals:
        res = await ws.send(f"haventory/item/attachment/{command}", **payload)
        assert res["error"]["code"] == code, command


async def test_deleting_the_item_deletes_its_files(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(client)
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
        }
    )
    added = await ws.receive_json()
    attachment = added["result"]["attachments"][0]
    path = media.attachment_path(
        media.media_root(hass), item["id"], attachment["id"], attachment["mime"]
    )
    assert path.is_file()

    await ws.send_json({"id": 3, "type": "haventory/item/delete", "item_id": item["id"]})
    deleted = await ws.receive_json()
    assert deleted["success"] is True, deleted

    assert not path.exists()
    # The file was the last one in it, so the item's directory goes too.
    assert not path.parent.exists()
    assert media.media_root(hass).is_dir()


async def test_bulk_delete_frees_files_only_after_a_write_that_lands(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    ws_connect,
    setup_entry,
    fail_next_save,
) -> None:
    """A failed save leaves every file; a refused row keeps its own."""

    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()
    items = [(await ws.send("haventory/item/create", name=n))["result"] for n in ("Drill", "Saw")]
    paths = []
    for item in items:
        att = (await _add(ws, client, item["id"]))["result"]["attachments"][0]
        paths.append(
            media.attachment_path(media.media_root(hass), item["id"], att["id"], att["mime"])
        )
    batch = [
        {"op_id": "a", "kind": "item_delete", "payload": {"item_id": items[0]["id"]}},
        {
            "op_id": "b",
            "kind": "item_delete",
            "payload": {"item_id": items[1]["id"], "expected_version": STALE_VERSION},
        },
    ]

    fail_next_save()
    failed = await ws.send("haventory/item/bulk", operations=batch)

    assert failed["error"]["code"] == "storage_error"
    assert all(path.is_file() for path in paths)

    results = (await ws.send("haventory/item/bulk", operations=batch))["result"]["results"]

    assert results["a"]["success"] is True
    assert results["b"]["error"]["code"] == "conflict"
    assert not paths[0].exists()
    assert paths[1].is_file()
    kept = await ws.send("haventory/item/get", item_id=items[1]["id"])
    assert len(kept["result"]["attachments"]) == 1


async def test_the_item_delete_service_deletes_the_item_files(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """The service is dispatched through Home Assistant's service registry."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)
    attachment = await _attach(ws, client, item)
    path = media.attachment_path(
        media.media_root(hass), item["id"], attachment["id"], attachment["mime"]
    )
    assert path.is_file()

    await hass.services.async_call(DOMAIN, "item_delete", {"item_id": item["id"]}, blocking=True)
    await hass.async_block_till_done()

    assert not path.exists()


#: Rows the corrupt-store backup holds, named three ways: a non-uuid key, a key differing from the
#: row's `id`, and a row with no body.
BACKUP_ROWS = {
    "not-a-uuid": {"id": "not-a-uuid", "name": "Broken"},
    "keyed": {"id": "named-inside", "name": "Moved"},
    "no-body": None,
}
BACKUP_HELD_DIRS = ("not-a-uuid", "keyed", "named-inside", "no-body")


def _backup_file(data: object, *, version: int = 1) -> dict:
    """The corrupt-store backup as `hass_storage` holds it."""

    return {"version": version, "key": CORRUPT_BACKUP_STORAGE_KEY, "data": data}


@pytest.mark.parametrize(
    ("backup", "kept"),
    [
        pytest.param(
            _backup_file(
                {"schema_version": CURRENT_SCHEMA_VERSION, "items": BACKUP_ROWS, "locations": {}}
            ),
            True,
            id="rows_of_every_shape",
        ),
        pytest.param(None, False, id="no_backup"),
        pytest.param(_backup_file({"items": ["not", "a", "mapping"]}), False, id="items_is_a_list"),
        pytest.param(_backup_file(["not a dict"]), False, id="not_a_dict"),
        # A file the store cannot read at all (here, one a newer Home Assistant
        # wrote) says nothing about which items it holds, so the sweep is skipped.
        pytest.param(_backup_file({"items": {}}, version=99), True, id="unreadable"),
    ],
)
async def test_setup_keeps_the_files_of_every_item_the_backup_holds_a_row_for(
    hass: HomeAssistant, hass_storage: dict, setup_entry, backup: object, kept: bool
) -> None:
    """The rows the build refused are the point: their files are what a restore needs."""

    item_id = "5c4b3a29-1d0e-4f8a-9b7c-6d5e4f3a2b1c"
    hass_storage[STORAGE_KEY] = stored_payload(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {item_id: {"id": item_id, "name": "Drill"}},
            "locations": {},
        }
    )
    if backup is not None:
        hass_storage[CORRUPT_BACKUP_STORAGE_KEY] = backup
    files = [media.media_root(hass) / name / "some-attachment.png" for name in BACKUP_HELD_DIRS]
    for path in files:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(PNG_BYTES)

    await setup_entry()

    assert [path.exists() for path in files] == [kept] * len(files)


async def test_setup_keeps_every_file_when_the_store_holds_no_items(
    hass: HomeAssistant, hass_storage: dict, setup_entry, caplog: pytest.LogCaptureFixture
) -> None:
    """With no items stored, no file can be told apart from one whose metadata was lost."""

    hass_storage[STORAGE_KEY] = stored_payload(
        {"schema_version": CURRENT_SCHEMA_VERSION, "items": {}, "locations": {}}
    )
    root = Path(hass.config.path(MEDIA_SUBDIR))
    stranded = root / "some-item" / "some-attachment.png"
    stranded.parent.mkdir(parents=True, exist_ok=True)
    stranded.write_bytes(PNG_BYTES)

    await setup_entry()

    assert stranded.read_bytes() == PNG_BYTES
    kept = [r for r in caplog.records if "op=attachment_sweep" in r.getMessage()]
    assert [r.levelname for r in kept] == ["WARNING"]
    assert "files=1" in kept[0].getMessage()


async def test_setup_keeps_every_file_while_a_damaged_store_lies_aside(
    hass: HomeAssistant, hass_storage: dict, setup_entry
) -> None:
    """Home Assistant moves a cut-off store away and HAventory starts empty; the first new item
    must not cost the old ones their photos.
    """

    item_id = "5c4b3a29-1d0e-4f8a-9b7c-6d5e4f3a2b1c"
    hass_storage[STORAGE_KEY] = stored_payload(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            "items": {item_id: {"id": item_id, "name": "First new item"}},
            "locations": {},
        }
    )
    aside = Path(hass.config.path(STORAGE_DIR, f"{STORAGE_KEY}.corrupt.2026-12-22T20:49:23+00:00"))
    aside.parent.mkdir(parents=True, exist_ok=True)
    await hass.async_add_executor_job(aside.write_bytes, b'{"data": {"items"')
    photo = media.media_root(hass) / "an-old-item" / "some-attachment.png"
    photo.parent.mkdir(parents=True, exist_ok=True)
    photo.write_bytes(PNG_BYTES)

    await setup_entry()

    assert photo.read_bytes() == PNG_BYTES


async def test_a_pdf_round_trips_as_a_manual_and_can_be_retitled(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """Document attachments: kind, sniffed type and title, with the served name following the
    title.
    """

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws, "Dishwasher")

    file_id = await _upload(client, PDF_BYTES, "scan_0142.pdf")
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
            "kind": "manual",
            "filename": "scan_0142.pdf",
        }
    )
    added = await ws.receive_json()
    assert added["success"] is True, added
    attachment = added["result"]["attachments"][0]
    assert attachment["kind"] == "manual"
    assert attachment["mime"] == "application/pdf"
    # Untitled on arrival: the card falls back to the filename until asked.
    assert attachment["title"] == ""
    assert attachment["order"] == 0

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    untitled = await client.get(url)
    assert _rfc5987_filename(untitled.headers["Content-Disposition"]) == "scan_0142.pdf"

    await ws.send_json(
        {
            "id": 3,
            "type": "haventory/item/attachment/update",
            "item_id": item["id"],
            "attachment_id": attachment["id"],
            "title": "Dishwasher manual (EN)",
        }
    )
    retitled = await ws.receive_json()
    assert retitled["success"] is True, retitled
    assert retitled["result"]["attachments"][0]["title"] == "Dishwasher manual (EN)"
    # The filename is what the bytes arrived as and is never rewritten.
    assert retitled["result"]["attachments"][0]["filename"] == "scan_0142.pdf"

    served = await client.get(url)
    assert served.status == HTTPStatus.OK
    assert served.headers["Content-Type"].startswith("application/pdf")
    disposition = served.headers["Content-Disposition"]
    assert disposition.startswith("inline;")
    assert _rfc5987_filename(disposition) == "Dishwasher manual (EN)"
    assert await served.read() == PDF_BYTES


async def test_only_a_name_versioned_url_may_be_cached(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """A retitle changes the served name for an unchanged URL, so only the name-token URL may be
    cached long.
    """

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(client, PDF_BYTES, "scan_0142.pdf")
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
            "filename": "scan_0142.pdf",
            "kind": "manual",
        }
    )
    added = await ws.receive_json()
    assert added["success"] is True, added
    attachment = added["result"]["attachments"][0]

    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"
    plain = await client.get(url)
    assert plain.status == HTTPStatus.OK
    assert plain.headers["Cache-Control"] == "private, no-store"

    versioned = await client.get(f"{url}?{MEDIA_NAME_TOKEN_PARAM}=abc123")
    assert versioned.status == HTTPStatus.OK
    assert "immutable" in versioned.headers["Cache-Control"]
    # The token is a cache key, never a lookup: the file it names is the one the
    # two path segments name, whatever the token says.
    assert await versioned.read() == PDF_BYTES


async def test_a_pdf_is_refused_as_a_picture(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, hass_ws_client, setup_entry
) -> None:
    """The allow-list is per kind, so the picture strip cannot fill with PDFs."""

    await setup_entry()
    client = await hass_client()
    ws = await hass_ws_client(hass)
    item = await _create_item(ws)

    file_id = await _upload(client, PDF_BYTES, "manual.pdf")
    await ws.send_json(
        {
            "id": 2,
            "type": "haventory/item/attachment/add",
            "item_id": item["id"],
            "file_id": file_id,
            "kind": "picture",
        }
    )
    refused = await ws.receive_json()

    assert refused["success"] is False
    assert refused["error"]["code"] == "validation_error"
    assert find_runtime(hass).repository.get_item(item["id"]).attachments == ()


async def test_setup_sweeps_what_no_metadata_names_and_nothing_else(  # noqa: PLR0913, PLR0917 - one fixture per hazard
    hass: HomeAssistant,
    hass_storage: dict,
    setup_entry,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """One media root holding every case the sweep has to get right."""

    item_id = "5c4b3a29-1d0e-4f8a-9b7c-6d5e4f3a2b1c"
    attachment_id = "11111111-1111-4111-8111-111111111111"
    _seed_one_picture(hass_storage, item_id, attachment_id)
    root = media.media_root(hass)
    original = media.attachment_path(root, item_id, attachment_id, "image/png")
    tile = media.thumbnail_path(root, item_id, attachment_id)
    orphan = original.parent / "00000000-0000-4000-8000-000000000000.png"
    # Generation 1's tile name, which an install running 0.7.0 has on disk.
    old_dir = root / "22222222-2222-4222-8222-222222222222"
    old_tile = old_dir / "44444444-4444-4444-8444-444444444444.thumb.webp"
    loose = root / "loose.png"
    stuck_dir = root / "33333333-3333-4333-8333-333333333333"
    stuck = stuck_dir / "stuck.png"
    outside = tmp_path / "elsewhere"
    precious = outside / "not-ours.png"
    for path in (original, tile, orphan, old_tile, stuck, precious):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(PNG_BYTES)
    loose.write_bytes(PNG_BYTES)
    # `rglob` follows a symlinked directory, so containment is re-checked per file.
    os.symlink(outside, root / "linked")
    stuck_resolved = stuck.resolve()
    real_unlink = Path.unlink

    def _unlink(self: Path, *args: object, **kwargs: object) -> None:
        if self == stuck_resolved:
            raise PermissionError("read-only")
        real_unlink(self, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(Path, "unlink", _unlink)
    caplog.set_level(logging.WARNING)

    await setup_entry()

    assert original.is_file()
    assert tile.is_file()
    assert not orphan.exists()
    assert not old_dir.exists()
    assert not loose.exists()
    assert root.is_dir()
    assert precious.is_file()
    # One file that will not go does not stop the rest, or the setup.
    assert stuck.is_file()
    assert "Could not remove an orphaned attachment file" in caplog.text


async def test_a_picture_whose_file_is_gone_is_a_404_and_can_still_be_removed(
    hass: HomeAssistant,
    hass_storage: dict,
    hass_client: ClientSessionGenerator,
    ws_connect,
    setup_entry,
) -> None:
    """A restored backup can hold metadata whose files did not come with it."""

    item_id = "5c4b3a29-1d0e-4f8a-9b7c-6d5e4f3a2b1c"
    attachment_id = "11111111-1111-4111-8111-111111111111"
    _seed_one_picture(hass_storage, item_id, attachment_id)
    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()

    url = f"/api/haventory/media/{item_id}/{attachment_id}"
    assert (await client.get(url)).status == HTTPStatus.NOT_FOUND
    assert (await client.get(f"{url}?size=thumb")).status == HTTPStatus.NOT_FOUND

    removed = await ws.send(
        "haventory/item/attachment/remove", item_id=item_id, attachment_id=attachment_id
    )
    assert removed["success"] is True, removed
    assert removed["result"]["attachments"] == []


# (title, the quoted fallback or None to skip). "<id>" stands for the attachment id, the fallback
# for a title with nothing printable.
DISPOSITION_ROWS = [
    ("Dishwasher manual", "Dishwasher manual"),
    ("   ", "scan_0142.pdf"),
    ("Spülmaschine - Anleitung (DE)", "Splmaschine - Anleitung (DE)"),
    ("説明書", "<id>"),
    ('evil"; filename="owned.exe', None),
    ("line\r\nX-Injected: yes", None),
    ("back\\slash", None),
]


async def test_the_served_name_follows_the_title_and_cannot_break_the_header(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, ws_connect, setup_entry
) -> None:
    await setup_entry()
    client = await hass_client()
    ws = await ws_connect()
    item = (await ws.send("haventory/item/create", name="Dishwasher"))["result"]
    file_id = await _upload(client, PDF_BYTES, "scan_0142.pdf")
    added = await ws.send(
        "haventory/item/attachment/add",
        item_id=item["id"],
        file_id=file_id,
        kind="manual",
        filename="scan_0142.pdf",
    )
    attachment = added["result"]["attachments"][0]
    url = f"/api/haventory/media/{item['id']}/{attachment['id']}"

    for title, quoted_expected in DISPOSITION_ROWS:
        updated = await ws.send(
            "haventory/item/attachment/update",
            item_id=item["id"],
            attachment_id=attachment["id"],
            title=title,
        )
        assert updated["success"] is True, (title, updated)
        value = (await client.get(url)).headers["Content-Disposition"]

        assert value.startswith("inline;")
        assert "\r" not in value
        assert "\n" not in value
        _, quoted = value.split('filename="', 1)
        quoted_name, rest = quoted.split('"', 1)
        assert '"' not in quoted_name
        assert "\\" not in quoted_name
        # Nothing after the quoted name opens a parameter, or a header, of its own.
        assert '"' not in rest
        if quoted_expected is not None:
            assert quoted_name == quoted_expected.replace("<id>", attachment["id"])
        # The real name always travels in the RFC 5987 half.
        assert _rfc5987_filename(value) == (title.strip() or "scan_0142.pdf")

    # Without a client-sent name the command stores the attachment id; the
    # header cuts a name no longer than it allows to the limit.
    for sent, shown in ((None, "<id>"), ("x" * 500, "x" * media.DISPOSITION_NAME_MAX_CHARS)):
        extra = {} if sent is None else {"filename": sent}
        file_id = await _upload(client, PDF_BYTES, "scan.pdf")
        plain = (
            await ws.send(
                "haventory/item/attachment/add",
                item_id=item["id"],
                file_id=file_id,
                kind="manual",
                **extra,
            )
        )["result"]["attachments"][-1]
        served = await client.get(f"/api/haventory/media/{item['id']}/{plain['id']}")
        assert (
            f'filename="{shown.replace("<id>", plain["id"])}"'
            in served.headers["Content-Disposition"]
        )
