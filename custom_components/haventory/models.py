"""The persisted shapes: items, locations, statuses, attachments and reminders. Free of I/O.

Records are frozen: a write swaps in a new record, since indexes and undo snapshots hold the old
one. Collections are tuples, except ``Item.custom_fields`` (a ``dict`` typed ``Mapping``, so records
stay deep-copyable).

``to_dict`` is the stored and exported form, except an item stores ``stored_form()``, which omits
``location_path`` and default-valued keys (``ITEM_ROW_TEMPLATE``). Readers refuse a row no write
could have written; an absent field reads as its default.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field, fields
from operator import attrgetter
from types import MappingProxyType
from typing import (
    Any,
    Final,
    Literal,
    TypeIs,
)

from .const import (
    DEFAULT_STATUS_COLOR,
    DEFAULT_STATUS_ICON,
    STATUS_ICONS,
)
from .exceptions import ValidationError
from .text import normalize_text_for_sort
from .timestamps import (
    is_canonical_utc_timestamp,
    iso_utc_now,
)
from .validation import (
    ATTACHMENT_TITLE_MAX_LENGTH,
    NAME_MAX_LENGTH,
    REMINDER_COUNT_MAX,
    REMINDER_UNITS,
    ScalarValue,
    parse_uuid4,
    validate_note,
    validate_optional_date,
    validate_required_name,
    validate_status_color,
    validate_status_slug,
)

# Slugs are data read from the store, not a Literal, so checks take the live `known_statuses`.
ItemStatus = str
ITEM_STATUSES: Final[tuple[ItemStatus, ...]] = ("ok", "missing", "needs_repair")
DEFAULT_ITEM_STATUS: Final[ItemStatus] = "ok"


# The kind picks the accepted MIME types and the per-item cap (`const.py`), and
# scopes ordering: position 0 of an item's pictures is its cover.
AttachmentKind = Literal["picture", "manual"]
ATTACHMENT_KINDS: Final[tuple[AttachmentKind, ...]] = ("picture", "manual")


@dataclass(frozen=True)
class LocationPath:
    """A location's path from the root, built from the tree and shared by the location and its
    items.

    Attributes:
        id_path: Location ids from root to leaf.
        name_path: Location names from root to leaf.
        display_path: Human-readable path, e.g. "Garage / Shelf A / Bin 3".
        sort_key: Case-insensitive sort key.
    """

    id_path: tuple[uuid.UUID, ...]
    name_path: tuple[str, ...]
    display_path: str
    sort_key: str
    # What `wire_form` built. Outside equality and `repr`.
    _wire_form: dict[str, Any] | None = field(default=None, init=False, repr=False, compare=False)

    def wire_form(self) -> dict[str, Any]:
        """``to_dict()``, built once per path and shared by every item in the location. Do not
        mutate.
        """

        cached = self._wire_form
        if cached is None:
            cached = self.to_dict()
            object.__setattr__(self, "_wire_form", cached)
        return cached

    def to_dict(self) -> dict[str, Any]:
        """The serialized shape, with lists a caller may edit."""

        return {
            "id_path": [str(entry) for entry in self.id_path],
            "name_path": list(self.name_path),
            "display_path": self.display_path,
            "sort_key": self.sort_key,
        }

    @classmethod
    def from_dict(cls, data: object) -> LocationPath:
        """Read back what ``to_dict`` wrote; ``None`` is the empty path. ``sort_key`` is
        re-derived, not read.
        """

        if data is None:
            return EMPTY_LOCATION_PATH
        if not isinstance(data, Mapping):
            raise ValidationError("a location path must be an object")
        display = str(data.get("display_path", ""))
        return cls(
            id_path=tuple(
                parse_uuid4(str(entry), field_name="path.id_path")
                for entry in (data.get("id_path") or [])
            ),
            name_path=tuple(data.get("name_path") or ()),
            display_path=display,
            sort_key=normalize_text_for_sort(display),
        )


EMPTY_LOCATION_PATH: Final = LocationPath(id_path=(), name_path=(), display_path="", sort_key="")


@dataclass(frozen=True, slots=True)
class ContainerRef:
    """One item an item sits inside, as its path names it."""

    id: uuid.UUID
    name: str


@dataclass(frozen=True, slots=True)
class Containment:
    """Where a contained item is, derived from its containers and never saved.

    ``path`` runs outermost first; ``location_id`` and ``area_id`` are the outermost container's.
    """

    path: tuple[ContainerRef, ...]
    location_id: uuid.UUID | None
    area_id: str | None


@dataclass(frozen=True)
class Location:
    """Persisted shape for a location node."""

    id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str
    area_id: str | None = None
    path: LocationPath = EMPTY_LOCATION_PATH

    def to_dict(self) -> dict[str, Any]:
        """The one serialized shape: store, export document and wire alike."""

        return {
            "id": str(self.id),
            "name": self.name,
            "parent_id": str(self.parent_id) if self.parent_id is not None else None,
            "area_id": self.area_id,
            "path": self.path.to_dict(),
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, Any], *, fallback_id: str | None = None) -> Location:
        """Read back what ``to_dict`` wrote. ``fallback_id`` is the storage key, for a row with
        no ``id``.
        """

        parent_id = data.get("parent_id")
        area_id = data.get("area_id")
        return cls(
            id=parse_uuid4(str(data.get("id", fallback_id)), field_name="location.id"),
            parent_id=(
                parse_uuid4(str(parent_id), field_name="location.parent_id")
                if parent_id is not None
                else None
            ),
            name=validate_required_name(data.get("name")),
            area_id=str(area_id) if area_id is not None else None,
            path=LocationPath.from_dict(data.get("path")),
        )


@dataclass(frozen=True)
class StatusDefinition:
    """One status definition. Items store the immutable ``slug``, so renaming ``label`` rewrites
    nothing.
    """

    slug: str
    label: str
    order: int = 0
    # A token the card resolves against the active theme, or a literal `#rrggbb`.
    color: str = DEFAULT_STATUS_COLOR
    icon: str = DEFAULT_STATUS_ICON


@dataclass(frozen=True)
class AttachmentMeta:
    """Metadata for one file attached to an item; the bytes live in ``media.py``."""

    id: uuid.UUID
    kind: AttachmentKind
    filename: str
    mime: str
    size: int
    uploaded_at: str
    # Empty means "show the filename".
    title: str = ""
    # Position among the item's attachments of the same kind; picture 0 is the cover.
    order: int = 0


@dataclass(frozen=True, slots=True)
class ReminderInterval:
    """How far apart a reminder's occurrences fall. Frozen, so items can share one."""

    unit: str
    count: int


