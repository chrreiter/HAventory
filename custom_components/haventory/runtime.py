"""What a loaded config entry owns, and how modules reach it.

`loaded_runtime` refuses unless the entry is `LOADED` and is the client-facing lookup.
`find_runtime` only asks whether a runtime exists; teardown runs while the entry is not loaded, so
the final flush and teardown broadcasts must use it.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, TypedDict

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant

from .const import DOMAIN
from .exceptions import NotLoadedError
from .repository import Repository

if TYPE_CHECKING:
    from homeassistant.components.websocket_api import ActiveConnection
    from homeassistant.helpers.storage import Store

    # Imported for typing only: `storage.py` reads the runtime, so a module-scope
    # import here would be a cycle.
    from .storage import DomainStore


class Subscription(TypedDict, total=False):
    """One open `haventory/subscribe`; here because typing it in `subscriptions.py` is a cycle."""

    topic: str
    location_id: str | None
    location_ids: list[str]
    area_id: str | None
    include_subtree: bool
    inspection_overdue_only: bool


@dataclass(slots=True)
class TodoBridgeState:
    """The shopping-list bridge's state; its `Store` is a second file beside the inventory's."""

    entity_id: str = ""
    links: dict[str, dict[str, str]] = field(default_factory=dict)
    store: Store[dict[str, Any]] | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


@dataclass(slots=True)
class HAventoryRuntime:
    """Everything setup builds and unload gives up, in one typed place."""

    store: DomainStore
    repository: Repository
    card_title: str
    quick_filters: list[str] | None
    # Held from a write's first change until its save settles, so saves run one at a time and never
    # during an undo.
    write_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    subscriptions: dict[ActiveConnection, dict[int, Subscription]] = field(default_factory=dict)
    # Which items were low when the last mutation was announced. Seeded at setup
    # so a restart re-announces nothing, and diffed after every mutation.
    low_stock_ids: frozenset[str] = frozenset()
    todo: TodoBridgeState = field(default_factory=TodoBridgeState)


type HAventoryConfigEntry = ConfigEntry[HAventoryRuntime]


def find_entry(hass: HomeAssistant) -> HAventoryConfigEntry | None:
    """The one config entry, in whatever state it is in."""

    entries = hass.config_entries.async_entries(DOMAIN)
    return entries[0] if entries else None


def find_runtime(hass: HomeAssistant) -> HAventoryRuntime | None:
    """The runtime if one exists, whatever state its entry is in (see the module docstring)."""

    entry = find_entry(hass)
    if entry is None:
        return None
    # Home Assistant deletes `runtime_data` once an unload returns, so plain
    # attribute access raises on an entry that was ever unloaded.
    runtime = getattr(entry, "runtime_data", None)
    return runtime if isinstance(runtime, HAventoryRuntime) else None


def loaded_runtime(hass: HomeAssistant) -> HAventoryRuntime:
    """The runtime of a `LOADED` entry, or `NotLoadedError` (surfaced as `storage_error`)."""

    entry = find_entry(hass)
    if entry is None:
        raise NotLoadedError("no HAventory config entry; add the integration", key="not_loaded")
    if entry.state is not ConfigEntryState.LOADED:
        raise NotLoadedError(
            "HAventory config entry is not loaded; run integration setup", key="not_loaded"
        )
    # Setup assigns it before it returns, and Home Assistant marks the entry
    # `LOADED` only once setup has returned.
    return entry.runtime_data
