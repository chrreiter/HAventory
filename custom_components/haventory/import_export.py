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
metadata only. Write-path rules are enforced, but the free-text and collection caps are not, since
an older store can exceed them.

Conflict policies, for ids already present:

* ``skip``: keep the existing entity.
* ``replace``: overwrite it with the incoming one.
* ``merge``: scalars from incoming, ``tags`` unioned, ``custom_fields`` merged (incoming wins per
  key).
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from typing import Any, Literal

from .const import INTEGRATION_VERSION
from .exceptions import ValidationError, translation_fields
from .item_functions import (
    checkouts_in_order,
    dated_in_order,
    parse_checkout,
    parse_exported_reminder,
    parse_inspection,
    require_distinct_ids,
    serialize_checkout,
    serialize_inspection,
    serialize_reminder,
    validate_reminder_interval,
    validate_reminder_rules,
)
from .location_paths import build_location_path_from_map
from .models import (
    DEFAULT_ITEM_STATUS,
    EMPTY_LOCATION_PATH,
    ITEM_STATUSES,
    Location,
    full_item_row,
    seed_status_definitions,
    serialize_status_definition,
    serialize_status_definitions,
    validate_attachment_meta,
    validate_status_definition,
)
from .query import ItemFilter
from .repository import Repository
from .text import normalize_text_for_sort
from .timestamps import is_canonical_utc_timestamp, iso_utc_now, monotonic_timestamp_after
from .validation import (
    CONTAINER_MAX_DEPTH,
    normalize_tags,
    parse_uuid4,
    parse_uuid4_list,
    require_reference,
    require_single_placement,
    validate_area_id,
    validate_due_date_rules,
    validate_low_stock_threshold,
    validate_note,
    validate_optional_date,
    validate_optional_text,
    validate_quantity,
    validate_write_name,
)

# The document envelope's version, independent of the storage ``schema_version``.
EXPORT_VERSION: int = 1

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
# A document from before schema 6 names the one check-out, inspection and reminder in flat fields.
# Each note, and the key whose value says the function it belongs to is in use.
_NOTE_FUNCTIONS: tuple[tuple[str, str], ...] = (
    ("checkout_note", "checked_out"),
    ("inspection_note", "inspection_date"),
    ("reminder_note", "reminder_date"),
)
_FUNCTION_LISTS: tuple[str, ...] = ("checkouts", "inspections", "reminders")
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


def _err(path: str, message: str) -> dict[str, Any]:
    return {"path": path, "message": message}


def _collect[T](
    errors: list[dict[str, Any]],
    path: str,
    validator: Callable[..., T],
    /,
    *args: Any,
    **kwargs: Any,
) -> T | None:
    """Run a write-path validator, collecting its refusal at ``path``; returns the value or
    ``None``.
    """

    try:
        return validator(*args, **kwargs)
    except ValidationError as exc:
        # The key travels with the row, so a client can word it in its own language.
        errors.append({**_err(path, str(exc)), **translation_fields(exc)})
        return None


def _warn(code: str, path: str, message: str, **fields: Any) -> dict[str, Any]:
    """One non-blocking finding about a valid document; ``code`` names its kind."""

    return {"code": code, "path": path, "message": message, **fields}


def _entity_array(value: Any) -> list[dict[str, Any]] | None:
    """An entity section as an array of objects, or ``None`` when it is not one."""

    if isinstance(value, list) and all(isinstance(v, dict) for v in value):
        return list(value)
    return None


def _parse_status_section(
    doc: dict[str, Any], errors: list[dict[str, Any]]
) -> dict[str, dict[str, Any]]:
    """Read the document's ``statuses`` section; an absent one means the built-ins."""

    raw = doc.get("statuses")
    if raw is None:
        return {
            slug: serialize_status_definition(definition)
            for slug, definition in seed_status_definitions().items()
        }

    entries = _entity_array(raw)
    if entries is None:
        errors.append(_err("statuses", "statuses must be an array of objects"))
        return {}

    parsed: dict[str, dict[str, Any]] = {}
    for idx, entry in enumerate(entries):
        definition = _collect(errors, f"statuses[{idx}]", validate_status_definition, entry)
        if definition is not None:
            parsed[definition.slug] = serialize_status_definition(definition)
    return parsed


