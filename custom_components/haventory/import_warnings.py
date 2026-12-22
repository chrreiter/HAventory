"""The warnings on a valid import document: a row about to be added beside one of the same name."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .import_validation import ImportDocument
from .text import normalize_text_for_sort

#: Stored entries a collision warning quotes by name before it counts the rest.
COLLISION_LABELS_SHOWN = 3


def name_collision_warnings(
    document: ImportDocument,
    *,
    added_items: list[str],
    added_locations: list[str],
    existing_items: dict[str, Any],
    existing_locations: dict[str, Any],
) -> list[dict[str, Any]]:
    """Flag every row about to be added under a stored entity's name, locations first."""

    return [
        *_collisions(
            label="locations",
            kind="location",
            added_ids=added_locations,
            incoming=document.locations,
            ids=document.location_ids,
            existing=existing_locations,
            describe_stored=_describe_stored_location,
            describe_incoming=_describe_incoming_location,
        ),
        *_collisions(
            label="items",
            kind="item",
            added_ids=added_items,
            incoming=document.items,
            ids=document.item_ids,
            existing=existing_items,
            describe_stored=_describe_stored_item,
            describe_incoming=_describe_incoming_item,
        ),
    ]


def _warn(code: str, path: str, message: str, **fields: Any) -> dict[str, Any]:
    """One non-blocking finding about a valid document; ``code`` names its kind."""

    return {"code": code, "path": path, "message": message, **fields}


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


def _collisions(  # noqa: PLR0913 - one document side, one stored side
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
    """The collisions of one kind of entity.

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
