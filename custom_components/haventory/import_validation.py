"""Reading an import document: its envelope and every row, held to the rules of a write.

Refusals are collected rather than raised, so a client can show all of them at once. The free-text
and collection caps are not applied, since an older store can exceed them.
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from dataclasses import dataclass
from typing import Any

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
from .models import (
    ITEM_STATUSES,
    seed_status_definitions,
    serialize_status_definition,
    validate_attachment_meta,
    validate_status_definition,
)
from .timestamps import is_canonical_utc_timestamp
from .validation import (
    parse_uuid4,
    parse_uuid4_list,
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


FUNCTION_LISTS: tuple[str, ...] = ("checkouts", "inspections", "reminders")


# A document from before schema 6 names the one check-out, inspection and reminder in flat fields.
# Each note, and the key whose value says the function it belongs to is in use.
_NOTE_FUNCTIONS: tuple[tuple[str, str], ...] = (
    ("checkout_note", "checked_out"),
    ("inspection_note", "inspection_date"),
    ("reminder_note", "reminder_date"),
)


@dataclass(frozen=True, slots=True)
class ImportDocument:
    """A document every row of which passed; ``*_ids`` run parallel to the rows."""

    items: list[dict[str, Any]]
    item_ids: list[str]
    locations: list[dict[str, Any]]
    location_ids: list[str]
    statuses: dict[str, dict[str, Any]]


def read_document(
    doc: Any, errors: list[dict[str, Any]], *, current_schema_version: int | None
) -> ImportDocument | None:
    """The document's rows, or ``None`` with every refusal appended to ``errors``."""

    items, locations, envelope_errors = _parse_envelope(
        doc, current_schema_version=current_schema_version
    )
    errors.extend(envelope_errors)
    statuses = _parse_status_section(doc if isinstance(doc, dict) else {}, errors)
    if items is None or locations is None or errors:
        return None

    location_ids = [_validate_location_doc(i, d, errors) or "" for i, d in enumerate(locations)]
    # A slug the document does not define and no built-in names has no label.
    known_statuses = set(statuses) | set(ITEM_STATUSES)
    item_ids = [_validate_item_doc(i, d, errors, known_statuses) or "" for i, d in enumerate(items)]
    _check_duplicate_ids(item_ids, "items", errors)
    _check_duplicate_ids(location_ids, "locations", errors)
    if errors:
        return None
    return ImportDocument(
        items=[_with_parsed_lists(d) for d in items],
        item_ids=item_ids,
        locations=locations,
        location_ids=location_ids,
        statuses=statuses,
    )


def error_at(path: str, message: str) -> dict[str, Any]:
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
        errors.append({**error_at(path, str(exc)), **translation_fields(exc)})
        return None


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
        errors.append(error_at("statuses", "statuses must be an array of objects"))
        return {}

    parsed: dict[str, dict[str, Any]] = {}
    for idx, entry in enumerate(entries):
        definition = _collect(errors, f"statuses[{idx}]", validate_status_definition, entry)
        if definition is not None:
            parsed[definition.slug] = serialize_status_definition(definition)
    return parsed


def _require_backup(doc: Any) -> dict[str, Any]:
    """The document, or a refusal of any other JSON file: every export carries both versions."""

    if not isinstance(doc, dict) or not doc.keys() & {"haventory_export_version", "schema_version"}:
        raise ValidationError("document is not a HAventory export", key="import_not_a_backup")
    return doc


def _parse_envelope(
    doc: Any,
    *,
    current_schema_version: int | None,
) -> tuple[list[dict[str, Any]] | None, list[dict[str, Any]] | None, list[dict[str, str]]]:
    """Validate the envelope. Returns (items, locations, errors); the first two are ``None`` when
    unusable.
    """

    errors: list[dict[str, Any]] = []
    if _collect(errors, "document", _require_backup, doc) is None:
        return None, None, errors

    version = doc.get("haventory_export_version")
    if version is None:
        errors.append(error_at("haventory_export_version", "missing export version"))
    elif not isinstance(version, int) or isinstance(version, bool):
        errors.append(error_at("haventory_export_version", "export version must be an integer"))
    elif version > EXPORT_VERSION:
        errors.append(
            error_at(
                "haventory_export_version",
                f"unsupported export version {version} (this build supports {EXPORT_VERSION})",
            )
        )

    sv = doc.get("schema_version")
    if sv is None:
        errors.append(error_at("schema_version", "missing schema_version"))
    elif not isinstance(sv, int) or isinstance(sv, bool):
        errors.append(error_at("schema_version", "schema_version must be an integer"))
    elif current_schema_version is not None and sv > current_schema_version:
        errors.append(
            error_at(
                "schema_version",
                f"document schema version {sv} is newer than supported "
                f"({current_schema_version}); upgrade HAventory before importing",
            )
        )

    items = _entity_array(doc.get("items", []))
    if items is None:
        errors.append(error_at("items", "items must be an array of objects"))
    locations = _entity_array(doc.get("locations", []))
    if locations is None:
        errors.append(error_at("locations", "locations must be an array of objects"))

    return items, locations, errors