def _parse_envelope(
    doc: Any,
    *,
    current_schema_version: int | None,
) -> tuple[list[dict[str, Any]] | None, list[dict[str, Any]] | None, list[dict[str, str]]]:
    """Validate the envelope. Returns (items, locations, errors); the first two are ``None`` when
    unusable.
    """

    errors: list[dict[str, Any]] = []
    if not isinstance(doc, dict):
        return None, None, [_err("document", "document must be a JSON object")]

    version = doc.get("haventory_export_version")
    if version is None:
        errors.append(_err("haventory_export_version", "missing export version"))
    elif not isinstance(version, int) or isinstance(version, bool):
        errors.append(_err("haventory_export_version", "export version must be an integer"))
    elif version > EXPORT_VERSION:
        errors.append(
            _err(
                "haventory_export_version",
                f"unsupported export version {version} (this build supports {EXPORT_VERSION})",
            )
        )

    sv = doc.get("schema_version")
    if sv is None:
        errors.append(_err("schema_version", "missing schema_version"))
    elif not isinstance(sv, int) or isinstance(sv, bool):
        errors.append(_err("schema_version", "schema_version must be an integer"))
    elif current_schema_version is not None and sv > current_schema_version:
        errors.append(
            _err(
                "schema_version",
                f"document schema version {sv} is newer than supported "
                f"({current_schema_version}); upgrade HAventory before importing",
            )
        )

    items = _entity_array(doc.get("items", []))
    if items is None:
        errors.append(_err("items", "items must be an array of objects"))
    locations = _entity_array(doc.get("locations", []))
    if locations is None:
        errors.append(_err("locations", "locations must be an array of objects"))

    return items, locations, errors


def _validate_uuid4(value: Any, path: str, errors: list[dict[str, Any]]) -> str | None:
    if not isinstance(value, str) or not value:
        errors.append(_err(path, "must be a non-empty UUID v4 string"))
        return None
    if _collect(errors, path, parse_uuid4, value, field_name=path) is None:
        return None
    return value


def _validate_location_doc(
    idx: int, doc: dict[str, Any], errors: list[dict[str, Any]]
) -> str | None:
    base = f"locations[{idx}]"
    lid = _validate_uuid4(doc.get("id"), f"{base}.id", errors)
    _collect(errors, f"{base}.name", validate_write_name, doc.get("name"))
    parent_id = doc.get("parent_id")
    if parent_id is not None:
        _validate_uuid4(parent_id, f"{base}.parent_id", errors)
    _collect(errors, f"{base}.area_id", validate_optional_text, doc.get("area_id"), "area_id")
    return lid


def _validate_item_status_doc(
    base: str, doc: dict[str, Any], errors: list[dict[str, Any]], known: Collection[str]
) -> None:
    """Reject a present status the document does not define; an absent one is the default."""

    if "status" in doc and doc.get("status") not in known:
        errors.append(_err(f"{base}.status", f"status must be one of: {', '.join(sorted(known))}"))


def _validate_attachments_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Validate every attachment entry, naming the one that fails."""

    raw = doc.get("attachments", [])
    if not isinstance(raw, list):
        errors.append(_err(f"{base}.attachments", "attachments must be an array of objects"))
        return
    for idx, entry in enumerate(raw):
        _collect(errors, f"{base}.attachments[{idx}]", validate_attachment_meta, entry)


def _validate_tags_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Report a tag list that is not an array of strings; the caps do not apply."""

    tags = doc.get("tags", [])
    if not isinstance(tags, list) or any(not isinstance(t, str) for t in tags):
        errors.append(_err(f"{base}.tags", "tags must be an array of strings"))


def _validate_custom_fields_doc(
    base: str, doc: dict[str, Any], errors: list[dict[str, Any]]
) -> None:
    """Report every custom-field key or value of the wrong shape; the caps do not apply."""

    cf = doc.get("custom_fields", {})
    if not isinstance(cf, dict):
        errors.append(_err(f"{base}.custom_fields", "custom_fields must be an object"))
        return
    for k, v in cf.items():
        if not isinstance(k, str) or not k:
            errors.append(
                _err(f"{base}.custom_fields", "custom_fields keys must be non-empty strings")
            )
        elif not isinstance(v, str | int | float | bool):
            errors.append(_err(f"{base}.custom_fields.{k}", "custom_fields values must be scalar"))


