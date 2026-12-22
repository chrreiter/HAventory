"""JSON backup and restore. No Home Assistant, no I/O: ``ws.py`` applies the planned payload through
``Repository.load_state``.

Document shape (``haventory_export_version = 1``)::

    {
        "haventory_export_version": 1,
        "schema_version": <int>,
        "exported_at": "YYYY-MM-DDTHH:MM:SSZ",
        "integration_version": <INTEGRATION_VERSION>,
        "items": [ <ItemDoc>, ... ],
        "locations": [ <LocationDoc>, ... ],
        "statuses": [ <StatusDefinitionDoc>, ... ]
    }

Paths are recomputed on import; an absent ``statuses`` reads as the built-ins; ``attachments`` are
metadata only. ``import_validation.py`` reads a document and ``import_warnings.py`` words what is
odd about a valid one; this module plans what it would change.

Conflict policies, for ids already present:

* ``skip``: keep the existing entity.
* ``replace``: overwrite it with the incoming one.
* ``merge``: scalars from incoming, ``tags`` unioned, ``custom_fields`` merged (incoming wins per
  key).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal

from .const import INTEGRATION_VERSION
from .exceptions import ValidationError, translation_fields
from .import_validation import (
    EXPORT_VERSION,
    FUNCTION_LISTS,
    error_at,
    parsed_functions,
    read_document,
)
from .import_warnings import name_collision_warnings
from .location_paths import build_location_path_from_map
from .models import (
    DEFAULT_ITEM_STATUS,
    EMPTY_LOCATION_PATH,
    Location,
    full_item_row,
    serialize_status_definitions,
)
from .query import ItemFilter
from .repository import Repository
from .timestamps import iso_utc_now, monotonic_timestamp_after
from .validation import (
    CONTAINER_MAX_DEPTH,
    normalize_tags,
    require_reference,
)

Policy = Literal["merge", "replace", "skip"]
POLICIES: tuple[Policy, ...] = ("merge", "replace", "skip")

# Compared to classify an entity; the derived ``location_path`` is recomputed.
_ITEM_SOURCE_FIELDS: tuple[str, ...] = (
    "name",
    "description",
    "quantity",
    "status",
    "checkouts",
    "inspections",
    "reminders",
    "location_id",
    "area_id",
    "container_id",
    "tags",
    "category",
    "low_stock_threshold",
    "custom_fields",
    "related_ids",
    "created_at",
    "updated_at",
    "version",
    "attachments",
)
_LOCATION_SOURCE_FIELDS: tuple[str, ...] = ("name", "parent_id", "area_id")
# What every write moves on its own; a merge compares the content without them.
_BOOKKEEPING_FIELDS: frozenset[str] = frozenset({"created_at", "updated_at", "version"})
_PLACEMENT_FIELDS: frozenset[str] = frozenset({"location_id", "area_id", "container_id"})


def build_export_document(
    repo: Repository,
    *,
    item_filter: ItemFilter | None = None,
    schema_version: int,
) -> dict[str, Any]:
    """Build an export document. With ``item_filter``, the matching items plus their containers
    and location ancestry.
    """

    locations_by_id = {str(loc.id): loc for loc in repo.iter_locations()}
    page = repo.list_items(flt=item_filter, limit=None)
    selected = {str(it.id): it for it in page["items"]}
    if item_filter is not None:
        for it in list(selected.values()):
            for ref in it.container_path:
                selected.setdefault(str(ref.id), repo.get_item(ref.id))
    items = sorted(selected.values(), key=lambda it: str(it.id))
    if item_filter is None:
        location_ids = set(locations_by_id)
    else:
        location_ids = {str(lid) for it in items for lid in it.location_path.id_path}
        location_ids.update(str(it.location_id) for it in items if it.location_id is not None)

    return {
        "haventory_export_version": EXPORT_VERSION,
        "schema_version": int(schema_version),
        "exported_at": iso_utc_now(),
        "integration_version": INTEGRATION_VERSION,
        "items": [it.to_dict() for it in items],
        "locations": [
            locations_by_id[lid].to_dict() for lid in sorted(location_ids) if lid in locations_by_id
        ],
        # Items store only a slug, so the labels travel with them.
        "statuses": serialize_status_definitions(repo.list_statuses()),
    }


def _flat_entry(
    name: str, doc: dict[str, Any], stored: dict[str, Any], item_quantity: int
) -> dict[str, Any] | None:
    """The one entry a validated older document describes in flat fields, or ``None`` for none.

    ``stored`` is the item's own entry when it has exactly one: that keeps its id, and what the
    document does not mention.
    """

    entry_id = stored.get("id", doc["id"])
    if name == "checkouts":
        if not doc.get("checked_out"):
            return None
        return {
            "id": entry_id,
            "quantity": max(1, int(doc.get("quantity", item_quantity))),
            "due_date": doc.get("due_date", stored.get("due_date")),
            "note": doc.get("checkout_note", stored.get("note")),
        }
    function = name.removesuffix("s")
    date = doc.get(f"{function}_date")
    if date is None:
        return None
    entry = {"id": entry_id, "date": date, "note": doc.get(f"{function}_note", stored.get("note"))}
    if name == "reminders":
        entry["interval"] = doc.get("reminder_interval", stored.get("interval"))
        entry["anchor"] = doc.get("reminder_anchor") or (
            stored.get("anchor") if stored.get("date") == date else None
        )
    return entry


def _function_list(
    name: str, doc: dict[str, Any], existing: dict[str, Any] | None = None
) -> list[dict[str, Any]] | None:
    """The document's list, read from the flat fields when it has none; ``None`` when the document
    says nothing about it. ``existing`` is the stored row a merge writes over.
    """

    if name in doc:
        return list(doc[name])
    in_use_key = "checked_out" if name == "checkouts" else f"{name.removesuffix('s')}_date"
    if in_use_key not in doc:
        return None
    row = existing or {}
    stored = row.get(name) or []
    entry = _flat_entry(
        name, doc, stored[0] if len(stored) == 1 else {}, int(row.get("quantity", 1))
    )
    return [] if entry is None else parsed_functions(name, [entry])


def _with_function_lists(row: dict[str, Any]) -> dict[str, Any]:
    """A planned row with all three lists, read from an older document's flat fields."""

    return {**row, **{name: _function_list(name, row) or [] for name in FUNCTION_LISTS}}


