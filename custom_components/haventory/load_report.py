"""What a load could not read, and the per-row reader that collects it.

Setup refuses on a non-empty report, because every write saves the whole store and would erase the
dropped rows. Ids are kept for the Repairs issue.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from .exceptions import ValidationError
from .logs import context_logger

#: Why a load could not keep an item's place; see ``LoadReport.items_missing_location``.
type PlaceBreak = Literal["missing", "loop", "too_deep"]

LOGGER = context_logger(__name__)

#: Rows of one kind logged individually before ``load_state`` logs only a total,
#: so a wholesale corruption does not bury the log in one line per row.
LOAD_DROP_LOG_LIMIT = 10


@dataclass(frozen=True)
class LoadReport:
    """What ``load_state`` dropped, found cyclic, or could not place. Ids are kept for the
    repair.
    """

    dropped_item_ids: tuple[str, ...] = ()
    dropped_location_ids: tuple[str, ...] = ()
    #: Locations whose own ``parent_id`` closes a loop — the entries a repair edits.
    cyclic_location_ids: tuple[str, ...] = ()
    #: Locations left unreachable *because* of those, needing no edit of their own.
    unrooted_location_ids: tuple[str, ...] = ()
    #: ``(location id, parent id)`` for each location whose parent is not loaded; the load makes it
    #: a root.
    locations_missing_parent: tuple[tuple[str, str], ...] = ()
    #: ``(item id, location or container id, reason)`` for each item loaded unplaced. ``reason`` is
    #: ``"missing"``, ``"loop"`` or ``"too_deep"``.
    items_missing_location: tuple[tuple[str, str, PlaceBreak], ...] = ()

    @property
    def has_corruption(self) -> bool:
        return bool(
            self.dropped_item_ids
            or self.dropped_location_ids
            or self.cyclic_location_ids
            or self.unrooted_location_ids
            or self.locations_missing_parent
            or self.items_missing_location
        )

    @property
    def damaged_count(self) -> int:
        """How many stored entries need an edit; those only blocked by one are not counted."""

        return (
            len(self.dropped_item_ids)
            + len(self.dropped_location_ids)
            + len(self.cyclic_location_ids)
            + len(self.locations_missing_parent)
            + len(self.items_missing_location)
        )


def load_rows(
    rows: dict[str, Any],
    load: Callable[[str, Any], None],
    *,
    op: str,
    id_field: str,
    what: str,
) -> list[str]:
    """Load each row, returning the keys of unreadable ones (logged at ERROR, since the next save
    drops them).
    """

    dropped: list[str] = []
    for key, row in rows.items():
        try:
            load(str(key), row)
        # ValidationError from our readers; the rest from uuid/date/int parsing.
        except AttributeError, TypeError, ValueError, ValidationError:
            if len(dropped) < LOAD_DROP_LOG_LIMIT:
                LOGGER.error(
                    "Failed to load %s from persisted state",
                    what,
                    extra={"op": op, id_field: str(key)},
                )
            dropped.append(str(key))
    if len(dropped) > LOAD_DROP_LOG_LIMIT:
        LOGGER.error(
            "Further rows failed to load from persisted state; ids omitted",
            extra={
                "op": op,
                "dropped_total": len(dropped),
                "dropped_logged": LOAD_DROP_LOG_LIMIT,
            },
        )
    return dropped
