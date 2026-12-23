"""The in-memory source of truth: every write to items, locations and statuses, and its refusals.

``inventory_index.py`` holds the records and their indexes, ``repository_reads.py`` the reads and
``repository_load.py`` the reading of a stored payload. Synchronous; the caller persists and
announces.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date
from enum import Enum
from typing import Any, Final

from .calendar_projection import next_occurrence_after
from .exceptions import ConflictError, NotFoundError, ValidationError
from .inventory_index import InventoryIndex, derive_containment
from .item_functions import (
    Checkout,
    Reminder,
    checkouts_in_order,
    dated_in_order,
    too_many_checkouts,
    validate_checkout_quantity,
)
from .item_writes import (
    ItemCreate,
    ItemUpdate,
    apply_item_update,
    bumped,
    create_item_from_create,
    nothing_to_check_out,
)
from .load_report import LoadReport
from .location_paths import (
    build_location_path,
    location_chain_to_root,
)
from .logs import context_logger
from .models import (
    DEFAULT_ITEM_STATUS,
    EMPTY_LOCATION_PATH,
    AttachmentMeta,
    Item,
    Location,
    StatusDefinition,
    new_uuid4,
    serialize_status_definition,
    sorted_ids,
    validate_status_definition,
)
from .repository_load import load_into
from .repository_reads import RepositoryReads
from .text import category_key
from .validation import (
    CHECKOUTS_MAX_COUNT,
    CONTAINER_MAX_DEPTH,
    CONTENTS_ON_DELETE,
    RELATED_MAX_COUNT,
    parse_uuid4,
    parse_uuid4_list,
    require_int,
    require_reference,
    require_string_list,
    validate_area_id,
    validate_note,
    validate_optional_date,
    validate_status_slug,
    validate_write_name,
)

LOGGER = context_logger(__name__)


class Unset(Enum):
    """The type of :data:`UNSET`, so a signature can name "not provided"."""

    UNSET = "unset"


#: "Not provided": an argument left alone, told apart from ``None`` and from
#: every value. Narrowed away by ``is UNSET``.
UNSET: Final = Unset.UNSET


@dataclass(frozen=True, slots=True)
class RepositorySnapshot:
    """The records ``Repository.snapshot`` saw; ``restore`` rebuilds indexes from them."""

    items: dict[str, Item]
    locations: dict[str, Location]
    statuses: dict[str, StatusDefinition]
    load_report: LoadReport

    def item_version(self, item_id: str) -> int | None:
        """The version the item had when the snapshot was taken; None if it did not exist."""

        item = self.items.get(item_id)
        return None if item is None else item.version


def _optional_id(value: object, field_name: str) -> uuid.UUID | None:
    return None if value is None else parse_uuid4(value, field_name=field_name)


def _parse_reminder_date(value: str, field: str) -> date:
    """Parse a stored reminder date; a corrupt one is a `validation_error` the caller can fix."""

    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError(
            f"stored reminder {field} {value!r} is not a date this build can read; "
            "set the reminder again to replace it"
        ) from exc


def _place_shown(item: Item) -> tuple[object, ...]:
    """What the items inside ``item`` read off it: its name and where it is."""

    return (item.name, item.placed_location_id, item.placed_area_id, item.container_path)


class Repository(RepositoryReads):
    """The inventory in memory, and every write to it.

    Only an item edit moves its ``version``; a location or container rename or move rewrites paths
    without it. Links are saved on both items.
    """

    def __init__(self) -> None:
        super().__init__()
        self._last_load_report = LoadReport()

    @property
    def last_load_report(self) -> LoadReport:
        return self._last_load_report

    def create_status(self, doc: dict[str, Any]) -> StatusDefinition:
        """Define a new status. Absent ``order`` places it last."""

        slug = validate_status_slug(doc.get("slug"))
        if slug in self._index.statuses_by_slug:
            raise ValidationError(
                f"status '{slug}' already exists", key="status_exists", placeholders={"slug": slug}
            )
        if "order" not in doc:
            doc = {**doc, "order": self.list_statuses()[-1].order + 1}
        definition = validate_status_definition(doc)
        self._index.statuses_by_slug[definition.slug] = definition
        return definition

    def update_status(self, slug: str, changes: dict[str, Any]) -> StatusDefinition:
        """Edit a definition's presentation. The slug itself is immutable."""

        current = self._index.statuses_by_slug.get(slug)
        if current is None:
            raise NotFoundError(
                f"status '{slug}' not found", key="status_not_found", placeholders={"slug": slug}
            )
        if "slug" in changes and changes["slug"] != slug:
            raise ValidationError("a status slug cannot be changed; items store it")
        merged = {**serialize_status_definition(current), **changes, "slug": slug}
        definition = validate_status_definition(merged)
        self._index.statuses_by_slug[slug] = definition
        return definition

    def reorder_statuses(self, slugs: Sequence[str]) -> list[StatusDefinition]:
        """Rewrite display order from a full permutation of the live slugs."""

        slugs = require_string_list(slugs, field_name="slugs")
        if len(set(slugs)) != len(slugs):
            raise ValidationError("reorder must name every status exactly once")
        # The status set changed since the client read it: stale.
        if set(slugs) != set(self._index.statuses_by_slug):
            raise ConflictError(
                "reorder must name every status exactly once", key="status_order_stale"
            )
        for order, slug in enumerate(slugs):
            self._index.statuses_by_slug[slug] = replace(
                self._index.statuses_by_slug[slug], order=order
            )
        return self.list_statuses()

    def delete_status(
        self, slug: str, *, reassign_to: str | None = None
    ) -> tuple[StatusDefinition, list[str]]:
        """Remove a definition, moving its items to ``reassign_to``, which is required while
        items carry the slug.
        """

        if slug == DEFAULT_ITEM_STATUS:
            raise ValidationError(f"'{slug}' is the default status and cannot be deleted")
        current = self._index.statuses_by_slug.get(slug)
        if current is None:
            raise NotFoundError(
                f"status '{slug}' not found", key="status_not_found", placeholders={"slug": slug}
            )

        in_use = self.count_items_with_status(slug)
        if in_use and reassign_to is None:
            raise ValidationError(
                f"status '{slug}' is on {in_use} item(s); "
                "choose a status to move them to before deleting it",
                key="status_in_use",
                placeholders={"slug": slug, "count": in_use},
            )
        if reassign_to is not None:
            if reassign_to == slug:
                raise ValidationError("cannot reassign a status to itself")
            # A payload field, not the addressed entity, so not `not_found`.
            if reassign_to not in self._index.statuses_by_slug:
                raise ValidationError(
                    f"status '{reassign_to}' not found",
                    key="reassign_target_not_found",
                    placeholders={"slug": reassign_to},
                )

        moved = self._reassign_status(slug, reassign_to) if reassign_to is not None else []
        del self._index.statuses_by_slug[slug]
        self._index.status_to_item_ids.pop(slug, None)
        return current, moved

    def _reassign_status(self, slug: str, target: str) -> list[str]:
        """Move every item on ``slug`` to ``target``, as ordinary item edits."""

        # Materialized first: the loop reindexes the bucket the ids come from.
        affected = [
            item_id for item_id, item in self._index.items_by_id.items() if item.status == slug
        ]
        for item_id in affected:
            current = self._index.items_by_id[item_id]
            updated = bumped(current, status=target)
            self._index.replace_item(current, updated)
        return affected

    def _parse_new_parent(
        self, parent_id: str | uuid.UUID | Unset | None, current_parent: uuid.UUID | None
    ) -> tuple[bool, uuid.UUID | None]:
        """Return ``(parent_changed, target_parent_id)``; UNSET is no change."""

        if parent_id is UNSET:
            return False, current_parent
        if parent_id is None:
            return (current_parent is not None), None
        if isinstance(parent_id, str | uuid.UUID):
            candidate = parse_uuid4(parent_id, field_name="parent_id")
            return (str(candidate) != str(current_parent)), candidate
        raise ValidationError("parent_id must be a UUID v4 string or null")

    def _parse_area_change(
        self, area_id: str | Unset | None, current_area: str | None
    ) -> tuple[str | None, bool]:
        """Return ``(target_area, area_changed)``; UNSET is no change, None clears."""

        if area_id is UNSET:
            return current_area, False
        if area_id is None:
            return None, current_area is not None
        candidate = validate_area_id(area_id)
        return candidate, candidate != current_area

    def _validate_parent_move(
        self,
        *,
        location_key: str,
        target_parent_id: uuid.UUID | None,
    ) -> None:
        if target_parent_id is not None:
            require_reference(
                target_parent_id,
                self._index.locations_by_id,
                field_name="parent_id",
                entity="location",
                key="parent_not_found",
            )
        if str(target_parent_id) == location_key:
            raise ValidationError(
                "cannot move a location under itself", key="location_under_itself"
            )
        if str(target_parent_id) in self._index.descendant_ids(location_key):
            raise ValidationError(
                "cannot move a location under one of its descendants",
                key="location_under_descendant",
            )

    # Containers

    def _containers_above(self, item_key: str) -> int:
        """How many containers ``item_key`` sits inside, counted outwards."""

        depth = 0
        cursor = self._index.items_by_id.get(item_key)
        while (
            cursor is not None and cursor.container_id is not None and depth <= CONTAINER_MAX_DEPTH
        ):
            depth += 1
            cursor = self._index.items_by_id.get(str(cursor.container_id))
        return depth

    def _contents_height(self, item_key: str) -> int:
        """How many levels of contents ``item_key`` holds below itself."""

        height = 0
        level = set(self._index.contents_by_container_id.get(item_key, ()))
        while level and height <= CONTAINER_MAX_DEPTH:
            height += 1
            level = set().union(*(self._index.contents_by_container_id.get(k, ()) for k in level))
        return height

    def _check_container(self, item_key: str | None, container_key: str) -> None:
        """Refuse putting ``item_key`` (``None`` for new) inside ``container_key``: no
        self-containment and no chain over ``CONTAINER_MAX_DEPTH``.
        """

        if item_key is not None and (
            container_key == item_key or container_key in self.contents_below(item_key)
        ):
            raise ValidationError(
                "an item cannot be put inside itself or inside an item it holds",
                key="container_cycle",
            )
        height = self._contents_height(item_key) if item_key is not None else 0
        if self._containers_above(container_key) + 1 + height > CONTAINER_MAX_DEPTH:
            raise ValidationError(
                f"items can be nested at most {CONTAINER_MAX_DEPTH} containers deep",
                key="container_too_deep",
                placeholders={"max": CONTAINER_MAX_DEPTH},
            )

    # Related links

    def _requested_links(self, raw: object, field_name: str, item_key: str | None) -> set[str]:
        """The item ids a write links to, each an existing item other than the writer."""

        keys: set[str] = set()
        for linked in parse_uuid4_list(raw, field_name=field_name):
            linked_key = str(linked)
            if linked_key == item_key:
                raise ValidationError("an item cannot be related to itself", key="related_self")
            if linked_key not in self._index.items_by_id:
                raise ValidationError(
                    f"{field_name} must reference existing items", key="related_not_found"
                )
            keys.add(linked_key)
        return keys

    def _check_link_room(self, item_key: str | None, links: set[str], before: set[str]) -> None:
        """Refuse a write that grows an item's links over the cap; shrinking is always allowed."""

        if len(links) > RELATED_MAX_COUNT and len(links) > len(before):
            raise ValidationError(
                f"an item can have at most {RELATED_MAX_COUNT} related items",
                key="related_too_many",
                placeholders={"max": RELATED_MAX_COUNT},
            )
        for added in links - before:
            other = self._index.items_by_id[added]
            if item_key is None or uuid.UUID(item_key) not in other.related_ids:
                if len(other.related_ids) + 1 > RELATED_MAX_COUNT:
                    raise ValidationError(
                        f"an item can have at most {RELATED_MAX_COUNT} related items",
                        key="related_too_many",
                        placeholders={"max": RELATED_MAX_COUNT},
                    )

    def _relink(self, item_key: str, *, added: Iterable[str], removed: Iterable[str]) -> None:
        """Write the other half of each link ``item_key`` gained or lost, as a versioned edit of
        that item.
        """

        item_uuid = uuid.UUID(item_key)
        for other_key, gain in [*((k, True) for k in added), *((k, False) for k in removed)]:
            other = self._index.items_by_id.get(other_key)
            if other is None:
                continue
            links = set(other.related_ids)
            if gain:
                links.add(item_uuid)
            else:
                links.discard(item_uuid)
            if links == set(other.related_ids):
                continue
            updated = bumped(other, related_ids=sorted_ids(links))
            self._index.replace_item(other, updated)

    def _joining_its_category(self, item: Item, previous: str | None) -> Item:
        """``item`` in the spelling its category already has, unless ``previous`` was in it too:
        "tools" joins "Tools", while an item already in it may respell its own.
        """

        key = category_key(item.category)
        if not key or key == category_key(previous):
            return item
        return replace(item, category=self._index.category_spelling(key) or item.category)

    def create_item(self, payload: ItemCreate) -> Item:
        links = self._requested_links(payload.get("related_ids"), "related_ids", None)
        self._check_link_room(None, links, set())
        item = create_item_from_create(
            payload,
            locations_by_id=self._index.locations_by_id,
            known_statuses=self.status_slugs(),
            items_by_id=self._index.items_by_id,
        )
        if item.container_id is not None:
            self._check_container(None, str(item.container_id))
        if links:
            item = replace(item, related_ids=sorted_ids(uuid.UUID(k) for k in links))
        item = self._joining_its_category(item, None)
        item = derive_containment(item, self._index.items_by_id)
        self._index.index_item(item)
        self._relink(str(item.id), added=links, removed=())
        LOGGER.debug(
            "Item created",
            extra={"op": "create_item", "item_id": str(item.id)},
        )
        return item

    def _item_at_version(self, item_id: str | uuid.UUID, expected_version: int | None) -> Item:
        """The stored item, refused when ``expected_version`` names another."""

        current = self.get_item(item_id)
        if expected_version is not None and current.version != expected_version:
            raise ConflictError(
                f"version conflict: expected {expected_version}, actual {current.version}",
                key="version_conflict",
                placeholders={"expected": expected_version, "actual": current.version},
            )
        return current

    def update_item(
        self, item_id: str | uuid.UUID, update: ItemUpdate, *, expected_version: int | None = None
    ) -> Item:
        current = self._item_at_version(item_id, expected_version)
        key = str(current.id)
        before = {str(r) for r in current.related_ids}
        added = self._requested_links(update.get("related_add"), "related_add", key)
        removed = {
            str(r)
            for r in parse_uuid4_list(update.get("related_remove"), field_name="related_remove")
        }
        links = (before | added) - removed
        self._check_link_room(key, links, before)
        updated = apply_item_update(
            current,
            update,
            locations_by_id=self._index.locations_by_id,
            known_statuses=self.status_slugs(),
            items_by_id=self._index.items_by_id,
        )
        if updated.container_id is not None and updated.container_id != current.container_id:
            self._check_container(key, str(updated.container_id))
        if links != before:
            updated = replace(updated, related_ids=sorted_ids(uuid.UUID(k) for k in links))
        updated = self._joining_its_category(updated, current.category)
        updated = derive_containment(updated, self._index.items_by_id)
        self._index.replace_item(current, updated)
        self._relink(key, added=links - before, removed=before - links)
        if self._index.contents_by_container_id.get(key) and _place_shown(current) != _place_shown(
            updated
        ):
            self._index.refresh_contents(key)
        LOGGER.debug(
            "Item updated",
            extra={
                "op": "update_item",
                "item_id": str(item_id),
                "old_version": current.version,
                "new_version": updated.version,
            },
        )
        return updated

    def delete_item(
        self,
        item_id: str | uuid.UUID,
        *,
        expected_version: int | None = None,
        contents: object = None,
    ) -> list[str]:
        """Delete an item and drop its links from the others.

        If it holds items, ``contents`` must be ``"release"`` (direct contents take its place) or
        ``"delete"`` (all contents go too). Returns the ids deleted with it.
        """

        if contents not in (None, *CONTENTS_ON_DELETE):
            raise ValidationError(f"contents must be one of: {', '.join(CONTENTS_ON_DELETE)}")
        item = self._item_at_version(item_id, expected_version)
        key = str(item.id)
        direct = sorted(self._index.contents_by_container_id.get(key, ()))
        if direct and contents is None:
            raise ValidationError(
                "this item holds other items; move them out first, or release or delete them",
                key="item_has_contents",
                placeholders={"count": len(direct)},
            )
        gone = [key, *self.contents_below(key)] if contents == "delete" else [key]
        gone_items = [self._index.items_by_id[k] for k in gone]
        gone_ids = {it.id for it in gone_items}
        # Innermost first, so no item is unindexed while it still holds one.
        for gone_item in reversed(gone_items):
            self._index.unindex_item(gone_item)
        partners = {str(r) for it in gone_items for r in it.related_ids} - set(gone)
        # One edit per item left behind, however many of the deleted items it linked to.
        for partner_key in sorted(partners):
            partner = self._index.items_by_id[partner_key]
            kept = sorted_ids(r for r in partner.related_ids if r not in gone_ids)
            self._index.replace_item(
                partner,
                bumped(partner, related_ids=kept),
            )
        if contents == "release":
            for content_key in direct:
                held = self._index.items_by_id[content_key]
                released = bumped(
                    held,
                    location_id=item.location_id,
                    area_id=item.area_id,
                    container_id=item.container_id,
                    location_path=(
                        item.location_path if item.location_id is not None else EMPTY_LOCATION_PATH
                    ),
                )
                self._index.replace_item(
                    held, derive_containment(released, self._index.items_by_id)
                )
                self._index.refresh_contents(content_key)
        LOGGER.debug(
            "Item deleted",
            extra={"op": "delete_item", "item_id": str(item_id), "with_contents": len(gone) - 1},
        )
        return gone[1:]

    def adjust_quantity(
        self, item_id: str | uuid.UUID, delta: object, *, expected_version: int | None = None
    ) -> Item:
        # Typed `object` so the refusal names the field; a bool is not +/-1.
        step = require_int(delta, field_name="delta")
        quantity = self.get_item(item_id).quantity
        if quantity + step < 0:
            raise ValidationError(
                f"{-step} cannot be taken away, the quantity is {quantity}",
                key="quantity_below_zero",
                placeholders={"wanted": -step, "quantity": quantity},
            )
        return self.set_quantity(item_id, quantity + step, expected_version=expected_version)

    def set_quantity(
        self, item_id: str | uuid.UUID, quantity: int, *, expected_version: int | None = None
    ) -> Item:
        return self.update_item(
            item_id, ItemUpdate(quantity=quantity), expected_version=expected_version
        )

    def check_out(
        self,
        item_id: str | uuid.UUID,
        *,
        quantity: object = None,
        due_date: str | None = None,
        checkout_note: str | None = None,
        expected_version: int | None = None,
    ) -> Item:
        """Add a check-out of ``quantity``, or of everything still in when it is ``None``."""

        wanted = None if quantity is None else validate_checkout_quantity(quantity)
        due_date = validate_optional_date(due_date, field_name="due_date")
        note = validate_note(checkout_note, field_name="checkout_note")
        current = self._item_at_version(item_id, expected_version)
        left = current.quantity - current.quantity_out
        if left < 1:
            raise nothing_to_check_out(out=current.quantity_out)
        if wanted is not None and wanted > left:
            raise ValidationError(
                f"{wanted} cannot be checked out: only {left} of {current.quantity} left",
                key="checkout_over_stock",
                placeholders={"wanted": wanted, "left": left, "quantity": current.quantity},
            )
        if len(current.checkouts) >= CHECKOUTS_MAX_COUNT:
            raise too_many_checkouts()
        added = Checkout(new_uuid4(), wanted or left, due_date, note)
        return self._replace_functions(
            current, checkouts=checkouts_in_order([*current.checkouts, added])
        )

    def check_in(
        self,
        item_id: str | uuid.UUID,
        *,
        checkout_id: object = None,
        expected_version: int | None = None,
    ) -> Item:
        """End one check-out, or all of them when ``checkout_id`` is ``None``."""

        wanted = _optional_id(checkout_id, "checkout_id")
        current = self._item_at_version(item_id, expected_version)
        if wanted is None:
            return self._replace_functions(current, checkouts=())
        kept = tuple(entry for entry in current.checkouts if entry.id != wanted)
        if len(kept) == len(current.checkouts):
            raise NotFoundError("check-out not found", key="checkout_not_found")
        return self._replace_functions(current, checkouts=kept)

    def _replace_functions(self, current: Item, **changes: Any) -> Item:
        """Store ``current`` with other check-outs or reminders, as a versioned edit."""

        updated = bumped(current, **changes)
        self._index.replace_item(current, updated)
        return updated

    @staticmethod
    def _reminder(item: Item, wanted: uuid.UUID | None) -> Reminder:
        """The reminder a write names, or the soonest when it names none."""

        if wanted is None:
            if not item.reminders:
                raise ValidationError("item has no reminder to bump", key="reminder_missing")
            return item.reminders[0]
        found = next((entry for entry in item.reminders if entry.id == wanted), None)
        if found is None:
            raise NotFoundError("reminder not found", key="reminder_not_found")
        return found

    def clear_reminder(
        self,
        item_id: str | uuid.UUID,
        *,
        reminder_id: object = None,
        expected_version: int | None = None,
    ) -> Item:
        """Remove one reminder, or all of them when ``reminder_id`` is ``None``."""

        wanted = _optional_id(reminder_id, "reminder_id")
        current = self._item_at_version(item_id, expected_version)
        if wanted is None:
            return self._replace_functions(current, reminders=())
        gone = self._reminder(current, wanted)
        return self._replace_functions(
            current, reminders=tuple(entry for entry in current.reminders if entry is not gone)
        )

    def bump_reminder(
        self,
        item_id: str | uuid.UUID,
        *,
        today: date,
        reminder_id: object = None,
        expected_version: int | None = None,
    ) -> Item:
        """Mark a recurring reminder done and advance it, keeping the anchor.

        Counts from the later of the stored date and ``today``, so a long-missed reminder lands in
        the future.
        """

        wanted = _optional_id(reminder_id, "reminder_id")
        current = self._item_at_version(item_id, expected_version)
        reminder = self._reminder(current, wanted)
        if reminder.interval is None:
            raise ValidationError(
                "a reminder with no interval has no next occurrence; clear it instead",
                key="reminder_without_interval",
            )

        anchor = _parse_reminder_date(reminder.anchor, "anchor")
        occurrence = _parse_reminder_date(reminder.date, "date")
        following = next_occurrence_after(anchor, reminder.interval, max(occurrence, today))
        bumped_reminder = replace(reminder, date=following.isoformat())
        return self._replace_functions(
            current,
            reminders=dated_in_order(
                bumped_reminder if entry is reminder else entry for entry in current.reminders
            ),
        )

    def _replace_attachments(
        self,
        item_id: str | uuid.UUID,
        attachments: Iterable[AttachmentMeta],
        expected_version: int | None,
    ) -> Item:
        """Swap an item's attachment list as a versioned edit; ``ItemUpdate`` has no
        ``attachments`` key.
        """

        current = self._item_at_version(item_id, expected_version)
        updated = bumped(current, attachments=tuple(attachments))
        self._index.replace_item(current, updated)
        return updated

    def add_attachment(
        self,
        item_id: str | uuid.UUID,
        meta: AttachmentMeta,
        *,
        max_per_kind: int | None = None,
        expected_version: int | None = None,
    ) -> Item:
        """Append attachment metadata last among its kind. ``max_per_kind`` caps the kind."""

        current = self.get_item(item_id)
        same_kind = sum(1 for a in current.attachments if a.kind == meta.kind)
        if max_per_kind is not None and same_kind >= max_per_kind:
            raise ValidationError(
                f"item already has {max_per_kind} attachment(s) of kind '{meta.kind}'",
                key="attachment_limit",
                placeholders={"max": max_per_kind},
            )
        return self._replace_attachments(
            item_id,
            [*current.attachments, replace(meta, order=same_kind)],
            expected_version=expected_version,
        )

    def remove_attachment(
        self,
        item_id: str | uuid.UUID,
        attachment_id: str | uuid.UUID,
        *,
        expected_version: int | None = None,
    ) -> tuple[Item, AttachmentMeta]:
        """Drop one attachment entry; returns the item and the metadata, whose file the caller
        deletes.
        """

        current = self.get_item(item_id)
        wanted = str(attachment_id)
        removed = next((a for a in current.attachments if str(a.id) == wanted), None)
        if removed is None:
            raise NotFoundError("attachment not found", key="attachment_not_found")
        remaining = [a for a in current.attachments if str(a.id) != wanted]
        updated = self._replace_attachments(item_id, remaining, expected_version=expected_version)
        return updated, removed

    def update_attachment(
        self,
        item_id: str | uuid.UUID,
        attachment_id: str | uuid.UUID,
        *,
        title: str,
        expected_version: int | None = None,
    ) -> Item:
        """Retitle one attachment. The file on disk is untouched."""

        current = self.get_item(item_id)
        wanted = str(attachment_id)
        if not any(str(a.id) == wanted for a in current.attachments):
            raise NotFoundError("attachment not found", key="attachment_not_found")
        rewritten = [
            replace(a, title=title.strip()) if str(a.id) == wanted else a
            for a in current.attachments
        ]
        return self._replace_attachments(item_id, rewritten, expected_version=expected_version)

    def reorder_attachments(
        self,
        item_id: str | uuid.UUID,
        kind: str,
        attachment_ids: Sequence[str],
        *,
        expected_version: int | None = None,
    ) -> Item:
        """Renumber one kind's attachments; the other kind keeps its numbering."""

        attachment_ids = require_string_list(attachment_ids, field_name="attachment_ids")
        current = self.get_item(item_id)
        of_kind = {str(a.id) for a in current.attachments if a.kind == kind}
        if len(set(attachment_ids)) != len(attachment_ids):
            raise ValidationError(
                f"reorder must name every attachment of kind '{kind}' exactly once"
            )
        # Another set was read before an attachment was added or removed: stale.
        if set(attachment_ids) != of_kind:
            raise ConflictError(
                f"reorder must name every attachment of kind '{kind}' exactly once",
                key="attachment_order_stale",
            )
        positions = {att_id: order for order, att_id in enumerate(attachment_ids)}
        rewritten = [
            replace(a, order=positions[str(a.id)]) if a.kind == kind else a
            for a in current.attachments
        ]
        return self._replace_attachments(item_id, rewritten, expected_version=expected_version)

    def create_location(
        self,
        *,
        name: str,
        parent_id: str | uuid.UUID | None = None,
        area_id: str | None = None,
    ) -> Location:
        name = validate_write_name(name)
        parent = parse_uuid4(parent_id, field_name="parent_id") if parent_id is not None else None
        if parent is not None:
            require_reference(
                parent,
                self._index.locations_by_id,
                field_name="parent_id",
                entity="location",
                key="parent_not_found",
            )
        parsed_area, _ = self._parse_area_change(area_id, None)
        lineage = (
            location_chain_to_root(parent, locations_by_id=self._index.locations_by_id)
            if parent is not None
            else []
        )

        # A tree's area lives on its root, so a new node carries none of its own;
        # a requested area is propagated once the node exists.
        unplaced = Location(id=new_uuid4(), parent_id=parent, name=name)
        new_loc = replace(unplaced, path=build_location_path([*lineage, unplaced]))
        new_key = str(new_loc.id)
        self._index.add_location(new_loc)
        if parsed_area is not None:
            self._index.set_tree_area(new_key, parsed_area)

        LOGGER.debug(
            "Location created",
            extra={"op": "create_location", "location_id": new_key},
        )
        # A new leaf holds no item, so no subtree bucket changes.
        return self._index.locations_by_id[new_key]

    def update_location(
        self,
        location_id: str | uuid.UUID,
        *,
        name: str | None = None,
        parent_id: str | uuid.UUID | Unset | None = UNSET,
        area_id: str | Unset | None = UNSET,
    ) -> Location:
        """Rename, move or set the area of a location. ``UNSET`` leaves a field alone; ``None``
        moves to root or clears the area.
        """

        key = str(location_id)
        loc = self.get_location(key)
        updated_name = validate_write_name(name) if name is not None else loc.name
        parent_changed, target_parent_id = self._parse_new_parent(parent_id, loc.parent_id)
        parsed_area, area_change_requested = self._parse_area_change(area_id, loc.area_id)

        if parent_changed:
            self._validate_parent_move(location_key=key, target_parent_id=target_parent_id)

        # Everything that can refuse has refused by here; the parent link is
        # written first, then the paths derived from it.
        if parent_changed:
            self._index.move_child(key, loc.parent_id, target_parent_id)

        self._index.locations_by_id[key] = replace(
            loc, name=updated_name, parent_id=target_parent_id
        )

        # Only a rename or a move changes a path, so only they pay for the
        # subtree walk; an area reassignment must not.
        if parent_changed or updated_name != loc.name:
            self._index.rebuild_paths_below(key)
            self._index.copy_paths_to_items({key, *self._index.descendant_ids(key)})

        if area_change_requested:
            self._index.set_tree_area(key, parsed_area)
        elif parent_changed and target_parent_id is not None and loc.area_id is not None:
            # A root that stops being one gives its area up to the tree it joins.
            self._index.set_tree_area(key, self.effective_area_id(str(target_parent_id)))

        LOGGER.debug(
            "Location updated",
            extra={
                "op": "update_location",
                "location_id": key,
                "moved": bool(parent_changed),
            },
        )
        return self._index.locations_by_id[key]

    def delete_location(self, location_id: str | uuid.UUID) -> None:
        key = str(location_id)
        loc = self.get_location(key)
        if self._index.children_ids_by_parent_id.get(key):
            raise ValidationError(
                "cannot delete a location that has child locations", key="location_has_children"
            )
        if self._index.items_by_location_id.get(key):
            raise ValidationError(
                "cannot delete a location that contains items", key="location_has_items"
            )

        self._index.remove_location(loc)
        LOGGER.debug(
            "Location deleted",
            extra={"op": "delete_location", "location_id": key},
        )
        # The refusals above leave only an empty leaf, which no subtree bucket
        # counts and which has no bucket of its own.

    def export_state(self) -> dict[str, Any]:
        """The storage payload: id-keyed ``items``, ``locations`` and ``statuses``.

        A collection missing here is erased by the next save. Item rows are the shared
        ``stored_form``, without ``location_path`` or default-valued keys; use
        ``models.full_item_row`` for every key.
        """

        return {
            "items": {
                key: self._index.items_by_id[key].stored_form()
                for key in sorted(self._index.items_by_id)
            },
            "locations": {
                key: self._index.locations_by_id[key].to_dict()
                for key in sorted(self._index.locations_by_id)
            },
            "statuses": {
                slug: serialize_status_definition(self._index.statuses_by_slug[slug])
                for slug in sorted(self._index.statuses_by_slug)
            },
        }

    def load_state(self, data: dict[str, Any]) -> None:
        """Replace the content with a persisted payload. Unreadable rows go into
        ``last_load_report``.
        """

        self._index = InventoryIndex()
        self._last_load_report = LoadReport()
        self._last_load_report = load_into(self._index, data)

    def snapshot(self) -> RepositorySnapshot:
        """A shallow snapshot for ``restore``: records are frozen, so copying the three maps is
        enough.
        """

        return RepositorySnapshot(
            items=dict(self._index.items_by_id),
            locations=dict(self._index.locations_by_id),
            statuses=dict(self._index.statuses_by_slug),
            load_report=self._last_load_report,
        )

    def restore(self, snapshot: RepositorySnapshot, *, if_changed: bool = False) -> None:
        """Restore the snapshot's records and rebuild every index.

        ``if_changed`` skips the rebuild while every record is unchanged, which is only safe after a
        refusal.
        """

        if if_changed and all(
            current.keys() == saved.keys()
            and all(current[key] is record for key, record in saved.items())
            for current, saved in (
                (self._index.items_by_id, snapshot.items),
                (self._index.locations_by_id, snapshot.locations),
                (self._index.statuses_by_slug, snapshot.statuses),
            )
        ):
            return
        self._index = InventoryIndex()
        self._index.statuses_by_slug = dict(snapshot.statuses)
        self._index.index_records(snapshot.locations.values(), snapshot.items.values())
        self._last_load_report = snapshot.load_report

    @staticmethod
    def from_state(data: dict[str, Any]) -> Repository:
        repo = Repository()
        repo.load_state(data)
        return repo
