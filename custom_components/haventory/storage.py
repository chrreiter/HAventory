"""Persistent storage for HAventory: Home Assistant's Store with schema-aware load and save.

The payload is a ``schema_version`` stamp beside one id-keyed map per ``STORE_COLLECTIONS`` entry. A
store stamped newer than this build is refused, never rewritten.
"""

from __future__ import annotations

import time
from collections.abc import Mapping
from copy import deepcopy
from pathlib import Path
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import STORAGE_DIR, Store

from . import migrations
from .const import CORRUPT_BACKUP_STORAGE_KEY
from .exceptions import (
    CorruptSchemaVersionError,
    NotLoadedError,
    SchemaDowngradeError,
    StorageError,
)
from .logs import context_logger
from .models import seed_status_definitions, serialize_status_definition
from .runtime import find_runtime

_LOGGER = context_logger(__name__)

CURRENT_SCHEMA_VERSION: Final[int] = 6

STORAGE_KEY: Final[str] = "haventory_store"

# The refusal reaches the config entry's error state in the UI, so a misplaced
# items dict under ``schema_version`` must not be pasted into it whole.
_MAX_REPORTED_VERSION_CHARS: Final[int] = 60


# Every top-level collection. A save writes exactly `Repository.export_state()`, so a collection
# listed here but not emitted there is erased (pinned by `test_store_write_and_reload_roundtrip`).
STORE_COLLECTIONS: Final[tuple[str, ...]] = ("items", "locations", "statuses")

# The collections `Repository.from_state` walks as maps of rows.
_REQUIRED_COLLECTIONS: Final[tuple[str, ...]] = ("items", "locations")


def _normalized(payload: Mapping[str, Any], *, schema_version: int) -> dict[str, Any]:
    """A one-level copy of ``payload`` with every collection and ``schema_version``; unknown keys
    survive.
    """

    normalized: dict[str, Any] = {"schema_version": schema_version}
    normalized.update({name: {} for name in STORE_COLLECTIONS})
    normalized.update(payload)
    normalized["schema_version"] = schema_version
    return normalized


def _empty_payload() -> dict[str, Any]:
    """A fresh install's payload: the built-in statuses and nothing else."""

    return _normalized(
        {
            "statuses": {
                slug: serialize_status_definition(definition)
                for slug, definition in seed_status_definitions().items()
            }
        },
        schema_version=CURRENT_SCHEMA_VERSION,
    )


def _corrupt_schema_version_error(value: object) -> CorruptSchemaVersionError:
    shown = repr(value)
    if len(shown) > _MAX_REPORTED_VERSION_CHARS:
        shown = shown[: _MAX_REPORTED_VERSION_CHARS - 1] + "…"
    return CorruptSchemaVersionError(
        f"stored data has a corrupt schema_version ({shown}); expected an integer. "
        "HAventory will not guess which schema this data uses. Repair the stored file "
        "or restore a backup, then reload HAventory. The stored data was left unchanged.",
        stored_version=shown,
    )


def read_schema_version(payload: Mapping[str, Any], *, missing: int) -> int:
    """Read ``schema_version``, accepting only a genuine ``int`` (not ``"4"`` or ``True``).
    ``missing`` is the value for an absent key.
    """

    if "schema_version" not in payload:
        return missing
    value = payload["schema_version"]
    if isinstance(value, bool) or not isinstance(value, int):
        raise _corrupt_schema_version_error(value)
    return value


async def async_backup_store(
    hass: HomeAssistant,
    *,
    source_key: str = STORAGE_KEY,
    backup_key: str = CORRUPT_BACKUP_STORAGE_KEY,
) -> bool:
    """Copy the stored payload verbatim to a second key, bypassing `DomainStore` so unreadable
    rows are kept. Returns whether there was one; a failed copy raises.
    """

    source: Store[dict[str, Any]] = Store(hass, DomainStore.HA_STORE_VERSION, source_key)
    raw = await source.async_load()
    if raw is None:
        return False

    backup = CheckedStore(hass, DomainStore.HA_STORE_VERSION, backup_key)
    await backup.async_save(raw)
    _LOGGER.warning(
        "Copied the HAventory store aside before loading it with unreadable rows",
        extra={
            "op": "backup_store",
            "storage_key": source_key,
            "backup_key": backup_key,
        },
    )
    return True


async def async_store_set_aside(hass: HomeAssistant, *, key: str = STORAGE_KEY) -> bool:
    """Whether Home Assistant moved a store file it could not parse to ``<key>.corrupt.<time>``."""

    folder = Path(hass.config.path(STORAGE_DIR))
    return await hass.async_add_executor_job(
        lambda: next(folder.glob(f"{key}.corrupt.*"), None) is not None
    )


async def async_backup_item_ids(
    hass: HomeAssistant, *, backup_key: str = CORRUPT_BACKUP_STORAGE_KEY
) -> frozenset[str]:
    """Every item id the corrupt-store backup holds, by row key or row ``id``. An unreadable
    backup raises.
    """

    backup: Store[dict[str, Any]] = Store(hass, DomainStore.HA_STORE_VERSION, backup_key)
    raw = await backup.async_load()
    if not isinstance(raw, dict):
        return frozenset()
    rows = raw.get("items")
    if not isinstance(rows, dict):
        return frozenset()
    ids = {str(key) for key in rows}
    ids.update(
        row["id"]
        for row in rows.values()
        if isinstance(row, dict) and isinstance(row.get("id"), str)
    )
    return frozenset(ids)


