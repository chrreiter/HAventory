"""One op per write, and `commit` / `commit_batch`, the one place a write is committed.

Order: run the op, persist, free orphaned files, announce, then the surface replies. Announcing
first would report a change that may still fail; unlinking first would orphan metadata.

A failed op or save restores a snapshot taken before the op, since the next successful save would
otherwise persist the half-done change. The runtime's `write_lock` is held across op, save and undo
to keep that sound.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace
from typing import Any, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar

from . import import_export, todo_bridge
from . import media as media_mod
from .events import (
    notify_batch_settled,
    notify_bulk_mutation,
    notify_carried,
    notify_counts,
    notify_dataset_replaced,
    notify_location_mutation,
    notify_mutation,
    notify_status_mutation,
)
from .exceptions import DOMAIN_ERRORS, ImportRejectedError, NotFoundError, ValidationError
from .item_writes import ItemCreate, ItemUpdate
from .logs import context_logger
from .models import (
    AttachmentMeta,
    Item,
    serialize_status_definition,
    serialize_status_definitions,
)
from .repository import UNSET, Repository, RepositorySnapshot
from .runtime import loaded_runtime
from .serialization import serialize_item, serialize_location
from .storage import async_persist_repo
from .timestamps import today_local_date
from .validation import normalize_string_list, require_string_list, validate_quantity

LOGGER = context_logger(__name__)

#: The action of a save that rewrote no field; `announce` sends only the counts.
UNCHANGED = "unchanged"


@dataclass(frozen=True, slots=True)
class Written:
    """What a saved write earns: its event and follow-up work.

    ``noun`` picks the topic, ``entity`` is the body, ``action`` the event or ``UNCHANGED``.
    ``repaint`` and ``counts`` are False when nothing they cover moved. ``detached`` attachments are
    unlinked after the save; ``reassigned`` are items a status delete rewrote; ``carried`` are other
    items the write changed, each with its action and whether it was saved as its own edit.
    """

    noun: Literal["item", "location", "status", "dataset"]
    entity: Any
    action: str
    repaint: bool = True
    counts: bool = True
    detached: tuple[tuple[str, AttachmentMeta], ...] = ()
    reassigned: tuple[dict[str, Any], ...] = ()
    carried: tuple[tuple[str, dict[str, Any], bool], ...] = ()


Op = Callable[[HomeAssistant, dict[str, Any]], Written]


def _repo(hass: HomeAssistant) -> Repository:
    # WebSocket commands cannot be unregistered and services stay registered, so this lookup makes
    # both refuse while unloaded.
    return loaded_runtime(hass).repository


def _payload_item_id(payload: dict[str, Any]) -> str:
    value = payload.get("item_id")
    if not isinstance(value, str) or not value:
        raise ValidationError("item_id must be a non-empty string", key="item_id_required")
    return value


def _payload_tags(payload: dict[str, Any]) -> list[str]:
    # The item-side caps are weighed by the write against the item's own tags,
    # so a payload removing an over-cap legacy list is not refused for its size.
    return normalize_string_list(payload.get("tags"), field_name="tags", casefold=True)


def _item(hass: HomeAssistant, item: Item, action: str = "updated") -> Written:
    return Written("item", serialize_item(hass, item), action)


def _update(
    hass: HomeAssistant,
    payload: dict[str, Any],
    item_id: str,
    update: ItemUpdate,
    action: str = "updated",
) -> Written:
    repo = _repo(hass)
    before = repo.get_item(item_id)
    updated = repo.update_item(item_id, update, expected_version=payload.get("expected_version"))
    return _with_carried(hass, _item(hass, updated, action), before, updated)


def _with_carried(
    hass: HomeAssistant, written: Written, before: Item | None, after: Item
) -> Written:
    """``written`` plus the other items it changed: link partners (saved), contents moved with
    ``after`` (unsaved), and containers whose `content_count` moved.
    """

    repo = _repo(hass)
    old_links = set(before.related_ids) if before is not None else set()
    relinked = sorted(str(r) for r in old_links ^ set(after.related_ids))
    carried: list[tuple[str, dict[str, Any], bool]] = [
        ("updated", serialize_item(hass, repo.get_item(key)), True) for key in relinked
    ]
    old_box = before.container_id if before is not None else None
    if old_box != after.container_id:
        carried.extend(_recounted(hass, [old_box, after.container_id], skip=relinked))
    if before is not None and (
        before.name,
        before.placed_location_id,
        before.placed_area_id,
        before.container_path,
        before.location_path,
    ) != (
        after.name,
        after.placed_location_id,
        after.placed_area_id,
        after.container_path,
        after.location_path,
    ):
        carried.extend(
            ("moved", serialize_item(hass, repo.get_item(key)), False)
            for key in repo.contents_below(after.id)
        )
    if not carried:
        return written
    return replace(written, carried=tuple(carried))


def _recounted(
    hass: HomeAssistant, containers: Iterable[object], *, skip: Iterable[str] = ()
) -> list[tuple[str, dict[str, Any], bool]]:
    """An unsaved ``updated`` per container whose `content_count` moved; ``skip`` names items
    already carried.
    """

    repo = _repo(hass)
    keys = sorted(({str(c) for c in containers if c is not None} & repo.item_ids()) - set(skip))
    return [("updated", serialize_item(hass, repo.get_item(key)), False) for key in keys]


def _require_known_placement_area(
    hass: HomeAssistant, payload: dict[str, Any], stored_area_id: str | None
) -> None:
    """Check ``area_id`` against HA's areas only when it changes, so an item with a removed area
    stays editable.
    """

    area_id = payload.get("area_id")
    if not isinstance(area_id, str) or payload.get("location_id") is not None:
        return
    if area_id.strip() != stored_area_id:
        _require_known_area(hass, area_id.strip())


def _op_item_create(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    _require_known_placement_area(hass, payload, None)
    created = _repo(hass).create_item(cast("ItemCreate", payload))
    return _with_carried(hass, _item(hass, created, "created"), None, created)


def _op_item_update(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    item_id = _payload_item_id(payload)
    exclude_keys = {"item_id", "expected_version"}
    update = cast("ItemUpdate", {k: v for k, v in payload.items() if k not in exclude_keys})
    _require_known_placement_area(hass, payload, _repo(hass).get_item(item_id).area_id)
    # A call that carried a placement moved the item, whatever else it carried:
    # a subscriber filtered by location acts on `moved` and not on `updated`.
    moved = "location_id" in update or "area_id" in update or "container_id" in update
    return _update(hass, payload, item_id, update, "moved" if moved else "updated")


def _op_item_delete(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    item_id = _payload_item_id(payload)
    item = repo.get_item(item_id)
    before = _item(hass, item, "deleted")
    held = repo.contents_below(item.id)
    bodies = {key: _item(hass, repo.get_item(key), "deleted").entity for key in held}
    direct = {key for key in held if repo.get_item(key).container_id == item.id}
    linked = {str(r) for key in [str(item.id), *held] for r in repo.get_item(key).related_ids}
    deleted = set(
        repo.delete_item(
            item_id,
            expected_version=payload.get("expected_version"),
            contents=payload.get("contents"),
        )
    )
    carried: list[tuple[str, dict[str, Any], bool]] = [
        ("updated", serialize_item(hass, repo.get_item(key)), True)
        for key in sorted(linked - deleted - {str(item.id)})
    ]
    carried.extend(_recounted(hass, [item.container_id], skip=linked))
    for key in held:
        if key in deleted:
            carried.append(("deleted", bodies[key], True))
        else:
            # What it held directly was saved in its place; what those hold moved with them.
            carried.append(("moved", serialize_item(hass, repo.get_item(key)), key in direct))
    return replace(before, carried=tuple(carried)) if carried else before


def _op_item_move(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    # The placement is set wholesale: a field the payload leaves out is cleared.
    item_id = _payload_item_id(payload)
    _require_known_placement_area(hass, payload, _repo(hass).get_item(item_id).area_id)
    update = ItemUpdate(
        location_id=payload.get("location_id"),
        area_id=payload.get("area_id"),
        container_id=payload.get("container_id"),
    )
    return _update(hass, payload, item_id, update, "moved")


def _op_item_adjust_quantity(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    updated = repo.adjust_quantity(
        _payload_item_id(payload),
        payload.get("delta"),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated, "quantity_changed")


def _op_item_set_quantity(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    # The quantity first: a payload wrong about both is answered on the value.
    quantity = validate_quantity(payload.get("quantity"))
    item_id = _payload_item_id(payload)
    updated = repo.set_quantity(item_id, quantity, expected_version=payload.get("expected_version"))
    return _item(hass, updated, "quantity_changed")


def _op_item_check_out(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    updated = repo.check_out(
        _payload_item_id(payload),
        quantity=payload.get("quantity"),
        due_date=payload.get("due_date"),
        checkout_note=payload.get("checkout_note"),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated, "checked_out")


def _op_item_check_in(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    item_id = _payload_item_id(payload)
    updated = repo.check_in(
        item_id,
        checkout_id=payload.get("checkout_id"),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated, "checked_in")


def _op_item_add_tags(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    item_id = _payload_item_id(payload)
    tags = _payload_tags(payload)
    new_tags = list(dict.fromkeys([*repo.get_item(item_id).tags, *tags]))
    return _update(hass, payload, item_id, ItemUpdate(tags=new_tags))


def _op_item_remove_tags(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    item_id = _payload_item_id(payload)
    to_remove = set(_payload_tags(payload))
    new_tags = [t for t in repo.get_item(item_id).tags if t not in to_remove]
    return _update(hass, payload, item_id, ItemUpdate(tags=new_tags))


def _op_item_update_custom_fields(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    item_id = _payload_item_id(payload)
    update: ItemUpdate = {}
    set_value = payload.get("set")
    if set_value is not None:
        if not isinstance(set_value, dict):
            raise ValidationError("set must be an object")
        update["custom_fields_set"] = dict(set_value)
    unset_value = payload.get("unset")
    if unset_value is not None:
        update["custom_fields_unset"] = require_string_list(unset_value, field_name="unset")
    return _update(hass, payload, item_id, update)


def _op_item_set_low_stock_threshold(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    update = ItemUpdate(low_stock_threshold=payload.get("low_stock_threshold"))
    return _update(hass, payload, _payload_item_id(payload), update)


def _op_reminder_bump(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    updated = repo.bump_reminder(
        _payload_item_id(payload),
        # The instance's local day, or an evening bump west of UTC would skip tomorrow's occurrence.
        today=today_local_date(),
        reminder_id=payload.get("reminder_id"),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated)


def _op_reminder_set(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    # The command names the whole reminder, so an omitted interval means a
    # one-off and an omitted note no note, rather than "keep the stored one".
    update = cast(
        "ItemUpdate",
        {
            "reminder_date": payload["reminder_date"],
            "reminder_interval": payload.get("reminder_interval"),
            "reminder_note": payload.get("reminder_note"),
        },
    )
    updated = _repo(hass).update_item(
        payload["item_id"], update, expected_version=payload.get("expected_version")
    )
    return _item(hass, updated)


def _op_reminder_clear(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    updated = _repo(hass).clear_reminder(
        payload["item_id"],
        reminder_id=payload.get("reminder_id"),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated)


def _op_item_attachment_add(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    """Record an attachment whose bytes the surface already wrote; a failed save leaves an orphan
    for setup's sweep.
    """

    meta: AttachmentMeta = payload["meta"]
    updated = _repo(hass).add_attachment(
        payload["item_id"],
        meta,
        max_per_kind=media_mod.max_per_item(meta.kind),
        expected_version=payload.get("expected_version"),
    )
    return _item(hass, updated)


def _op_item_attachment_remove(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    updated, removed = _repo(hass).remove_attachment(
        payload["item_id"],
        str(payload["attachment_id"]),
        expected_version=payload.get("expected_version"),
    )
    serialized = serialize_item(hass, updated)
    return Written("item", serialized, "updated", detached=((str(updated.id), removed),))


def _op_item_attachment_update(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    updated = _repo(hass).update_attachment(
        payload["item_id"],
        str(payload["attachment_id"]),
        title=payload["title"],
        expected_version=payload.get("expected_version"),
    )
    # A title moves no count.
    return Written("item", serialize_item(hass, updated), "updated", counts=False)


def _op_item_attachment_reorder(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    updated = _repo(hass).reorder_attachments(
        payload["item_id"],
        payload["kind"],
        payload["attachment_ids"],
        expected_version=payload.get("expected_version"),
    )
    # The order of attachments moves no count.
    return Written("item", serialize_item(hass, updated), "updated", counts=False)


def _require_known_area(hass: HomeAssistant, area_id: Any) -> None:
    """Refuse an `area_id` Home Assistant has no area for; areas are HA's."""

    if area_id is None:
        return
    if not isinstance(area_id, str) or ar.async_get(hass).async_get_area(area_id) is None:
        raise ValidationError("unknown area_id", key="area_not_found")


