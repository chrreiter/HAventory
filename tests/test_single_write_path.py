"""Guard: every mutating surface writes through `ops.commit` or `ops.commit_batch`, and every
command goes through `ws._command`.
"""

from __future__ import annotations

import ast
import inspect
import textwrap
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any

from custom_components.haventory import events, ops, services, ws
from custom_components.haventory.repository import Repository

COMMITS = {"commit", "commit_batch"}
PERSIST = {"async_persist_repo", "async_persist_immediate"}

# Repository members that only read. A new public method is a write until listed.
REPO_READS = {
    "last_load_report", "status_slugs", "list_statuses",
    "count_items_with_status", "get_item", "item_at_version", "item_ids", "iter_attachments",
    "find_attachment", "list_items", "low_stock_item_ids", "get_counts",
    "count_matching_by_location", "get_location_item_counts", "count_items_placed_in_areas",
    "get_distinct_field_values", "get_location", "iter_locations", "children_of",
    "effective_area_id", "export_state", "from_state",
}  # fmt: skip

WS_MUTATORS = {
    "item/create", "item/update", "item/delete", "item/adjust_quantity", "item/set_quantity",
    "item/check_out", "item/check_in", "item/add_tags", "item/remove_tags",
    "item/update_custom_fields", "item/set_low_stock_threshold", "item/move", "reminder/set",
    "reminder/clear", "reminder/bump", "item/attachment/add", "item/attachment/remove",
    "item/attachment/update", "item/attachment/reorder", "item/bulk", "location/create",
    "location/update", "location/delete", "location/move_subtree", "status/create",
    "status/update", "status/reorder", "status/delete", "import/execute",
}  # fmt: skip


def _repo_writes() -> set[str]:
    public = {n for n, m in vars(Repository).items() if not n.startswith("_")}
    return {n for n in public if n not in REPO_READS}


def _reached(func: Callable[..., Any], module: ModuleType, source: str | None = None) -> set[str]:
    """Names and attributes in `func`, plus those of same-module functions it names."""

    seen: set[str] = set()
    out: set[str] = set()
    todo = [source or textwrap.dedent(inspect.getsource(func))]
    while todo:
        for node in ast.walk(ast.parse(todo.pop())):
            name = node.id if isinstance(node, ast.Name) else getattr(node, "attr", None)
            if not isinstance(name, str):
                continue
            out.add(name)
            helper = getattr(module, name, None)
            if (
                name not in seen
                and inspect.isfunction(helper)
                and helper.__module__ == module.__name__
            ):
                seen.add(name)
                todo.append(textwrap.dedent(inspect.getsource(helper)))
    return out


def _forbidden(reached: set[str]) -> set[str]:
    bad = reached & (PERSIST | _repo_writes())
    # `services._op_payload` only reshapes a payload; ops.py's `_op_*` run writes.
    own = {n for n in reached if n.startswith("_op_") and hasattr(services, n)}
    bad |= {n for n in reached - own if n.startswith(("notify_", "_op_")) or n == "OPS"}
    return bad


def _ws() -> dict[str, set[str]]:
    return {
        h._ws_command.removeprefix("haventory/"): _reached(inspect.unwrap(h), ws)  # type: ignore[attr-defined]
        for h in ws.HANDLERS
    }


def _services() -> dict[str, set[str]]:
    return {"services._handler": _reached(services._handler, services)}


def _reads() -> dict[str, set[str]]:
    return {"services._find_items": _reached(services._find_items, services)}


def test_repo_read_allowlist_names_real_attributes() -> None:
    assert [n for n in REPO_READS if not hasattr(Repository, n)] == []
    assert _repo_writes() >= {"create_item", "update_location", "load_state", "delete_status"}


def test_ws_handlers_unwrap_to_the_original_functions() -> None:
    assert len(_ws()) == len(ws.HANDLERS)
    assert {inspect.unwrap(h).__module__ for h in ws.HANDLERS} == {ws.__name__}


def test_no_surface_bypasses_commit() -> None:
    found = {k: _forbidden(v) for k, v in {**_ws(), **_services(), **_reads()}.items()}
    assert {k: sorted(v) for k, v in found.items() if v} == {}


def test_mutating_commands_are_exactly_the_ones_that_commit() -> None:
    committing = {k for k, v in _ws().items() if v & COMMITS}
    assert committing == WS_MUTATORS
    assert "commit_batch" in _ws()["item/bulk"]


def test_every_command_is_declared_through_the_guard() -> None:
    """A command declared or registered anywhere but in `_command` would skip `ws_guard`."""

    assert "ws_guard(_command_op(command), context)(func)" in inspect.getsource(ws._command)
    source = inspect.getsource(ws)
    once = ("websocket_command(", "HANDLERS.append(", "async_register_command(")
    assert {name: source.count(name) for name in once} == dict.fromkeys(once, 1)


def test_every_service_commits() -> None:
    assert services.SERVICES
    assert {k for k, v in _services().items() if not v & COMMITS} == set()


def test_every_op_is_reached_by_a_surface() -> None:
    reached = {ws._command_op(command) for command, names in _ws().items() if "commit" in names}
    reached |= {
        n.value
        for module in (ws, services)
        for n in ast.walk(ast.parse(inspect.getsource(module)))
        if isinstance(n, ast.Constant) and isinstance(n.value, str)
    }
    if "commit_batch" in _ws()["item/bulk"]:
        reached |= set(ops.BULK_KINDS)
    assert sorted(set(ops.OPS) - reached) == []


def test_nothing_but_events_py_reaches_the_broadcaster() -> None:
    """Only `events.py` calls `subscriptions.broadcast_event`, so every surface sees the same
    announcement.
    """

    package = Path(events.__file__).parent
    offenders = []
    for path in sorted(package.glob("*.py")):
        if path.name in {"events.py", "subscriptions.py"}:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            if "broadcast_event(" in line or "broadcast_counts(" in line:
                offenders.append(f"{path.name}:{number}: {line.strip()}")

    assert offenders == [], "announce through events.py: it covers the bus and the entities too"
