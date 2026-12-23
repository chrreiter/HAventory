"""Attachment files on disk, and the authenticated view that serves them.

Only metadata is stored; bytes live under
``<config>/haventory/attachments/<item_id>/<attachment_id><ext>``.

* A file's type is sniffed from its bytes, never the declared content type.
* Paths are built from stored metadata and re-checked for containment before any read or unlink.
* Filesystem calls block, so they run in the executor.

``?size=thumb`` serves a 256px WebP made on first request. Pillow is optional; without it the
original is served.
"""

from __future__ import annotations

import asyncio
import shutil
from collections.abc import Iterable, Mapping
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import quote

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.helpers.http import KEY_HASS

from .const import (
    ATTACHMENT_MANUAL_MIME_TYPES,
    ATTACHMENT_PICTURE_MIME_TYPES,
    DOMAIN,
    MAX_ATTACHMENT_BYTES,
    MAX_MANUALS_PER_ITEM,
    MAX_PICTURES_PER_ITEM,
    MEDIA_NAME_TOKEN_PARAM,
    MEDIA_SIZE_PARAM,
    MEDIA_SIZE_THUMB,
    MEDIA_SUBDIR,
    MEDIA_URL_TEMPLATE,
    THUMBNAIL_MAX_EDGE,
    THUMBNAIL_QUALITY,
    THUMBNAIL_SUFFIX,
)
from .exceptions import StorageError, ValidationError
from .logs import context_logger
from .models import AttachmentKind, AttachmentMeta, load_attachments
from .runtime import find_runtime

LOGGER = context_logger(__name__)

# Accepted types and the per-item cap, by attachment kind.
MIME_TYPES_BY_KIND: dict[str, tuple[str, ...]] = {
    "picture": ATTACHMENT_PICTURE_MIME_TYPES,
    "manual": ATTACHMENT_MANUAL_MIME_TYPES,
}
MAX_PER_ITEM_BY_KIND: dict[str, int] = {
    "picture": MAX_PICTURES_PER_ITEM,
    "manual": MAX_MANUALS_PER_ITEM,
}

# File extension per accepted type. The stored name is derived from the type, so
# nothing the client sent is ever used to build a filename.
_EXTENSION_BY_MIME: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "application/pdf": ".pdf",
}

# Enough bytes for every signature below: WebP's marker ends at byte 12.
SNIFF_BYTES = 16

# Cap on the served name in the response header, which a client may refuse when oversized.
DISPOSITION_NAME_MAX_CHARS = 200

# Where the thumbnail encode locks and refusals live on `hass.data`.
_THUMBNAIL_STATE_KEY = f"{DOMAIN}_thumbnails"


def sniff_mime(head: bytes) -> str | None:
    """Identify a file from its leading bytes, or ``None``; never from the uploader-chosen name."""

    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    # RIFF containers carry their format at byte 8; only the WEBP one is an image.
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith(b"%PDF-"):
        return "application/pdf"
    return None


def validate_upload(*, kind: str, head: bytes, size: int) -> str:
    """Check an upload against its kind's allow-list and the byte cap; returns the sniffed
    content type.
    """

    allowed = MIME_TYPES_BY_KIND.get(kind)
    if allowed is None:
        raise ValidationError(f"kind must be one of: {', '.join(sorted(MIME_TYPES_BY_KIND))}")
    if size > MAX_ATTACHMENT_BYTES:
        raise ValidationError(
            f"file is {size} bytes, over the {MAX_ATTACHMENT_BYTES}-byte limit for an attachment",
            key="attachment_too_large",
            placeholders={"size": size, "max": MAX_ATTACHMENT_BYTES},
        )
    if size <= 0:
        raise ValidationError("file is empty", key="attachment_empty")
    mime = sniff_mime(head)
    if mime is None or mime not in allowed:
        raise ValidationError(
            f"file content is not one of the accepted types for '{kind}': {', '.join(allowed)}",
            key="attachment_type",
            placeholders={"types": ", ".join(map(_type_name, allowed))},
        )
    return mime


def _type_name(mime: str) -> str:
    """What a person calls the type: ``JPEG`` for ``image/jpeg``."""

    return mime.rpartition("/")[2].upper()


def max_per_item(kind: str) -> int:
    """How many attachments of ``kind`` one item may carry."""

    return MAX_PER_ITEM_BY_KIND.get(kind, MAX_PICTURES_PER_ITEM)


def media_root(hass: HomeAssistant) -> Path:
    """The directory every attachment file lives under, for this install."""

    return Path(hass.config.path(MEDIA_SUBDIR))