def _validate_item_doc(
    idx: int, doc: dict[str, Any], errors: list[dict[str, Any]], known_statuses: Collection[str]
) -> str | None:
    base = f"items[{idx}]"
    iid = _validate_uuid4(doc.get("id"), f"{base}.id", errors)
    # Every release has enforced the name cap; the free-text fields go uncapped.
    _collect(errors, f"{base}.name", validate_write_name, doc.get("name"))
    _collect(
        errors, f"{base}.description", validate_optional_text, doc.get("description"), "description"
    )
    _collect(errors, f"{base}.category", validate_optional_text, doc.get("category"), "category")
    # An absent quantity loads as one, so the default is what gets checked.
    _collect(errors, f"{base}.quantity", validate_quantity, doc.get("quantity", 1))
    _collect(
        errors,
        f"{base}.low_stock_threshold",
        validate_low_stock_threshold,
        doc.get("low_stock_threshold"),
    )
    _validate_item_status_doc(base, doc, errors, known_statuses)
    _validate_attachments_doc(base, doc, errors)
    loc_id = doc.get("location_id")
    if loc_id is not None:
        _validate_uuid4(loc_id, f"{base}.location_id", errors)
    # Not checked against Home Assistant's areas: an export may come from another install.
    area_id = _collect(errors, f"{base}.area_id", validate_area_id, doc.get("area_id"))
    container_id = doc.get("container_id")
    if container_id is not None:
        _validate_uuid4(container_id, f"{base}.container_id", errors)
    # The error lands on the last placement field the row set, so it never names one it left out.
    conflict_field = "container_id" if container_id is not None else "area_id"
    _collect(
        errors, f"{base}.{conflict_field}", require_single_placement, loc_id, area_id, container_id
    )
    _collect(
        errors,
        f"{base}.related_ids",
        parse_uuid4_list,
        doc.get("related_ids"),
        field_name="related_ids",
    )
    _validate_tags_doc(base, doc, errors)
    _validate_custom_fields_doc(base, doc, errors)
    # Sorting and range filters compare timestamps as text, so a present one must
    # be canonical; an absent one is backfilled on load.
    for ts_field in ("created_at", "updated_at"):
        if ts_field in doc and not is_canonical_utc_timestamp(doc.get(ts_field)):
            errors.append(
                _err(
                    f"{base}.{ts_field}",
                    f"{ts_field} must be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)",
                )
            )
    _validate_functions_doc(base, doc, errors)
    return iid


def _validate_functions_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Hold each check-out, inspection and reminder to the rules of a write, from the lists or,
    in an older document, from the flat fields. A list wins over the flat fields beside it.
    """

    for name in _FUNCTION_LISTS:
        if name not in doc:
            continue
        raw = doc[name]
        if not isinstance(raw, list):
            errors.append(_err(f"{base}.{name}", f"{name} must be an array of objects"))
            continue
        parse = _PARSE_ENTRY[name]
        entries = [
            _collect(errors, f"{base}.{name}[{idx}]", parse, entry) for idx, entry in enumerate(raw)
        ]
        read = [entry for entry in entries if entry is not None]
        _collect(errors, f"{base}.{name}", require_distinct_ids, read, field=name)

    if "checkouts" not in doc:
        _collect(
            errors,
            f"{base}.due_date",
            validate_due_date_rules,
            checked_out=bool(doc.get("checked_out", False)),
            due_date=doc.get("due_date"),
        )
        _validate_note_doc(base, doc, errors, *_NOTE_FUNCTIONS[0])
    if "inspections" not in doc:
        _collect(
            errors,
            f"{base}.inspection_date",
            validate_optional_date,
            doc.get("inspection_date"),
            field_name="inspection_date",
        )
        _validate_note_doc(base, doc, errors, *_NOTE_FUNCTIONS[1])
    if "reminders" not in doc:
        _validate_reminder_doc(base, doc, errors)
        _validate_note_doc(base, doc, errors, *_NOTE_FUNCTIONS[2])


_PARSE_ENTRY: dict[str, Callable[[object], Any]] = {
    "checkouts": parse_checkout,
    "inspections": parse_inspection,
    "reminders": parse_exported_reminder,
}


def _parsed_functions(name: str, entries: list[Any]) -> list[dict[str, Any]]:
    """Validated entries of one list as they are stored: trimmed, in order, each with its id."""

    if name == "checkouts":
        return [serialize_checkout(c) for c in checkouts_in_order(map(parse_checkout, entries))]
    if name == "inspections":
        return [serialize_inspection(i) for i in dated_in_order(map(parse_inspection, entries))]
    return [serialize_reminder(r) for r in dated_in_order(map(parse_exported_reminder, entries))]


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
    return [] if entry is None else _parsed_functions(name, [entry])


def _with_parsed_lists(doc: dict[str, Any]) -> dict[str, Any]:
    """A validated row with its lists as they are stored; one with none is left as it is."""

    return {
        **doc,
        **{name: _parsed_functions(name, doc[name]) for name in _FUNCTION_LISTS if name in doc},
    }


def _with_function_lists(row: dict[str, Any]) -> dict[str, Any]:
    """A planned row with all three lists, read from an older document's flat fields."""

    return {**row, **{name: _function_list(name, row) or [] for name in _FUNCTION_LISTS}}