# Slotted, with memos declared as fields: attributes added after construction slow every read, which
# costs more than the memos save at 10k items.
@dataclass(frozen=True, slots=True)
class Item:
    """Persisted shape for an inventory item."""

    id: uuid.UUID
    name: str
    description: str | None = None
    quantity: int = 1
    status: ItemStatus = DEFAULT_ITEM_STATUS
    checked_out: bool = False
    due_date: str | None = None  # YYYY-MM-DD
    # One line each, and only while the function they belong to is in use
    # (checked out, an inspection date, a reminder date).
    checkout_note: str | None = None
    inspection_date: str | None = None  # YYYY-MM-DD
    inspection_note: str | None = None
    # `reminder_date` is the next unmarked occurrence and moves on a bump; `reminder_anchor` stays,
    # so a 31st series returns to the 31st. Both or neither.
    reminder_date: str | None = None  # YYYY-MM-DD
    reminder_anchor: str | None = None  # YYYY-MM-DD
    reminder_interval: ReminderInterval | None = None
    reminder_note: str | None = None
    location_id: uuid.UUID | None = None
    # One placement at a time: location, area, container or none. In a location the area comes from
    # the tree, so this is None.
    area_id: str | None = None
    # The item this one sits inside. Its place is then the container's, which
    # `containment` carries.
    container_id: uuid.UUID | None = None
    tags: tuple[str, ...] = ()
    category: str | None = None
    low_stock_threshold: int | None = None
    # Shared between an item and the next version of it, so never edited.
    custom_fields: Mapping[str, ScalarValue] = field(default_factory=dict)
    # The items linked to this one, sorted. A link is saved on both items.
    related_ids: tuple[uuid.UUID, ...] = ()
    created_at: str = field(default_factory=iso_utc_now)
    updated_at: str = field(default_factory=iso_utc_now)
    version: int = 1
    location_path: LocationPath = EMPTY_LOCATION_PATH
    # Derived on every write and load, never saved; None while `container_id` is.
    containment: Containment | None = None
    # Absent from ItemCreate / ItemUpdate: only the attachment commands write it.
    attachments: tuple[AttachmentMeta, ...] = ()
    # Memos for `stored_form`, `search_text` and `name_sort_key`. Excluded from equality and `repr`;
    # reset by `dataclasses.replace`.
    _stored_form: dict[str, Any] | None = field(default=None, init=False, repr=False, compare=False)
    _search_text: str | None = field(default=None, init=False, repr=False, compare=False)
    _name_sort_key: str | None = field(default=None, init=False, repr=False, compare=False)

    def with_location_path(self, path: LocationPath) -> Item:
        """This item under a recomputed path.

        Copies fields directly because `dataclasses.replace` is much slower across a large rename.
        The search text memo is reset; the stored form and name key carry over.
        """

        moved = object.__new__(Item)
        for name, value in zip(_ITEM_COPIED_FIELDS, _read_copied_fields(self), strict=True):
            object.__setattr__(moved, name, value)
        object.__setattr__(moved, "location_path", path)
        object.__setattr__(moved, "_stored_form", self._stored_form)
        object.__setattr__(moved, "_search_text", None)
        object.__setattr__(moved, "_name_sort_key", self._name_sort_key)
        return moved

    @property
    def placed_location_id(self) -> uuid.UUID | None:
        """The location the item is in, directly or through its containers."""

        if self.container_id is None:
            return self.location_id
        return self.containment.location_id if self.containment is not None else None

    @property
    def placed_area_id(self) -> str | None:
        """The item's area, direct or through its outermost container; ``None`` when in a
        location.
        """

        if self.container_id is None:
            return self.area_id
        return self.containment.area_id if self.containment is not None else None

    @property
    def container_path(self) -> tuple[ContainerRef, ...]:
        return self.containment.path if self.containment is not None else ()

    def with_containment(self, containment: Containment | None, path: LocationPath) -> Item:
        """This item under re-derived containment; ``version`` and ``updated_at`` stay put."""

        moved = self.with_location_path(path)
        object.__setattr__(moved, "containment", containment)
        return moved

    def stored_form(self) -> dict[str, Any]:
        """The saved row, memoized: ``to_dict()`` minus ``location_path`` and default-valued keys.

        Rebuilding rows is most of a large save's cost. Valid while the frozen record is held;
        shared, do not mutate.
        """

        cached = self._stored_form
        if cached is None:
            cached = self._stored_row()
            object.__setattr__(self, "_stored_form", cached)
        return cached

    def search_text(self) -> str:
        """The folded text ``q`` matches against, memoized: name, description, category, path,
        container names, tags and notes.
        """

        cached = self._search_text
        if cached is None:
            cached = normalize_text_for_sort(
                " ".join(
                    [
                        self.name or "",
                        self.description or "",
                        self.category or "",
                        self.location_path.display_path or "",
                        " ".join(ref.name for ref in self.container_path),
                        " ".join(self.tags),
                        self.checkout_note or "",
                        self.inspection_note or "",
                        self.reminder_note or "",
                    ]
                )
            )
            object.__setattr__(self, "_search_text", cached)
        return cached

    def name_sort_key(self) -> str:
        """The folded name for name sorting, memoized; folding is most of a name sort's cost."""

        cached = self._name_sort_key
        if cached is None:
            cached = normalize_text_for_sort(self.name)
            object.__setattr__(self, "_name_sort_key", cached)
        return cached

    def to_dict(self) -> dict[str, Any]:
        """The exported shape: the saved row plus ``location_path``."""

        row = self._row()
        # The exported order puts the path before the attachments.
        attachments = row.pop("attachments")
        row["location_path"] = self.location_path.to_dict()
        row["attachments"] = attachments
        return row

    def _row(self) -> dict[str, Any]:
        """Every field but the derived ones, in new lists a caller may edit."""

        return {
            "id": str(self.id),
            "name": self.name,
            "description": self.description,
            "quantity": int(self.quantity),
            "status": self.status,
            "checked_out": bool(self.checked_out),
            "due_date": self.due_date,
            "checkout_note": self.checkout_note,
            "inspection_date": self.inspection_date,
            "inspection_note": self.inspection_note,
            "reminder_date": self.reminder_date,
            "reminder_anchor": self.reminder_anchor,
            "reminder_interval": serialize_reminder_interval(self.reminder_interval),
            "reminder_note": self.reminder_note,
            "location_id": str(self.location_id) if self.location_id is not None else None,
            "area_id": self.area_id,
            "container_id": str(self.container_id) if self.container_id is not None else None,
            "tags": list(self.tags),
            "category": self.category,
            "low_stock_threshold": self.low_stock_threshold,
            "custom_fields": dict(self.custom_fields),
            "related_ids": [str(related) for related in self.related_ids],
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "version": int(self.version),
            "attachments": [serialize_attachment_meta(meta) for meta in self.attachments],
        }

    def _stored_row(self) -> dict[str, Any]:
        """``_row()`` without the keys that hold the value their absence loads as."""

        row = self._row()
        for key, default in _OMITTED_AT_DEFAULT:
            if row[key] == default:
                del row[key]
        return row

    @classmethod
    def from_dict(
        cls,
        data: Mapping[str, Any],
        *,
        known_statuses: Collection[str] = ITEM_STATUSES,
        fallback_id: str | None = None,
        locations_by_id: Mapping[str, Location] | None = None,
    ) -> Item:
        """Read back what ``to_dict`` wrote, refusing a row no write path wrote.

        ``known_statuses`` must be the live set, or custom statuses fall back to the default. A
        stored ``location_path`` is ignored; the path comes from ``locations_by_id``.
        ``containment`` is left for the repository to derive.
        """

        raw_location_id = data.get("location_id")
        location_id = (
            parse_uuid4(str(raw_location_id), field_name="item.location_id")
            if raw_location_id is not None
            else None
        )
        location = (
            locations_by_id.get(str(location_id))
            if locations_by_id is not None and location_id is not None
            else None
        )
        raw_area_id = data.get("area_id")
        if raw_area_id is not None and (not isinstance(raw_area_id, str) or not raw_area_id):
            raise ValidationError("item.area_id must be a non-empty string or null")
        raw_container_id = data.get("container_id")
        container_id = (
            parse_uuid4(str(raw_container_id), field_name="item.container_id")
            if raw_container_id is not None
            else None
        )
        if sum(v is not None for v in (location_id, raw_area_id, container_id)) > 1:
            raise ValidationError("item has more than one of location_id, area_id and container_id")
        created_at = _coerce_canonical_ts(data.get("created_at"))
        checked_out = bool(data.get("checked_out", False))
        return cls(
            id=parse_uuid4(str(data.get("id", fallback_id)), field_name="item.id"),
            name=validate_required_name(data.get("name")),
            description=data.get("description"),
            quantity=int(data.get("quantity", 1)),
            status=validate_item_status(
                data.get("status"), known_statuses=known_statuses, default=DEFAULT_ITEM_STATUS
            ),
            checked_out=checked_out,
            due_date=data.get("due_date"),
            checkout_note=load_note(data.get("checkout_note"), in_use=checked_out),
            inspection_date=data.get("inspection_date"),
            inspection_note=load_note(
                data.get("inspection_note"), in_use=data.get("inspection_date") is not None
            ),
            reminder_date=data.get("reminder_date"),
            reminder_anchor=load_reminder_anchor(
                data.get("reminder_anchor"), reminder_date=data.get("reminder_date")
            ),
            reminder_interval=load_reminder_interval(data.get("reminder_interval")),
            reminder_note=load_note(
                data.get("reminder_note"), in_use=data.get("reminder_date") is not None
            ),
            location_id=location_id,
            area_id=raw_area_id,
            container_id=container_id,
            tags=tuple(data.get("tags", ()) or ()),
            category=data.get("category"),
            low_stock_threshold=data.get("low_stock_threshold"),
            custom_fields=dict(data.get("custom_fields", {}) or {}),
            related_ids=load_related_ids(data.get("related_ids")),
            created_at=created_at,
            updated_at=_coerce_canonical_ts(data.get("updated_at"), fallback=created_at),
            version=int(data.get("version", 1)),
            location_path=location.path if location is not None else EMPTY_LOCATION_PATH,
            attachments=load_attachments(data.get("attachments")),
        )