def _op_location_create(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    _require_known_area(hass, payload.get("area_id"))
    loc = _repo(hass).create_location(
        name=payload["name"], parent_id=payload.get("parent_id"), area_id=payload.get("area_id")
    )
    return Written("location", serialize_location(loc), "created")


def _op_location_update(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    location_id = payload["location_id"]
    parent = payload["parent_id"] if "parent_id" in payload else UNSET
    _require_known_area(hass, payload.get("area_id"))
    area_id = payload["area_id"] if "area_id" in payload else UNSET
    before = repo.get_location(location_id)
    location_key = str(before.id)
    # Compare the resolved area, not the row's: an area set on a nested
    # location lands on the tree's root.
    was_anchored_at = (before.parent_id, repo.effective_area_id(location_key))
    loc = repo.update_location(
        location_id, name=payload.get("name"), parent_id=parent, area_id=area_id
    )
    # One event per call, by what changed. An area reassignment is a move, since `effective_area_id`
    # changes below it.
    is_anchored_at = (loc.parent_id, repo.effective_area_id(location_key))
    renamed = loc.name != before.name
    if is_anchored_at != was_anchored_at:
        action = "moved"
    elif renamed:
        # A rename is an edit, `updated` as an item's or a status's is.
        action = "updated"
    else:
        action = UNCHANGED
    # Only a rename or a re-parent rewrites a path, so only those repaint.
    repaint = renamed or loc.parent_id != before.parent_id
    return Written("location", serialize_location(loc), action, repaint=repaint)


def _op_location_delete(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    location_id = payload["location_id"]
    # Read the body first: after the delete there is nothing to answer with.
    removed = serialize_location(repo.get_location(location_id))
    repo.delete_location(location_id)
    return Written("location", removed, "deleted")


def _op_location_move_subtree(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    parent = payload.get("parent_id") if "parent_id" in payload else UNSET
    was_below = repo.get_location(payload["location_id"]).parent_id
    loc = repo.update_location(payload["location_id"], parent_id=parent)
    # Always `moved`, as the command is named; only a new parent repaints.
    return Written("location", serialize_location(loc), "moved", repaint=loc.parent_id != was_below)


def _op_import_execute(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    # Planned here, under `write_lock`: a plan made before it would replace the
    # inventory with one that lacks whatever was written in between.
    repo = _repo(hass)
    report, target = import_export.plan_import(
        repo,
        payload["document"],
        policy=payload["policy"],
        current_schema_version=loaded_runtime(hass).store.schema_version,
    )
    if target is None:
        raise ImportRejectedError(
            "import document is invalid", errors=report["errors"], key="import_document_invalid"
        )
    repo.load_state(target)
    return Written("dataset", report["counts"], "reloaded")


def _op_status_create(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    doc: dict[str, Any] = {
        k: payload[k] for k in ("slug", "label", "color", "icon", "order") if k in payload
    }
    created = _repo(hass).create_status(doc)
    return Written("status", serialize_status_definition(created), "created")


def _op_status_update(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    changes: dict[str, Any] = {
        k: payload[k] for k in ("label", "color", "icon", "order") if k in payload
    }
    updated = _repo(hass).update_status(payload["slug"], changes)
    return Written("status", serialize_status_definition(updated), "updated")


def _op_status_reorder(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    ordered = _repo(hass).reorder_statuses(payload["slugs"])
    return Written("status", serialize_status_definitions(ordered), "reordered")


def _op_status_delete(hass: HomeAssistant, payload: dict[str, Any]) -> Written:
    repo = _repo(hass)
    removed, reassigned_ids = repo.delete_status(
        payload["slug"], reassign_to=payload.get("reassign_to")
    )
    # Each rewritten item took a new version, so each is an ordinary item
    # edit that `haventory_item_changed` automations must see.
    reassigned = tuple(serialize_item(hass, repo.get_item(i)) for i in reassigned_ids)
    return Written("status", serialize_status_definition(removed), "deleted", reassigned=reassigned)


#: Every write, by the name its surfaces call it: `haventory/<path>` and
#: `haventory.<name>` reach the same entry. Some have a command and no service.
OPS: dict[str, Op] = {
    "item_create": _op_item_create,
    "item_update": _op_item_update,
    "item_delete": _op_item_delete,
    "item_move": _op_item_move,
    "item_adjust_quantity": _op_item_adjust_quantity,
    "item_set_quantity": _op_item_set_quantity,
    "item_check_out": _op_item_check_out,
    "item_check_in": _op_item_check_in,
    "item_add_tags": _op_item_add_tags,
    "item_remove_tags": _op_item_remove_tags,
    "item_update_custom_fields": _op_item_update_custom_fields,
    "item_set_low_stock_threshold": _op_item_set_low_stock_threshold,
    "reminder_set": _op_reminder_set,
    "reminder_clear": _op_reminder_clear,
    "reminder_bump": _op_reminder_bump,
    "item_attachment_add": _op_item_attachment_add,
    "item_attachment_remove": _op_item_attachment_remove,
    "item_attachment_update": _op_item_attachment_update,
    "item_attachment_reorder": _op_item_attachment_reorder,
    "location_create": _op_location_create,
    "location_update": _op_location_update,
    "location_delete": _op_location_delete,
    "location_move_subtree": _op_location_move_subtree,
    "status_create": _op_status_create,
    "status_update": _op_status_update,
    "status_reorder": _op_status_reorder,
    "status_delete": _op_status_delete,
    "import_execute": _op_import_execute,
}

#: The subset a `haventory/item/bulk` row may name, as the contract enumerates.
BULK_KINDS = frozenset(
    {
        "item_update",
        "item_delete",
        "item_move",
        "item_adjust_quantity",
        "item_set_quantity",
        "item_check_out",
        "item_check_in",
        "item_add_tags",
        "item_remove_tags",
        "item_update_custom_fields",
        "item_set_low_stock_threshold",
    }
)


async def commit(hass: HomeAssistant, name: str, payload: dict[str, Any]) -> Written:
    """Run one op, persist, free what it orphaned, announce; return what it wrote."""

    runtime = loaded_runtime(hass)
    async with runtime.write_lock:
        before = runtime.repository.snapshot()
        try:
            written = OPS[name](hass, payload)
        except DOMAIN_ERRORS:
            # A refusal is raised before its write changes anything, so the
            # rebuild runs only if a record moved all the same.
            runtime.repository.restore(before, if_changed=True)
            raise
        except Exception:
            # Anything else may have left the write half-applied.
            runtime.repository.restore(before)
            raise
        await _save(hass, runtime.repository, name, before)
    await _free_files(hass, [written])
    await _announce(hass, written)
    return written


async def commit_batch(
    hass: HomeAssistant,
    rows: Sequence[tuple[str, dict[str, Any]]],
    *,
    refused: Callable[[int, Exception], None],
) -> list[Written | None]:
    """Run a `haventory/item/bulk` batch: every row, one save, then the events.

    A refused row goes to ``refused`` and reads None; it stops no other row. A batch with no success
    saves nothing. Any other exception, or a failed save, undoes the whole batch and raises.
    """

    runtime = loaded_runtime(hass)
    results: list[Written | None] = []
    async with runtime.write_lock:
        before = runtime.repository.snapshot()
        for index, (name, payload) in enumerate(rows):
            try:
                if name not in BULK_KINDS:
                    raise ValidationError("unknown operation kind")
                row = _as_of_batch_start(runtime.repository, before, payload)
                results.append(OPS[name](hass, row))
            except DOMAIN_ERRORS as exc:
                refused(index, exc)
                results.append(None)
            except Exception:
                runtime.repository.restore(before)
                raise
        successful = [w for w in results if w is not None]
        if successful:
            await _save(hass, runtime.repository, "items_bulk", before)

    if successful:
        await _free_files(hass, successful)
        for written in successful:
            await _announce(hass, written, batch_row=True)
        notify_batch_settled(
            hass, [w.entity for w in successful if w.noun == "item" and w.entity is not None]
        )
    return results


def _as_of_batch_start(
    repo: Repository, before: RepositorySnapshot, payload: dict[str, Any]
) -> dict[str, Any]:
    """Treat a row's ``expected_version`` as the item's version when the batch began, since an
    earlier row may have moved it.
    """

    expected = payload.get("expected_version")
    item_id = payload.get("item_id")
    if type(expected) is not int or not isinstance(item_id, str):
        return payload
    if before.item_version(item_id) != expected:
        return payload
    try:
        current = repo.get_item(item_id)
    except NotFoundError:
        return payload
    return {**payload, "expected_version": current.version}


async def _save(
    hass: HomeAssistant, repo: Repository, name: str, before: RepositorySnapshot
) -> None:
    """Persist, or put ``before`` back and re-raise; the caller holds `write_lock`."""

    try:
        await async_persist_repo(hass)
    except Exception:  # Whatever failed, the op's change is in memory and must be undone first.
        repo.restore(before)
        # The storage layer logged the failure itself, at ERROR with the trace.
        LOGGER.warning("Undid a write whose save failed", extra={"op": name})
        raise


async def _free_files(hass: HomeAssistant, writes: Sequence[Written]) -> None:
    """After the save: delete the bytes nothing saved points at any more."""

    deleted = [w.entity for w in writes if w.noun == "item" and w.action == "deleted"]
    deleted += [body for w in writes for action, body, _ in w.carried if action == "deleted"]
    if deleted:
        await media_mod.async_delete_item_files(hass, deleted)
    detached = [pair for w in writes for pair in w.detached]
    if detached:
        await media_mod.async_delete_attachments(hass, detached)
    # `replace` can drop an attachment's only reference; sweeping against the new metadata deletes
    # exactly those files.
    if any(w.noun == "dataset" for w in writes):
        await media_mod.async_sweep_orphans(hass, _repo(hass).iter_attachments())


async def _announce(hass: HomeAssistant, written: Written, *, batch_row: bool = False) -> None:
    """Send the events a saved write earns; a batch row holds back the repaint and counts."""

    if written.action == UNCHANGED:
        notify_counts(hass)
    elif written.noun == "item":
        notify_mutation(
            hass,
            action=written.action,
            item=written.entity,
            counts=written.counts,
            batch_row=batch_row,
        )
        if written.carried:
            notify_carried(hass, written.carried)
    elif written.noun == "location":
        notify_location_mutation(
            hass, action=written.action, location=written.entity, repaint=written.repaint
        )
    elif written.noun == "status":
        if written.action == "reordered":
            notify_status_mutation(hass, action=written.action, statuses=written.entity)
        else:
            notify_status_mutation(hass, action=written.action, status=written.entity)
        if written.reassigned:
            notify_bulk_mutation(hass, action="updated", items=list(written.reassigned))
    elif written.noun == "dataset":
        notify_dataset_replaced(hass)
        # The shopping list explicitly: a swap that leaves the low-stock set as it
        # was fires no bus signal the bridge would react to.
        await todo_bridge.async_reconcile(hass)