def _validate_note_doc(
    base: str, doc: dict[str, Any], errors: list[dict[str, Any]], note_field: str, function_key: str
) -> None:
    """Hold a flat note to the rule a write enforces: one line, and only while its function is in
    use.
    """

    note = _collect(
        errors, f"{base}.{note_field}", validate_note, doc.get(note_field), field_name=note_field
    )
    if note is not None and not doc.get(function_key):
        errors.append(_err(f"{base}.{note_field}", f"{note_field} needs its function to be in use"))


def _validate_reminder_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Validate an imported reminder strictly, so a misspelled unit is refused rather than loaded
    as no recurrence.
    """

    reminder_date = doc.get("reminder_date")
    interval = doc.get("reminder_interval")
    anchor = doc.get("reminder_anchor")
    reported = len(errors)

    _collect(
        errors,
        f"{base}.reminder_date",
        validate_optional_date,
        reminder_date,
        field_name="reminder_date",
    )
    if anchor is not None and (
        _collect(
            errors,
            f"{base}.reminder_anchor",
            validate_optional_date,
            anchor,
            field_name="reminder_anchor",
        )
        is not None
    ):
        # An absent anchor reads as the date; one beyond it leads nowhere.
        if reminder_date is None:
            errors.append(
                _err(
                    f"{base}.reminder_anchor", "reminder_anchor requires a reminder_date to lead to"
                )
            )
        elif isinstance(reminder_date, str) and anchor > reminder_date:
            errors.append(
                _err(
                    f"{base}.reminder_anchor",
                    "reminder_anchor must not be later than reminder_date",
                )
            )
    _collect(errors, f"{base}.reminder_interval", validate_reminder_interval, interval)
    if len(errors) > reported:
        return

    # The interval is the half that is wrong when the pair rule fires.
    _collect(
        errors,
        f"{base}.reminder_interval",
        validate_reminder_rules,
        reminder_date=reminder_date,
        reminder_interval=interval,
    )


def _canonical_item(doc: dict[str, Any]) -> dict[str, Any]:
    """An item document's source-of-truth fields, absent ones read as a load would."""

    out: dict[str, Any] = {}
    for f in _ITEM_SOURCE_FIELDS:
        if f == "tags":
            out[f] = normalize_tags(doc.get("tags") or [])
        elif f == "custom_fields":
            out[f] = dict(doc.get("custom_fields") or {})
        elif f in _FUNCTION_LISTS:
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
        elif f in _FUNCTION_LISTS:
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
        {**_err(f"items[{iid}].container_id", str(exc)), **translation_fields(exc)}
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
            errors.append(_err(f"locations[{lid}].parent_id", str(exc)))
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
                    {**_err(f"items[{iid}].location_id", str(exc)), **translation_fields(exc)}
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