# Every full item row key, in `Item._row` order, with the value a load gives when absent. Stored
# rows omit keys at that value; `_ALWAYS_SAVED` keys are always written.
# `tests/test_serialized_shapes.py` pins these.
ITEM_ROW_TEMPLATE: Final[Mapping[str, Any]] = MappingProxyType(
    {
        "id": None,
        "name": None,
        "description": None,
        "quantity": 1,
        "status": DEFAULT_ITEM_STATUS,
        "checked_out": False,
        "due_date": None,
        "checkout_note": None,
        "inspection_date": None,
        "inspection_note": None,
        "reminder_date": None,
        "reminder_anchor": None,
        "reminder_interval": None,
        "reminder_note": None,
        "location_id": None,
        "area_id": None,
        "container_id": None,
        "tags": [],
        "category": None,
        "low_stock_threshold": None,
        "custom_fields": {},
        "related_ids": [],
        "created_at": None,
        "updated_at": None,
        "version": 1,
        "attachments": [],
    }
)
_ALWAYS_SAVED: Final = frozenset({"id", "name", "created_at", "updated_at"})
_OMITTED_AT_DEFAULT: Final = tuple(
    (key, default) for key, default in ITEM_ROW_TEMPLATE.items() if key not in _ALWAYS_SAVED
)
# A plain dict merges faster than the read-only view of it.
_FULL_ROW_TEMPLATE: Final = dict(ITEM_ROW_TEMPLATE)