def attachment_path(root: Path, item_id: str, attachment_id: str, mime: str) -> Path:
    """Path of one attachment's bytes, refusing anything outside ``root``."""

    extension = _EXTENSION_BY_MIME.get(mime, "")
    resolved_root = root.resolve()
    candidate = (root / item_id / f"{attachment_id}{extension}").resolve()
    if resolved_root not in candidate.parents:
        raise ValidationError("attachment path resolves outside the media root")
    return candidate


def thumbnail_path(root: Path, item_id: str, attachment_id: str) -> Path:
    """Path of a picture's thumbnail. The suffix carries the encoder generation so older tiles
    get swept.
    """

    resolved_root = root.resolve()
    candidate = (root / item_id / f"{attachment_id}{THUMBNAIL_SUFFIX}").resolve()
    if resolved_root not in candidate.parents:
        raise ValidationError("thumbnail path resolves outside the media root")
    return candidate


def _encode_thumbnail_blocking(source: Path, target: Path) -> bool:
    """Write a thumbnail of ``source`` to ``target`` (executor only).

    Returns False instead of raising on any failure, so the original is served. Written atomically.
    """

    try:
        # Here, not at module scope: Pillow is not a requirement in the manifest.
        from PIL import Image, ImageOps  # noqa: PLC0415
    except ImportError:
        return False

    try:
        with Image.open(source) as image:
            if getattr(image, "is_animated", False):
                return False
            # `thumbnail` drops the EXIF orientation tag, so apply it first.
            oriented = ImageOps.exif_transpose(image) or image
            # Keep alpha. Palette images carry transparency in `info`, and premultiplied modes spell
            # the band lowercase.
            bands = set(oriented.getbands())
            has_alpha = not bands.isdisjoint({"A", "a"}) or "transparency" in oriented.info
            oriented = oriented.convert("RGBA" if has_alpha else "RGB")
            oriented.thumbnail((THUMBNAIL_MAX_EDGE, THUMBNAIL_MAX_EDGE))
            target.parent.mkdir(parents=True, exist_ok=True)
            staging = target.with_name(f"{target.name}.part")
            oriented.save(staging, format="WEBP", quality=THUMBNAIL_QUALITY)
            staging.replace(target)
    # Pillow's decoders raise more than OSError (DecompressionBombError, SyntaxError,
    # ValueError), and the docstring promises False for every reason.
    except Exception:
        LOGGER.debug(
            "Serving the original: this picture could not be thumbnailed",
            extra={"op": "attachment_thumbnail", "path": str(source)},
            exc_info=True,
        )
        return False
    return True


def _thumbnail_state(hass: HomeAssistant) -> tuple[dict[str, asyncio.Lock], set[str]]:
    """Per-attachment encode locks and the ones that never decode. In memory only, so gaining
    Pillow takes effect on restart.
    """

    state: dict[str, Any] = hass.data.setdefault(_THUMBNAIL_STATE_KEY, {})
    locks: dict[str, asyncio.Lock] = state.setdefault("locks", {})
    refused: set[str] = state.setdefault("refused", set())
    return locks, refused


async def async_thumbnail(
    hass: HomeAssistant, *, root: Path, item_id: str, meta: AttachmentMeta
) -> Path | None:
    """The row tile for one picture, encoded once; ``None`` means serve the original."""

    if meta.kind != "picture":
        return None
    target = thumbnail_path(root, item_id, str(meta.id))

    locks, refused = _thumbnail_state(hass)
    key = str(target)
    # The check sits inside the lock for the tab that waited on the encode.
    async with locks.setdefault(key, asyncio.Lock()):
        if key in refused:
            return None
        if await hass.async_add_executor_job(target.is_file):
            return target
        source = attachment_path(root, item_id, str(meta.id), meta.mime)
        return await _async_encode_once(hass, source=source, target=target, refused=refused)


async def _async_encode_once(
    hass: HomeAssistant, *, source: Path, target: Path, refused: set[str]
) -> Path | None:
    """Make one tile, under the caller's lock, and remember a refusal."""

    if not await hass.async_add_executor_job(source.is_file):
        # No original either: the view is about to 404 on its own, and
        # remembering this would outlive the missing file being restored.
        return None
    if await hass.async_add_executor_job(_encode_thumbnail_blocking, source, target):
        return target
    refused.add(str(target))
    return None


def _store_blocking(target: Path, source: Path) -> int:
    """Move an uploaded file into place. Blocks — run it in the executor."""

    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(target))
    return target.stat().st_size


def _read_head_blocking(source: Path) -> tuple[bytes, int]:
    """Read the sniffing prefix and the size. Blocks — run it in the executor."""

    size = source.stat().st_size
    with source.open("rb") as handle:
        return handle.read(SNIFF_BYTES), size