#: Stored entries a collision warning quotes by name before it counts the rest.
COLLISION_LABELS_SHOWN = 3


def _quoted_path(entry: dict[str, Any], key: str) -> str:
    path = entry.get(key)
    display = path.get("display_path") if isinstance(path, dict) else None
    return display if isinstance(display, str) and display else ""


def _join_phrases(phrases: list[str]) -> str:
    if len(phrases) == 1:
        return phrases[0]
    return f"{', '.join(phrases[:-1])} and {phrases[-1]}"


def _describe_incoming_item(doc: dict[str, Any], name: str) -> str:
    """Name the incoming item and where the document puts it."""

    where = _quoted_path(doc, "location_path")
    return f'"{name}" in "{where}"' if where else f'"{name}"'


def _describe_incoming_location(doc: dict[str, Any], name: str) -> str:
    return f'"{_quoted_path(doc, "path") or name}"'


def _describe_stored_item(_stored: dict[str, Any]) -> str:
    """An item has no path of its own; the count and the ids are the handle."""

    return ""


def _describe_stored_location(stored: dict[str, Any]) -> str:
    return f'"{path}"' if (path := _quoted_path(stored, "path")) else ""


def _collision_message(*, subject: str, kind: str, stored_labels: list[str]) -> str:
    """One sentence naming both sides of a name collision; the first few stored entities are
    named, all are counted.
    """

    total = len(stored_labels)
    plural = total > 1
    ids_phrase = "under different ids" if plural else "under a different id"

    quotable = [label for label in stored_labels if label]
    if quotable:
        shown = quotable[:COLLISION_LABELS_SHOWN]
        rest = total - len(shown)
        more = f", and {rest} more" if rest > 0 else ""
        verb = "are" if plural else "is"
        already = f"{_join_phrases(shown)}{more} {verb} already here"
    else:
        article = "an" if kind[0] in "aeiou" else "a"
        counted_kind = f"{total} {kind}s" if plural else f"{article} {kind}"
        verb = "go" if plural else "goes"
        already = f"{counted_kind} here already {verb} by that name"

    return f"{subject} would be added while {already}, {ids_phrase}."