def full_item_row(stored: Mapping[str, Any]) -> dict[str, Any]:
    """A stored row with omitted keys restored, in full-row order. Values are shared; empty
    collections are new per row.
    """

    row = {**_FULL_ROW_TEMPLATE, **stored}
    if "tags" not in stored:
        row["tags"] = []
    if "custom_fields" not in stored:
        row["custom_fields"] = {}
    if "related_ids" not in stored:
        row["related_ids"] = []
    if "attachments" not in stored:
        row["attachments"] = []
    return row


# What `Item.with_location_path` carries over unchanged, read in one call.
_ITEM_COPIED_FIELDS: Final = tuple(
    f.name for f in fields(Item) if f.init and f.name != "location_path"
)
_read_copied_fields: Final = attrgetter(*_ITEM_COPIED_FIELDS)


def new_uuid4() -> uuid.UUID:
    return uuid.uuid4()


def validate_item_status(
    value: object,
    *,
    known_statuses: Collection[str] = ITEM_STATUSES,
    default: ItemStatus | None = None,
) -> ItemStatus:
    """Return ``value`` if it is a live status. ``None`` is refused; a load passes ``default``
    with the store's ``known_statuses``.
    """

    if isinstance(value, str) and value in known_statuses:
        return value
    if default is not None:
        return default
    raise ValidationError(
        f"status must be one of: {', '.join(sorted(known_statuses))}",
        key="status_unknown",
        placeholders={"statuses": ", ".join(sorted(known_statuses))},
    )