def _canonical_item(doc: dict[str, Any]) -> dict[str, Any]:
    """An item document's source-of-truth fields, absent ones read as a load would."""

    out: dict[str, Any] = {}
    for f in _ITEM_SOURCE_FIELDS:
        if f == "tags":
            out[f] = normalize_tags(doc.get("tags") or [])
        elif f == "custom_fields":
            out[f] = dict(doc.get("custom_fields") or {})
        elif f in FUNCTION_LISTS:
            out[f] = _function_list(f, doc) or []
        elif f == "area_id":
            area = doc.get("area_id")
            out[f] = area.strip() if isinstance(area, str) else area
        elif f == "status":
            out[f] = doc.get("status", DEFAULT_ITEM_STATUS)
        elif f == "attachments":
            out[f] = [dict(a) for a in (doc.get("attachments") or []) if isinstance(a, dict)]
        elif f == "related_ids":
            out[f] = sorted({str(r) for r in doc.get("related_ids") or []})
        else:
            out[f] = doc.get(f)
    return out


def _canonical_location(doc: dict[str, Any]) -> dict[str, Any]:
    out = {f: doc.get(f) for f in _LOCATION_SOURCE_FIELDS}
    # A load drops a nested location's area, which an older backup can carry,
    # so it is no difference an import would apply.
    if out["parent_id"] is not None:
        out["area_id"] = None
    return out


