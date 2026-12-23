r"""HAventory dev-instance driver: status / send / watch over the HA WebSocket API.

Holds one authenticated connection per command sequence. HA_BASE_URL / HA_TOKEN
are resolved and printed by `dev_env`.

Usage (from repo root):
  uv run python .claude/skills/run-haventory/driver.py status
  uv run python .claude/skills/run-haventory/driver.py send '{"type":"haventory/ping"}' ...
  uv run python .claude/skills/run-haventory/driver.py watch --count 3
  uv run python .claude/skills/run-haventory/driver.py watch items stats --timeout 60

`send` auto-assigns ids and prints one result frame per message.
`watch` subscribes to all four topics (or those named) and prints events until
interrupted, `--count N` or `--timeout SECONDS`; a refused subscribe exits non-zero.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import aiohttp

REPO_ROOT = Path(__file__).resolve().parents[3]
RECV_TIMEOUT_S = 20.0
COMMANDS = ("status", "send", "watch")
#: Every topic `haventory/subscribe` accepts. `watch` with no topic named takes
#: all of them, so a recipe watching for "anything at all" cannot miss one.
WATCH_TOPICS = ("items", "locations", "stats", "statuses")
# Shared target resolution, imported from this file's own checkout.
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import dev_env  # noqa: E402


class HaWs:
    """One authenticated HA WebSocket connection with sequential ids."""

    def __init__(self, session: aiohttp.ClientSession, ws: aiohttp.ClientWebSocketResponse):
        self._ws = ws
        self._next_id = 1

    async def send(self, message: dict[str, Any]) -> dict[str, Any]:
        """Send one command frame; return its full result frame (success or not)."""
        message_id = await self.send_only(message)
        while True:
            async with asyncio.timeout(RECV_TIMEOUT_S):
                frame = await self.receive()
            if frame.get("id") == message_id and frame.get("type") == "result":
                return frame
            # Drain unrelated frames (events for other subscriptions etc.)

    async def send_only(self, message: dict[str, Any]) -> int:
        """Send one command frame and return its id without waiting, so events for earlier
        subscribes are not dropped.
        """
        message = dict(message)
        message.setdefault("id", self._next_id)
        message_id = int(message["id"])
        self._next_id = max(self._next_id, message_id) + 1
        await self._ws.send_json(message)
        return message_id

    async def receive(self) -> dict[str, Any]:
        """The next frame on the connection, with no timeout."""
        frame = await self._ws.receive_json()
        return frame if isinstance(frame, dict) else {"raw": frame}


async def connect(
    session: aiohttp.ClientSession, base: str, token: str, *, receive_timeout: float | None = 15
) -> HaWs:
    ws = await session.ws_connect(
        dev_env.ws_url(base),
        timeout=aiohttp.ClientWSTimeout(ws_receive=receive_timeout),
        # An export or unpaged item/list of a 10,000-item store passes 4 MiB.
        max_msg_size=0,
    )
    await asyncio.wait_for(ws.receive_json(), timeout=RECV_TIMEOUT_S)  # hello
    await ws.send_json({"type": "auth", "access_token": token})
    auth = await asyncio.wait_for(ws.receive_json(), timeout=RECV_TIMEOUT_S)
    if auth.get("type") != "auth_ok":
        raise RuntimeError(f"WS auth failed: {auth}")
    return HaWs(session, ws)


async def cmd_status(base: str, token: str) -> int:
    async with aiohttp.ClientSession() as session:
        async with session.get(
            f"{base.rstrip('/')}/api/config",
            headers={"Authorization": f"Bearer {token}"},
            timeout=aiohttp.ClientTimeout(total=10),
        ) as resp:
            cfg = await resp.json()
        ha = await connect(session, base, token)
        version = await ha.send({"type": "haventory/version"})
        health = await ha.send({"type": "haventory/health"})
        stats = await ha.send({"type": "haventory/stats"})
    print(
        json.dumps(
            {
                "ha_version": cfg.get("version"),
                "ha_state": cfg.get("state"),
                "haventory_version": version.get("result"),
                "health": health.get("result"),
                "stats": stats.get("result"),
            },
            indent=2,
        )
    )
    return 0


async def cmd_send(base: str, token: str, raw_messages: list[str]) -> int:
    payloads = [json.loads(raw) for raw in raw_messages]
    rc = 0
    async with aiohttp.ClientSession() as session:
        ha = await connect(session, base, token)
        for payload in payloads:
            frame = await ha.send(payload)
            print(json.dumps(frame, indent=2))
            if not frame.get("success", False):
                rc = 1
    return rc


@dataclass(frozen=True)
class Watch:
    """What a `watch` run subscribes to and what makes it stop."""

    topics: tuple[str, ...]
    count: int | None
    timeout: float | None


class WatchArgumentError(ValueError):
    """A `watch` invocation this driver cannot act on."""


def parse_watch(args: list[str]) -> Watch:
    """Read `[topic ...] [--count N] [--timeout SECONDS]`; no topic means all four, and unknown
    topics are refused.
    """

    topics: list[str] = []
    count: int | None = None
    timeout: float | None = None
    remaining = list(args)
    while remaining:
        word = remaining.pop(0)
        if word in {"--count", "--timeout"}:
            if not remaining:
                raise WatchArgumentError(f"{word} needs a value")
            raw = remaining.pop(0)
            try:
                value = float(raw)
            except ValueError:
                raise WatchArgumentError(f"{word} takes a number, not {raw!r}") from None
            if value <= 0:
                raise WatchArgumentError(f"{word} must be positive, not {raw!r}")
            if word == "--count":
                count = int(value)
            else:
                timeout = value
        elif word in WATCH_TOPICS:
            if word not in topics:
                topics.append(word)
        else:
            raise WatchArgumentError(
                f"unknown topic or flag {word!r}; topics are {', '.join(WATCH_TOPICS)}"
            )
    return Watch(tuple(topics) or WATCH_TOPICS, count, timeout)


async def cmd_watch(base: str, token: str, watch: Watch) -> int:
    """Subscribe, then print every event until a bound is reached or Ctrl-C."""

    deadline = None if watch.timeout is None else time.monotonic() + watch.timeout
    pending: dict[int, str] = {}
    seen = 0
    # No per-receive budget: an idle inventory is the normal state of a watch,
    # and aiohttp's default would end the run rather than report quiet.
    async with aiohttp.ClientSession() as session:
        ha = await connect(session, base, token, receive_timeout=None)
        for topic in watch.topics:
            pending[await ha.send_only({"type": "haventory/subscribe", "topic": topic})] = topic
        while pending or watch.count is None or seen < watch.count:
            remaining_s = None if deadline is None else deadline - time.monotonic()
            if remaining_s is not None and remaining_s <= 0:
                break
            try:
                async with asyncio.timeout(remaining_s):
                    frame = await ha.receive()
            except TimeoutError:
                break
            answered = frame.get("id") if frame.get("type") == "result" else None
            topic = pending.pop(answered, None) if isinstance(answered, int) else None
            if topic is not None:
                if not frame.get("success", False):
                    print(json.dumps(frame, indent=2))
                    print(f"[FAIL] subscribe {topic}", file=sys.stderr)
                    return 1
                print(f"[SUB] {topic}", file=sys.stderr)
                continue
            print(json.dumps(frame, indent=2), flush=True)
            if frame.get("type") == "event":
                seen += 1
    print(f"[WATCH] {seen} event(s)", file=sys.stderr)
    return 0


def main() -> None:
    args = sys.argv[1:]
    if not args or args[0] not in COMMANDS:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    try:
        watch = parse_watch(args[1:]) if args[0] == "watch" else None
    except WatchArgumentError as exc:
        print(f"watch: {exc}", file=sys.stderr)
        sys.exit(2)
    target = dev_env.load_env(REPO_ROOT)
    base = target.base_url
    token = target.token
    asyncio.run(dev_env.announce_store(target))
    if not token:
        print(f"Missing HA_TOKEN (looked in {target.source})", file=sys.stderr)
        sys.exit(2)
    try:
        if args[0] == "status":
            code = asyncio.run(cmd_status(base, token))
        elif watch is not None:
            code = asyncio.run(cmd_watch(base, token, watch))
        else:
            code = asyncio.run(cmd_send(base, token, args[1:]))
    except KeyboardInterrupt:
        code = 130
    except (TimeoutError, aiohttp.ClientError) as exc:
        print(f"Connection error: {exc} (is HA up at {base}?)", file=sys.stderr)
        code = 3
    sys.exit(code)


if __name__ == "__main__":
    main()