def validate_status_definition(value: object) -> StatusDefinition:
    """Build a :class:`StatusDefinition` from a stored/incoming mapping."""

    if not isinstance(value, dict):
        raise ValidationError("status definition must be an object")
    slug = validate_status_slug(value.get("slug"))
    label = value.get("label")
    if not isinstance(label, str) or not label.strip():
        raise ValidationError(
            "status label is required and must be a non-empty string",
            key="status_label_required",
        )
    if len(label.strip()) > NAME_MAX_LENGTH:
        raise ValidationError(
            "status label must be at most 120 characters",
            key="status_label_too_long",
            placeholders={"max": NAME_MAX_LENGTH},
        )
    order = value.get("order", 0)
    if not _is_int_not_bool(order):
        raise ValidationError("status order must be an integer")
    color = validate_status_color(value.get("color", DEFAULT_STATUS_COLOR))
    icon = value.get("icon", DEFAULT_STATUS_ICON)
    if icon not in STATUS_ICONS:
        raise ValidationError(f"status icon must be one of: {', '.join(STATUS_ICONS)}")
    return StatusDefinition(
        slug=slug,
        label=label.strip(),
        order=int(order),
        color=color,
        icon=str(icon),
    )


def serialize_status_definition(definition: StatusDefinition) -> dict[str, Any]:
    """Serialize a status definition to its stored/exported shape."""

    return {
        "slug": definition.slug,
        "label": definition.label,
        "order": int(definition.order),
        "color": definition.color,
        "icon": definition.icon,
    }