def _merged_attachments(existing: dict[str, Any], incoming: dict[str, Any]) -> list[dict[str, Any]]:
    """Unioned by id: dropping one would orphan its file on the next sweep."""

    attachments = [dict(a) for a in (existing.get("attachments") or []) if isinstance(a, dict)]
    seen = {str(a.get("id")) for a in attachments}
    for entry in incoming.get("attachments") or []:
        if isinstance(entry, dict) and str(entry.get("id")) not in seen:
            attachments.append(dict(entry))
            seen.add(str(entry.get("id")))
    return attachments


def _merge_item(existing: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    """Overlay ``incoming`` onto ``existing`` for the ``merge`` policy."""

    merged = dict(existing)
    # One placement: a document that names any part of it names all of it, so a
    # location from the document never lands beside a stored container.
    placed_by_incoming = any(f in incoming for f in _PLACEMENT_FIELDS)
    for f in _ITEM_SOURCE_FIELDS:
        if f in _PLACEMENT_FIELDS:
            if placed_by_incoming:
                merged[f] = incoming.get(f)
        elif f in FUNCTION_LISTS:
            named = _function_list(f, incoming, existing)
            if named is not None:
                merged[f] = named
        elif f == "related_ids":
            merged[f] = sorted(
                {str(r) for r in [*(existing.get(f) or []), *(incoming.get(f) or [])]}
            )
        elif f == "tags":
            incoming_tags = normalize_tags(incoming.get("tags") or [])
            merged["tags"] = list(dict.fromkeys([*(existing.get("tags") or []), *incoming_tags]))
        elif f == "custom_fields":
            merged["custom_fields"] = {
                **(existing.get("custom_fields") or {}),
                **(incoming.get("custom_fields") or {}),
            }
        elif f == "attachments":
            merged["attachments"] = _merged_attachments(existing, incoming)
        elif f in incoming:
            merged[f] = incoming[f]
    merged["id"] = existing["id"]
    # A merge that changes the item is a write to the stored item: the backup's
    # older version would let an editor still holding it save over the result.
    merged["created_at"] = existing.get("created_at")
    merged["updated_at"] = monotonic_timestamp_after(str(existing.get("updated_at") or ""))
    merged["version"] = int(existing.get("version") or 0) + 1
    return merged


def _settle_item_references(items: dict[str, dict[str, Any]], errors: list[dict[str, Any]]) -> None:
    """Check planned containers and links.

    A missing container, loop or over-deep chain is an error. A link to an absent item or to itself
    is dropped, and links are made symmetric.
    """

    # Keyed by the item that breaks the chain, so each broken link is reported once.
    broken: dict[str, ValidationError] = {}
    for iid, doc in items.items():
        seen = [iid]
        cursor = doc
        while cursor.get("container_id") is not None:
            parent = str(cursor["container_id"])
            try:
                require_reference(
                    parent,
                    items,
                    field_name="container_id",
                    entity="item",
                    key="container_not_found",
                )
                if parent in seen:
                    raise ValidationError(
                        "an item cannot be put inside itself or inside an item it holds",
                        key="container_cycle",
                    )
                if len(seen) > CONTAINER_MAX_DEPTH:
                    raise ValidationError(
                        f"items can be nested at most {CONTAINER_MAX_DEPTH} containers deep",
                        key="container_too_deep",
                        placeholders={"max": CONTAINER_MAX_DEPTH},
                    )
            except ValidationError as refusal:
                broken.setdefault(seen[-1], refusal)
                break
            seen.append(parent)
            cursor = items[parent]
    errors.extend(
        {**error_at(f"items[{iid}].container_id", str(exc)), **translation_fields(exc)}
        for iid, exc in sorted(broken.items())
    )

    partners: dict[str, set[str]] = {iid: set() for iid in items}
    for iid, doc in items.items():
        for raw in doc.get("related_ids") or []:
            other = str(raw)
            if other != iid and other in items:
                partners[iid].add(other)
                partners[other].add(iid)
    for iid, doc in items.items():
        if partners[iid]:
            doc["related_ids"] = sorted(partners[iid])
        else:
            doc.pop("related_ids", None)


def _recompute_paths(
    items: dict[str, dict[str, Any]],
    locations: dict[str, dict[str, Any]],
    errors: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Recompute every path from the tree into a `load_state` payload; ``None`` with ``errors``
    when a reference does not resolve.
    """

    loc_objs: dict[str, Location] = {
        lid: Location.from_dict({**d, "path": None}) for lid, d in locations.items()
    }

    out_locations: dict[str, Any] = {}
    for lid, obj in loc_objs.items():
        try:
            path = build_location_path_from_map(obj.id, locations_by_id=loc_objs)
        except ValidationError as exc:
            errors.append(error_at(f"locations[{lid}].parent_id", str(exc)))
            return None
        out_locations[lid] = {**obj.to_dict(), "path": path.to_dict()}

    out_items: dict[str, Any] = {}
    for iid, d in items.items():
        loc_id = d.get("location_id")
        location_path = EMPTY_LOCATION_PATH
        if loc_id is not None:
            try:
                require_reference(
                    loc_id,
                    loc_objs,
                    field_name="location_id",
                    entity="location",
                    key="item_location_not_found",
                )
            except ValidationError as exc:
                errors.append(
                    {**error_at(f"items[{iid}].location_id", str(exc)), **translation_fields(exc)}
                )
                return None
            location_path = build_location_path_from_map(str(loc_id), locations_by_id=loc_objs)
        out_items[iid] = {
            **d,
            "tags": normalize_tags(d.get("tags") or []),
            "custom_fields": dict(d.get("custom_fields") or {}),
            "location_path": location_path.to_dict(),
        }

    return {"items": out_items, "locations": out_locations}


def _empty_bucket() -> dict[str, list[str]]:
    return {"add": [], "update": [], "conflict": [], "unchanged": []}


def _bucket_counts(bucket: dict[str, list[str]]) -> dict[str, int]:
    counts = {key: len(ids) for key, ids in bucket.items()}
    return {"total": sum(counts.values()), **counts}


def plan_import(
    repo: Repository,
    doc: Any,
    *,
    policy: Policy = "merge",
    current_schema_version: int | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Validate and classify an import document without mutating ``repo``.

    Returns ``(report, target_payload)``; the payload is ``None`` when ``report["valid"]`` is
    ``False``.

    Buckets per entity: ``add`` (id absent), ``unchanged`` (identical), ``update`` (differs, policy
    writes it), ``conflict`` (differs, ``skip`` keeps it).
    """

    if policy not in POLICIES:
        raise ValidationError(f"policy must be one of: {', '.join(POLICIES)}")

    errors: list[dict[str, Any]] = []
    report: dict[str, Any] = {
        "valid": False,
        "errors": errors,
        "warnings": [],
        "policy": policy,
        "document": _document_meta(doc if isinstance(doc, dict) else {}),
        "items": _empty_bucket(),
        "locations": _empty_bucket(),
        "counts": {},
    }
    document = read_document(doc, errors, current_schema_version=current_schema_version)
    if document is None:
        return report, None

    existing = repo.export_state()
    # A stored row leaves out keys at their defaults; a document compared or
    # merged against it carries them, so the stored side is read in full.
    existing_items = {key: full_item_row(row) for key, row in existing["items"].items()}
    existing_locations = existing["locations"]

    target_locations = _plan_entities(
        incoming=document.locations,
        ids=document.location_ids,
        existing=existing_locations,
        bucket=report["locations"],
        policy=policy,
        canonical=_canonical_location,
        merge=lambda ex, inc: {**ex, **inc},  # locations: merge == replace (structural)
    )
    target_items = _plan_entities(
        incoming=document.items,
        ids=document.item_ids,
        existing=existing_items,
        bucket=report["items"],
        policy=policy,
        canonical=_canonical_item,
        merge=_merge_item,
    )
    target_items = {iid: _with_function_lists(d) for iid, d in target_items.items()}

    # After planning, which decides what lands in `add`, and before the paths
    # are recomputed, so a warning quotes the paths this inventory has now.
    report["warnings"] = name_collision_warnings(
        document,
        added_items=report["items"]["add"],
        added_locations=report["locations"]["add"],
        existing_items=existing_items,
        existing_locations=existing_locations,
    )

    _settle_item_references(target_items, errors)
    if errors:
        return report, None
    payload = _recompute_paths(target_items, target_locations, errors)
    if payload is None or errors:
        return report, None

    payload["statuses"] = _resolve_target_statuses(
        existing=existing["statuses"],
        incoming=document.statuses,
        items=target_items,
    )

    report["valid"] = True
    report["counts"] = {
        "items": _bucket_counts(report["items"]),
        "locations": _bucket_counts(report["locations"]),
    }
    return report, payload


def _resolve_target_statuses(
    *,
    existing: dict[str, Any],
    incoming: dict[str, dict[str, Any]],
    items: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """The document's definitions over the stored ones, plus one per unnamed slug. Nothing is
    deleted.
    """

    resolved = {slug: dict(definition) for slug, definition in existing.items()}
    resolved.update({slug: dict(definition) for slug, definition in incoming.items()})

    next_order = max((int(d.get("order", 0)) for d in resolved.values()), default=-1) + 1
    for item in items.values():
        slug = item.get("status", DEFAULT_ITEM_STATUS)
        if not isinstance(slug, str) or slug in resolved:
            continue
        resolved[slug] = {
            "slug": slug,
            "label": slug.replace("_", " ").capitalize(),
            "order": next_order,
        }
        next_order += 1
    return resolved


def referenced_attachments(payload: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    """Every (item id, attachment metadata) pair a planned payload references."""

    return [
        (str(item_id), entry)
        for item_id, item in payload["items"].items()
        for entry in item.get("attachments") or []
    ]


def _plan_entities(  # noqa: PLR0913 - cohesive planning parameters
    *,
    incoming: list[dict[str, Any]],
    ids: list[str],
    existing: dict[str, Any],
    bucket: dict[str, list[str]],
    policy: Policy,
    canonical: Callable[[dict[str, Any]], dict[str, Any]],
    merge: Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Classify each incoming entity into ``bucket``; returns the stored rows with it applied."""

    target = {eid: dict(row) for eid, row in existing.items()}
    for eid, inc in zip(ids, incoming, strict=True):
        if eid not in existing:
            bucket["add"].append(eid)
            target[eid] = dict(inc)
            continue
        stored = canonical(existing[eid])
        if canonical(inc) == stored:
            bucket["unchanged"].append(eid)
            continue
        if policy == "skip":
            bucket["conflict"].append(eid)
            continue
        if policy == "replace":
            bucket["update"].append(eid)
            target[eid] = dict(inc)
            continue
        # A merge unions collections, so a row holding less than the store is no change; taking its
        # older bookkeeping would roll the item back.
        merged = merge(dict(existing[eid]), dict(inc))
        if _without_bookkeeping(canonical(merged)) == _without_bookkeeping(stored):
            bucket["unchanged"].append(eid)
            continue
        bucket["update"].append(eid)
        target[eid] = merged
    return target


def _without_bookkeeping(canonical: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in canonical.items() if k not in _BOOKKEEPING_FIELDS}


def _document_meta(doc: dict[str, Any]) -> dict[str, Any]:
    sv = doc.get("schema_version")
    return {
        "haventory_export_version": doc.get("haventory_export_version"),
        "schema_version": int(sv) if isinstance(sv, int) and not isinstance(sv, bool) else None,
        "exported_at": doc.get("exported_at"),
        "integration_version": doc.get("integration_version"),
    }