def _name_collision_warnings(  # noqa: PLR0913 - one document side, one stored side
    *,
    label: str,
    kind: str,
    added_ids: list[str],
    incoming: list[dict[str, Any]],
    ids: list[str],
    existing: dict[str, Any],
    describe_stored: Callable[[dict[str, Any]], str],
    describe_incoming: Callable[[dict[str, Any], str], str],
) -> list[dict[str, Any]]:
    """Flag incoming entities about to be added under a stored entity's name.

    Identity is the id, so a rebuilt-by-hand tree would duplicate rather than merge. Only ``add`` is
    checked; names compare under ``normalize_text_for_sort``.
    """

    if not added_ids:
        return []

    stored_by_name: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for stored_id, stored in existing.items():
        name = stored.get("name")
        if isinstance(name, str) and name.strip():
            stored_by_name.setdefault(normalize_text_for_sort(name), []).append(
                (str(stored_id), stored)
            )

    index_by_id = {eid: idx for idx, eid in enumerate(ids) if eid}
    warnings: list[dict[str, Any]] = []
    for eid in added_ids:
        idx = index_by_id[eid]
        doc = incoming[idx]
        name = doc.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        matches = stored_by_name.get(normalize_text_for_sort(name))
        if not matches:
            continue
        # Ordered by what the message shows, independent of repository order.
        ordered = sorted(matches, key=lambda match: (describe_stored(match[1]), match[0]))
        warnings.append(
            _warn(
                "name_collision",
                f"{label}[{idx}]",
                _collision_message(
                    subject=describe_incoming(doc, name.strip()),
                    kind=kind,
                    stored_labels=[describe_stored(stored) for _, stored in ordered],
                ),
                name=name.strip(),
                existing_ids=[stored_id for stored_id, _ in ordered],
            )
        )
    return warnings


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

    warnings: list[dict[str, Any]] = []
    items_in, locations_in, errors = _parse_envelope(
        doc, current_schema_version=current_schema_version
    )
    statuses_in = _parse_status_section(doc if isinstance(doc, dict) else {}, errors)
    report: dict[str, Any] = {
        "valid": False,
        "errors": errors,
        "warnings": warnings,
        "policy": policy,
        "document": _document_meta(doc if isinstance(doc, dict) else {}),
        "items": _empty_bucket(),
        "locations": _empty_bucket(),
        "counts": {},
    }
    if items_in is None or locations_in is None or errors:
        return report, None

    loc_ids = [_validate_location_doc(i, d, errors) or "" for i, d in enumerate(locations_in)]
    # A slug the document does not define and no built-in names has no label.
    known_statuses = set(statuses_in) | set(ITEM_STATUSES)
    item_ids = [
        _validate_item_doc(i, d, errors, known_statuses) or "" for i, d in enumerate(items_in)
    ]
    _check_duplicate_ids(item_ids, "items", errors)
    _check_duplicate_ids(loc_ids, "locations", errors)

    if errors:
        return report, None
    items_in = [_with_parsed_lists(d) for d in items_in]

    existing = repo.export_state()
    # A stored row leaves out keys at their defaults; a document compared or
    # merged against it carries them, so the stored side is read in full.
    existing_items = {key: full_item_row(row) for key, row in existing["items"].items()}
    existing_locations = existing["locations"]

    target_items = {iid: dict(d) for iid, d in existing_items.items()}
    target_locations = {lid: dict(d) for lid, d in existing_locations.items()}

    _plan_entities(
        incoming=locations_in,
        ids=loc_ids,
        existing=existing_locations,
        target=target_locations,
        bucket=report["locations"],
        policy=policy,
        canonical=_canonical_location,
        merge=lambda ex, inc: {**ex, **inc},  # locations: merge == replace (structural)
    )
    _plan_entities(
        incoming=items_in,
        ids=item_ids,
        existing=existing_items,
        target=target_items,
        bucket=report["items"],
        policy=policy,
        canonical=_canonical_item,
        merge=_merge_item,
    )

    target_items = {iid: _with_function_lists(d) for iid, d in target_items.items()}

    # After planning, which decides what lands in `add`, and before the paths
    # are recomputed, so a warning quotes the paths this inventory has now.
    warnings.extend(
        _name_collision_warnings(
            label="locations",
            kind="location",
            added_ids=report["locations"]["add"],
            incoming=locations_in,
            ids=loc_ids,
            existing=existing_locations,
            describe_stored=_describe_stored_location,
            describe_incoming=_describe_incoming_location,
        )
    )
    warnings.extend(
        _name_collision_warnings(
            label="items",
            kind="item",
            added_ids=report["items"]["add"],
            incoming=items_in,
            ids=item_ids,
            existing=existing_items,
            describe_stored=_describe_stored_item,
            describe_incoming=_describe_incoming_item,
        )
    )

    _settle_item_references(target_items, errors)
    if errors:
        return report, None
    payload = _recompute_paths(target_items, target_locations, errors)
    if payload is None or errors:
        return report, None

    payload["statuses"] = _resolve_target_statuses(
        existing=existing["statuses"],
        incoming=statuses_in,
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
    target: dict[str, dict[str, Any]],
    bucket: dict[str, list[str]],
    policy: Policy,
    canonical: Callable[[dict[str, Any]], dict[str, Any]],
    merge: Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]],
) -> None:
    """Classify each incoming entity and write the resolved form into ``target``."""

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


def _without_bookkeeping(canonical: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in canonical.items() if k not in _BOOKKEEPING_FIELDS}


def _check_duplicate_ids(ids: list[str], label: str, errors: list[dict[str, Any]]) -> None:
    seen: set[str] = set()
    for eid in ids:
        if not eid:
            continue
        if eid in seen:
            errors.append(_err(label, f"duplicate id in document: {eid}"))
        seen.add(eid)


def _document_meta(doc: dict[str, Any]) -> dict[str, Any]:
    sv = doc.get("schema_version")
    return {
        "haventory_export_version": doc.get("haventory_export_version"),
        "schema_version": int(sv) if isinstance(sv, int) and not isinstance(sv, bool) else None,
        "exported_at": doc.get("exported_at"),
        "integration_version": doc.get("integration_version"),
    }