def serialize_status_definitions(definitions: Iterable[StatusDefinition]) -> list[dict[str, Any]]:
    """Serialize an ordered run of status definitions, keeping their order."""

    return [serialize_status_definition(d) for d in definitions]


_SEED_STATUSES: Final[tuple[tuple[str, str, str, str], ...]] = (
    ("ok", "OK", "green", "check"),
    ("missing", "Missing", "amber", "alert"),
    ("needs_repair", "Needs repair", "amber", "wrench"),
)


def seed_status_definitions() -> dict[str, StatusDefinition]:
    """The built-ins, in display order: what an absent ``statuses`` section means."""

    return {
        slug: StatusDefinition(slug=slug, label=label, order=order, color=color, icon=icon)
        for order, (slug, label, color, icon) in enumerate(_SEED_STATUSES)
    }


def validate_attachment_meta(value: object) -> AttachmentMeta:
    """Build an :class:`AttachmentMeta`. The id is the file name on disk, hence UUID v4 only."""

    if not isinstance(value, dict):
        raise ValidationError("attachment must be an object")
    att_id = parse_uuid4(value.get("id"), field_name="attachment.id")
    kind = value.get("kind")
    if kind not in ATTACHMENT_KINDS:
        raise ValidationError(f"attachment kind must be one of: {', '.join(ATTACHMENT_KINDS)}")
    filename = value.get("filename")
    if not isinstance(filename, str) or not filename.strip():
        raise ValidationError("attachment filename is required and must be a non-empty string")
    mime = value.get("mime")
    if not isinstance(mime, str) or not mime.strip():
        raise ValidationError("attachment mime is required and must be a non-empty string")
    size = value.get("size")
    if not _is_int_not_bool(size) or size < 0:
        raise ValidationError("attachment size must be an integer >= 0")
    uploaded_at = value.get("uploaded_at")
    if not is_canonical_utc_timestamp(uploaded_at):
        raise ValidationError(
            "attachment uploaded_at must be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ)"
        )
    title = value.get("title", "")
    if not isinstance(title, str):
        raise ValidationError("attachment title must be a string")
    if len(title.strip()) > ATTACHMENT_TITLE_MAX_LENGTH:
        raise ValidationError(
            f"attachment title must be at most {ATTACHMENT_TITLE_MAX_LENGTH} characters"
        )
    order = value.get("order", 0)
    if not _is_int_not_bool(order) or int(order) < 0:
        raise ValidationError("attachment order must be an integer >= 0")
    return AttachmentMeta(
        id=att_id,
        kind=kind,
        filename=filename.strip(),
        mime=mime.strip(),
        size=size,
        uploaded_at=str(uploaded_at),
        title=title.strip(),
        order=int(order),
    )


def serialize_attachment_meta(meta: AttachmentMeta) -> dict[str, Any]:
    """Serialize attachment metadata to its stored/exported shape."""

    return {
        "id": str(meta.id),
        "kind": meta.kind,
        "filename": meta.filename,
        "mime": meta.mime,
        "size": int(meta.size),
        "uploaded_at": meta.uploaded_at,
        "title": meta.title,
        "order": int(meta.order),
    }


def sorted_ids(ids: Iterable[uuid.UUID]) -> tuple[uuid.UUID, ...]:
    """Ids in the order an item saves its links: one order, so equal sets compare equal."""

    return tuple(sorted(set(ids), key=str))