class CheckedStore(Store[dict[str, Any]]):
    """A Store whose save raises when the write failed; Home Assistant's own only logs it."""

    _write_error: Exception | None = None

    async def async_save(self, data: dict[str, Any]) -> None:
        self._write_error = None
        await super().async_save(data)
        if self._write_error is not None:
            raise self._write_error

    async def _async_write_data(self, data: dict[str, Any]) -> None:
        try:
            await super()._async_write_data(data)
        except Exception as exc:
            self._write_error = exc
            raise


class DomainStore:
    """Schema-aware wrapper around Home Assistant's Store, one per config entry."""

    # Always 1, to stay out of HA's own migration mechanism. Public because
    # `async_backup_store` opens the same file under the same version.
    HA_STORE_VERSION: Final[int] = 1

    def __init__(
        self, hass: HomeAssistant, *, key: str = STORAGE_KEY, version: int = CURRENT_SCHEMA_VERSION
    ) -> None:
        self._hass = hass
        self._store = CheckedStore(hass, self.HA_STORE_VERSION, key)
        self._schema_version = version
        self._loaded_older_schema = False

    @property
    def schema_version(self) -> int:
        return self._schema_version

    @property
    def key(self) -> str:
        return self._store.key

    @property
    def loaded_older_schema(self) -> bool:
        """Whether the last ``async_load`` migrated a payload; setup rewrites the file once the
        load is checked.
        """

        return self._loaded_older_schema

    async def async_load(self) -> dict[str, Any]:
        """Load a copy of the persisted dataset, stamped with this build's version."""

        raw = await self._store.async_load()
        if raw is None:
            return _empty_payload()

        data = await self.async_migrate_if_needed(raw)
        # A hand-edited file can hold anything under these keys.
        for name in _REQUIRED_COLLECTIONS:
            if not isinstance(data.get(name), dict):
                raise StorageError(f"storage payload {name} is not a mapping")
        return deepcopy(data)

    async def async_save(self, data: dict[str, Any]) -> None:
        await self._store.async_save(_normalized(data, schema_version=self._schema_version))

    async def async_migrate_if_needed(self, raw: dict[str, Any]) -> dict[str, Any]:
        """Bring ``raw`` to the current schema in memory, never writing.

        Raises ``SchemaDowngradeError`` or ``CorruptSchemaVersionError``, unlogged; setup logs the
        one line.
        """

        if not isinstance(raw, dict):
            _LOGGER.error(
                "Corrupted storage payload: expected dict, got %s",
                type(raw).__name__,
                extra={"op": "migrate", "storage_key": self.key},
            )
            raise StorageError("corrupted storage payload: not a dict")

        self._loaded_older_schema = False
        from_version = read_schema_version(raw, missing=0)
        to_version = self._schema_version
        if from_version > to_version:
            raise SchemaDowngradeError(
                f"stored data uses schema version {from_version}, which is newer than this "
                f"build supports ({to_version}); HAventory will not downgrade it. "
                "Upgrade HAventory to a version that understands this data, or restore a "
                "backup taken with this version. The stored data was left unchanged.",
                stored_version=from_version,
            )

        if from_version == to_version:
            return _normalized(raw, schema_version=to_version)
        self._loaded_older_schema = True
        return _normalized(
            migrations.migrate(raw, from_version=from_version, to_version=to_version),
            schema_version=to_version,
        )


async def async_persist_repo(hass: HomeAssistant) -> None:
    """Persist the repository; the caller holds `write_lock`. Uses `find_runtime` because
    teardown flushes during unload.
    """

    runtime = find_runtime(hass)
    if runtime is None:
        raise NotLoadedError(
            "HAventory runtime not initialized; run integration setup", key="not_loaded"
        )

    start_time = time.monotonic()
    _LOGGER.debug(
        "Persisting repository state",
        extra={"op": "persist_start"},
    )
    payload = runtime.repository.export_state()
    try:
        await runtime.store.async_save(payload)
    except Exception as exc:
        _LOGGER.error(
            "Failed to persist repository",
            extra={
                "op": "persist_failed",
                "elapsed_ms": int((time.monotonic() - start_time) * 1000),
            },
            exc_info=True,
        )
        raise StorageError("failed to persist repository", key="save_failed") from exc
    _LOGGER.debug(
        "Repository persisted successfully",
        extra={
            "op": "persist_complete",
            "elapsed_ms": int((time.monotonic() - start_time) * 1000),
        },
    )


async def async_persist_immediate(hass: HomeAssistant) -> None:
    """Persist with no client waiting, after any in-flight write settles so its failed change is
    never saved.
    """

    _LOGGER.debug(
        "Immediate persist requested",
        extra={"op": "persist_immediate_request"},
    )
    runtime = find_runtime(hass)
    if runtime is None:
        raise NotLoadedError("HAventory runtime not initialized; run integration setup")
    async with runtime.write_lock:
        await async_persist_repo(hass)