def _prune_emptied_blocking(root: Path, directories: Iterable[Path]) -> None:
    """Remove each directory the caller emptied, under ``root`` only (executor only)."""

    resolved_root = root.resolve()
    for directory in directories:
        resolved = directory.resolve()
        if resolved_root not in resolved.parents:
            continue
        try:
            resolved.rmdir()
        except OSError:
            continue


def _delete_blocking(root: Path, targets: Iterable[Path]) -> None:
    """Unlink each present path, then remove directories that empties (executor only)."""

    emptied: set[Path] = set()
    for target in targets:
        emptied.add(target.parent)
        try:
            target.unlink()
        except FileNotFoundError:
            continue
        except OSError:
            LOGGER.warning(
                "Could not remove an attachment file",
                extra={"op": "attachment_delete", "path": str(target)},
                exc_info=True,
            )
    _prune_emptied_blocking(root, emptied)


def _sweep_blocking(
    root: Path, referenced: frozenset[str], held_dirs: frozenset[str] = frozenset()
) -> list[str]:
    """Delete every file under ``root`` no metadata claims (executor only).

    Skips paths resolving outside ``root`` (``rglob`` follows symlinks) and files directly inside
    ``held_dirs``. Only directories the sweep emptied are removed.
    """

    if not root.is_dir():
        return []

    resolved_root = root.resolve()
    removed: list[str] = []
    emptied: set[Path] = set()
    for candidate in root.rglob("*"):
        if not candidate.is_file():
            continue
        resolved = candidate.resolve()
        if resolved_root not in resolved.parents:
            LOGGER.warning(
                "Refusing to sweep a media path resolving outside the media root",
                extra={"op": "attachment_sweep", "path": str(candidate)},
            )
            continue
        if str(resolved) in referenced or str(resolved.parent) in held_dirs:
            continue
        try:
            resolved.unlink()
        except OSError:
            LOGGER.warning(
                "Could not remove an orphaned attachment file",
                extra={"op": "attachment_sweep", "path": str(resolved)},
                exc_info=True,
            )
            continue
        removed.append(str(resolved))
        emptied.add(resolved.parent)
    _prune_emptied_blocking(root, emptied)
    return removed


def _count_files_blocking(root: Path) -> int:
    """How many files sit under ``root``. Blocks — executor only."""

    if not root.is_dir():
        return 0
    return sum(1 for candidate in root.rglob("*") if candidate.is_file())


async def async_report_unswept(hass: HomeAssistant) -> int:
    """Warn about the attachment files a skipped sweep left in place, if any."""

    root = media_root(hass)
    count = await hass.async_add_executor_job(_count_files_blocking, root)
    if count:
        LOGGER.warning(
            "Kept every attachment file: the inventory holds no items, so nothing here "
            "can be told apart from a file whose metadata was lost",
            extra={"op": "attachment_sweep", "files": count},
        )
    return count


def referenced_paths(root: Path, pairs: Iterable[tuple[str, AttachmentMeta]]) -> frozenset[str]:
    """Resolve every (item, attachment) pair to its files; an entry escaping the media root is
    dropped.
    """

    paths: set[str] = set()
    for item_id, meta in pairs:
        try:
            paths.add(str(attachment_path(root, item_id, str(meta.id), meta.mime)))
            if meta.kind == "picture":
                paths.add(str(thumbnail_path(root, item_id, str(meta.id))))
        except ValidationError:  # pragma: no cover - ids come from validated metadata
            LOGGER.warning(
                "Ignoring attachment metadata whose path escapes the media root",
                extra={"op": "attachment_sweep", "item_id": item_id},
            )
    return frozenset(paths)


async def async_consume_upload(
    hass: HomeAssistant,
    *,
    source: Path,
    kind: AttachmentKind,
    item_id: str,
    attachment_id: str,
) -> tuple[str, int]:
    """Validate an uploaded file and move it into place; returns the sniffed mime and size."""

    head, size = await hass.async_add_executor_job(_read_head_blocking, source)
    mime = validate_upload(kind=kind, head=head, size=size)
    target = attachment_path(media_root(hass), item_id, attachment_id, mime)
    try:
        stored_size = await hass.async_add_executor_job(_store_blocking, target, source)
    except OSError as exc:
        # A full disk can leave half the file behind.
        await hass.async_add_executor_job(_delete_blocking, media_root(hass), [target])
        raise StorageError("failed to store the attachment", key="save_failed") from exc
    return mime, stored_size


