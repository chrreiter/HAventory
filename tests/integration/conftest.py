"""Fixtures for integration tests on a real ``hass``. Each is a factory, so a test can arrange state
first:

* ``setup_entry`` loads the entry, optionally over a seeded store.
* ``ws_connect`` opens a WebSocket; ``send`` returns the result, event frames are kept on the
  client.
* ``call_service`` calls a ``haventory.*`` service and returns its response.
* ``fail_next_save`` makes the next store write fail, optionally held open.
* ``add_areas`` creates areas in Home Assistant's registry.
"""

from __future__ import annotations

import asyncio
import tempfile
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any
from unittest.mock import patch

import pytest
from custom_components.haventory.const import DOMAIN
from custom_components.haventory.repository import Repository
from custom_components.haventory.storage import STORAGE_KEY
from homeassistant.core import SupportsResponse
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.storage import Store
from homeassistant.util.file import WriteError
from pytest_homeassistant_custom_component.common import CLIENT_ID, MockConfigEntry

from record_helpers import stored_payload

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Iterator
    from pathlib import Path

    from homeassistant.core import HomeAssistant, ServiceResponse

    SetupEntry = Callable[..., Awaitable[MockConfigEntry]]


@pytest.fixture(autouse=True)
def _auto_enable_custom_integrations(enable_custom_integrations):
    """Let Home Assistant load ``custom_components/haventory`` in every test here."""

    yield


@pytest.fixture
def hass_config_dir(hass_tmp_config_dir: str) -> str:
    """A config directory per test, so attachment files never leak into another test's sweep."""
    return hass_tmp_config_dir


@pytest.fixture
def setup_entry(hass: HomeAssistant, hass_storage: dict[str, Any]) -> SetupEntry:
    """Set up the integration through ``hass.config_entries``, as Home Assistant does.

    ``stored`` seeds the store first. A factory, since many tests arrange storage, patches or
    listeners before setup.
    """

    async def _setup(
        options: dict | None = None, *, stored: Repository | Mapping[str, Any] | None = None
    ) -> MockConfigEntry:
        if stored is not None:
            hass_storage[STORAGE_KEY] = stored_payload(stored)
        entry = MockConfigEntry(domain=DOMAIN, data={}, title="HAventory", options=options or {})
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        return entry

    return _setup


class WsClient:
    """One WebSocket connection, speaking as a card does.

    Ids are assigned here (HA requires them to increase). A command's events arrive before its
    answer, so they are in ``event_frames`` when ``send`` returns.
    """

    def __init__(self, socket: Any) -> None:
        self.socket = socket
        self.event_frames: list[dict[str, Any]] = []
        self._last_id = 0

    async def send(self, type_: str, **payload: Any) -> dict[str, Any]:
        """Send one command and return its whole result envelope."""

        self._last_id += 1
        msg_id = self._last_id
        await self.socket.send_json({"id": msg_id, "type": type_, **payload})
        while True:
            frame = await self.socket.receive_json()
            if frame.get("type") == "event":
                self.event_frames.append(frame)
            elif frame.get("id") == msg_id:
                return frame
            else:
                raise AssertionError(f"{type_} (id {msg_id}) was answered by {frame}")

    async def subscribe(self, topic: str, **payload: Any) -> int:
        """Open one subscription, assert it was accepted, and return its id."""

        result = await self.send("haventory/subscribe", topic=topic, **payload)
        assert result["success"] is True, result
        return int(result["id"])

    async def drain(self) -> None:
        """Collect every queued event, using a ping's answer as an ordering barrier."""

        result = await self.send("haventory/ping")
        assert result["success"] is True, result

    def events(self, topic: str | None = None) -> list[dict[str, Any]]:
        """The ``event`` payloads received so far, oldest first."""

        return [
            frame["event"]
            for frame in self.event_frames
            if topic is None or frame["event"].get("topic") == topic
        ]


@pytest.fixture
def ws_connect(
    hass: HomeAssistant, hass_ws_client: Any, hass_admin_user: Any
) -> Callable[[], Awaitable[WsClient]]:
    """Open a WebSocket; call after ``setup_entry``, since starting the HTTP app stops view
    registration. The token is minted now, under any frozen clock.
    """

    async def _connect() -> WsClient:
        refresh_token = await hass.auth.async_create_refresh_token(hass_admin_user, CLIENT_ID)
        token = hass.auth.async_create_access_token(refresh_token)
        return WsClient(await hass_ws_client(hass, token))

    return _connect


@pytest.fixture
def call_service(hass: HomeAssistant) -> Callable[..., Awaitable[ServiceResponse]]:
    """Call ``haventory.<service>`` and return its response (``None`` if it has none). A refusal
    raises.
    """

    async def _call(service: str, **data: Any) -> ServiceResponse:
        responds = hass.services.supports_response(DOMAIN, service) is not SupportsResponse.NONE
        return await hass.services.async_call(
            DOMAIN, service, data, blocking=True, return_response=responds
        )

    return _call


@pytest.fixture
def fail_next_save(hass_storage: dict[str, Any]) -> Iterator[Callable[..., None]]:
    """Make the next write of ``key`` fail like a full disk; call again to fail more.

    Patches the write below ``Store.async_save``, because ``Store`` logs a failed write and
    returns. ``started`` / ``until`` hold the save open so a second write can queue.
    """

    pending: dict[str, list[tuple[asyncio.Event | None, asyncio.Event | None]]] = {}
    real_write = Store._async_write_data

    async def _write(self: Store[Any], data: Any) -> None:
        if pending.get(self.key):
            started, until = pending[self.key].pop(0)
            if started is not None:
                started.set()
            if until is not None:
                await until.wait()
            raise WriteError(OSError("disk full"))
        await real_write(self, data)

    def _arm(
        *,
        key: str = STORAGE_KEY,
        started: asyncio.Event | None = None,
        until: asyncio.Event | None = None,
    ) -> None:
        pending.setdefault(key, []).append((started, until))

    with patch.object(Store, "_async_write_data", _write):
        yield _arm


@pytest.fixture(autouse=True)
def own_temp_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """``file_upload`` empties one fixed folder at start, so parallel workers would share it."""

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))


@pytest.fixture
def add_areas(hass: HomeAssistant) -> Callable[..., dict[str, str]]:
    """Create areas in Home Assistant's registry; returns each name's area id."""

    def _add(*names: str) -> dict[str, str]:
        registry = ar.async_get(hass)
        return {name: registry.async_create(name).id for name in names}

    return _add