def _validate_uuid4(value: Any, path: str, errors: list[dict[str, Any]]) -> str | None:
    if not isinstance(value, str) or not value:
        errors.append(error_at(path, "must be a non-empty UUID v4 string"))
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
                error_at(
                    f"{base}.{ts_field}",
                    f"{ts_field} must be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)",
                )
            )
    _validate_functions_doc(base, doc, errors)
    return iid


def _validate_item_status_doc(
    base: str, doc: dict[str, Any], errors: list[dict[str, Any]], known: Collection[str]
) -> None:
    """Reject a present status the document does not define; an absent one is the default."""

    if "status" in doc and doc.get("status") not in known:
        errors.append(
            error_at(f"{base}.status", f"status must be one of: {', '.join(sorted(known))}")
        )


def _validate_attachments_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Validate every attachment entry, naming the one that fails."""

    raw = doc.get("attachments", [])
    if not isinstance(raw, list):
        errors.append(error_at(f"{base}.attachments", "attachments must be an array of objects"))
        return
    for idx, entry in enumerate(raw):
        _collect(errors, f"{base}.attachments[{idx}]", validate_attachment_meta, entry)


def _validate_tags_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Report a tag list that is not an array of strings; the caps do not apply."""

    tags = doc.get("tags", [])
    if not isinstance(tags, list) or any(not isinstance(t, str) for t in tags):
        errors.append(error_at(f"{base}.tags", "tags must be an array of strings"))


def _validate_custom_fields_doc(
    base: str, doc: dict[str, Any], errors: list[dict[str, Any]]
) -> None:
    """Report every custom-field key or value of the wrong shape; the caps do not apply."""

    cf = doc.get("custom_fields", {})
    if not isinstance(cf, dict):
        errors.append(error_at(f"{base}.custom_fields", "custom_fields must be an object"))
        return
    for k, v in cf.items():
        if not isinstance(k, str) or not k:
            errors.append(
                error_at(f"{base}.custom_fields", "custom_fields keys must be non-empty strings")
            )
        elif not isinstance(v, str | int | float | bool):
            errors.append(
                error_at(f"{base}.custom_fields.{k}", "custom_fields values must be scalar")
            )


def _validate_functions_doc(base: str, doc: dict[str, Any], errors: list[dict[str, Any]]) -> None:
    """Hold each check-out, inspection and reminder to the rules of a write, from the lists or,
    in an older document, from the flat fields. A list wins over the flat fields beside it.
    """

    for name in FUNCTION_LISTS:
        if name not in doc:
            continue
        raw = doc[name]
        if not isinstance(raw, list):
            errors.append(error_at(f"{base}.{name}", f"{name} must be an array of objects"))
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
        errors.append(
            error_at(f"{base}.{note_field}", f"{note_field} needs its function to be in use")
        )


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
                error_at(
                    f"{base}.reminder_anchor", "reminder_anchor requires a reminder_date to lead to"
                )
            )
        elif isinstance(reminder_date, str) and anchor > reminder_date:
            errors.append(
                error_at(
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


def _check_duplicate_ids(ids: list[str], label: str, errors: list[dict[str, Any]]) -> None:
    seen: set[str] = set()
    for eid in ids:
        if not eid:
            continue
        if eid in seen:
            errors.append(error_at(label, f"duplicate id in document: {eid}"))
        seen.add(eid)


def parsed_functions(name: str, entries: list[Any]) -> list[dict[str, Any]]:
    """Validated entries of one list as they are stored: trimmed, in order, each with its id."""

    if name == "checkouts":
        return [serialize_checkout(c) for c in checkouts_in_order(map(parse_checkout, entries))]
    if name == "inspections":
        return [serialize_inspection(i) for i in dated_in_order(map(parse_inspection, entries))]
    return [serialize_reminder(r) for r in dated_in_order(map(parse_exported_reminder, entries))]


def _with_parsed_lists(doc: dict[str, Any]) -> dict[str, Any]:
    """A validated row with its lists as they are stored; one with none is left as it is."""

    return {
        **doc,
        **{name: parsed_functions(name, doc[name]) for name in FUNCTION_LISTS if name in doc},
    }