def load_related_ids(value: object) -> tuple[uuid.UUID, ...]:
    """Read a stored ``related_ids`` list; absent reads as no links."""

    if value is None:
        return ()
    if not isinstance(value, list):
        raise ValidationError("item.related_ids must be a list")
    return sorted_ids([parse_uuid4(raw, field_name="item.related_ids") for raw in value])


def load_attachments(value: object) -> tuple[AttachmentMeta, ...]:
    """Read a stored ``attachments`` list. A malformed entry raises: dropping it would let the
    orphan sweep delete the file.
    """

    if not isinstance(value, list):
        return ()
    return tuple(validate_attachment_meta(entry) for entry in value)


def validate_reminder_interval(value: object) -> ReminderInterval | None:
    """Validate `{unit, count}` into a `ReminderInterval`, or none. Count must be at least 1."""

    if value is None:
        return None
    if isinstance(value, ReminderInterval):
        interval = value
    elif isinstance(value, Mapping):
        # `count` is left unchecked here so the guards below can name it.
        interval = ReminderInterval(unit=str(value.get("unit", "")), count=value.get("count", 0))
    else:
        raise ValidationError("reminder_interval must be an object with 'unit' and 'count'")

    if interval.unit not in REMINDER_UNITS:
        raise ValidationError(
            f"reminder_interval.unit must be one of {', '.join(REMINDER_UNITS)}",
            key="reminder_unit_invalid",
            placeholders={"units": ", ".join(REMINDER_UNITS)},
        )
    if not _is_int_not_bool(interval.count) or interval.count < 1:
        raise ValidationError(
            "reminder_interval.count must be an integer >= 1", key="reminder_count_too_small"
        )
    if interval.count > REMINDER_COUNT_MAX:
        raise ValidationError(
            f"reminder_interval.count must be <= {REMINDER_COUNT_MAX}",
            key="reminder_count_too_large",
            placeholders={"max": REMINDER_COUNT_MAX},
        )
    return ReminderInterval(unit=interval.unit, count=int(interval.count))


def validate_reminder_rules(
    *, reminder_date: str | None, reminder_interval: object
) -> tuple[str | None, ReminderInterval | None]:
    """Validate the pair: an interval with no date has nothing to count from."""

    normalized_date = validate_optional_date(reminder_date, field_name="reminder_date")
    interval = validate_reminder_interval(reminder_interval)
    if interval is not None and normalized_date is None:
        raise ValidationError(
            "reminder_interval requires a reminder_date to count from",
            key="reminder_interval_without_date",
        )
    return normalized_date, interval


def load_reminder_anchor(value: object, *, reminder_date: str | None) -> str | None:
    """Read a stored anchor; an absent, unreadable or later one reads as the date."""

    if reminder_date is None:
        return None
    if not isinstance(value, str) or not value or value > reminder_date:
        return reminder_date
    try:
        return validate_optional_date(value, field_name="reminder_anchor")
    except ValidationError:
        return reminder_date


def load_note(value: object, *, in_use: bool) -> str | None:
    """Read a stored note; a note on an unused function reads as none rather than dropping the
    row.
    """

    if not in_use:
        return None
    try:
        note = validate_note(value, field_name="note")
    except ValidationError:
        return None
    return note if note == value else None


def serialize_reminder_interval(interval: ReminderInterval | None) -> dict[str, Any] | None:
    if interval is None:
        return None
    return {"unit": interval.unit, "count": interval.count}


def load_reminder_interval(value: object) -> ReminderInterval | None:
    """Read a stored interval, treating anything unreadable as none."""

    try:
        return validate_reminder_interval(value)
    except ValidationError:
        return None


def _is_int_not_bool(value: object) -> TypeIs[int]:
    return isinstance(value, int) and not isinstance(value, bool)


def _coerce_canonical_ts(value: object, *, fallback: str | None = None) -> str:
    """``value`` when canonical, else ``fallback`` when canonical, else now."""

    if is_canonical_utc_timestamp(value):
        return value
    if is_canonical_utc_timestamp(fallback):
        return fallback
    return iso_utc_now()