async def async_delete_attachments(
    hass: HomeAssistant, pairs: Iterable[tuple[str, AttachmentMeta]]
) -> None:
    """Delete the files named by each (item id, attachment) pair, thumbnails included."""

    root = media_root(hass)
    _, refused = _thumbnail_state(hass)
    targets: list[Path] = []
    for item_id, meta in pairs:
        try:
            targets.append(attachment_path(root, item_id, str(meta.id), meta.mime))
            if meta.kind == "picture":
                thumb = thumbnail_path(root, item_id, str(meta.id))
                targets.append(thumb)
                refused.discard(str(thumb))
        except ValidationError:  # pragma: no cover - ids come from validated metadata
            continue
    if targets:
        await hass.async_add_executor_job(_delete_blocking, root, targets)


async def async_delete_item_files(hass: HomeAssistant, items: Iterable[Mapping[str, Any]]) -> None:
    """Delete the attachment files of deleted items. Call after the save succeeded."""

    pairs: list[tuple[str, AttachmentMeta]] = []
    for body in items:
        item_id = str(body.get("id") or "")
        if not item_id:
            continue
        pairs.extend((item_id, meta) for meta in load_attachments(body.get("attachments")))
    if pairs:
        await async_delete_attachments(hass, pairs)


async def async_sweep_orphans(
    hass: HomeAssistant,
    pairs: Iterable[tuple[str, AttachmentMeta]],
    *,
    held_item_ids: Iterable[str] = (),
) -> tuple[str, ...]:
    """Remove unreferenced media files; the directories of ``held_item_ids`` are left whole."""

    root = media_root(hass)
    keep = referenced_paths(root, pairs)
    held = frozenset(str((root / item_id).resolve()) for item_id in held_item_ids)
    removed = tuple(await hass.async_add_executor_job(_sweep_blocking, root, keep, held))
    if removed:
        LOGGER.info(
            "Removed orphaned attachment files",
            extra={"op": "attachment_sweep", "removed": len(removed)},
        )
    return removed


def _content_disposition(meta: AttachmentMeta) -> str:
    """The ``Content-Disposition`` value: ``inline``, with the real name as RFC 5987
    ``filename*`` and a sanitized ASCII ``filename``.
    """

    name = (meta.title.strip() or meta.filename)[:DISPOSITION_NAME_MAX_CHARS]
    ascii_name = "".join(c for c in name if " " <= c <= "~" and c not in '"\\').strip()
    # A title entirely in a non-Latin script leaves nothing printable.
    fallback = ascii_name or str(meta.id)
    return f"inline; filename=\"{fallback}\"; filename*=UTF-8''{quote(name, safe='')}"


def _cache_control(request: web.Request) -> str:
    """How long a client may cache the response; immutable only for URLs carrying the name token,
    since a retitle changes ``Content-Disposition``.
    """

    if request.query.get(MEDIA_NAME_TOKEN_PARAM):
        return "private, max-age=31536000, immutable"
    return "private, no-store"


class HaventoryMediaView(HomeAssistantView):
    """Serve one attachment to an authenticated user (inventory photos are private, unlike
    `/local`).
    """

    url = MEDIA_URL_TEMPLATE
    name = "api:haventory:media"
    requires_auth = True

    async def get(
        self, request: web.Request, item_id: str, attachment_id: str
    ) -> web.StreamResponse:
        """Return the file the two ids name, or 404. ``?size=thumb`` serves the thumbnail; any
        other size is a 400.
        """

        hass = request.app[KEY_HASS]
        size = request.query.get(MEDIA_SIZE_PARAM)
        if size is not None and size != MEDIA_SIZE_THUMB:
            return web.Response(status=HTTPStatus.BAD_REQUEST)

        runtime = find_runtime(hass)
        if runtime is None:
            return web.Response(status=HTTPStatus.SERVICE_UNAVAILABLE)

        meta = runtime.repository.find_attachment(item_id, attachment_id)
        if meta is None:
            return web.Response(status=HTTPStatus.NOT_FOUND)

        root = media_root(hass)
        path = attachment_path(root, item_id, str(meta.id), meta.mime)
        if not await hass.async_add_executor_job(path.is_file):
            # An imported export carries the references but not the bytes.
            return web.Response(status=HTTPStatus.NOT_FOUND)

        mime = meta.mime
        if size == MEDIA_SIZE_THUMB:
            thumb = await async_thumbnail(hass, root=root, item_id=item_id, meta=meta)
            if thumb is not None:
                path, mime = thumb, "image/webp"

        return web.FileResponse(
            path,
            headers={
                # The stored type is the sniffed one; `nosniff` keeps the
                # browser from deciding differently about user-supplied bytes.
                "Content-Type": mime,
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": _cache_control(request),
                # Without this the browser names a saved file after the last
                # path segment, which is the attachment id.
                "Content-Disposition": _content_disposition(meta),
            },
        )
