"""Schema handling for HAventory persistent storage.

``migrate`` is the forward-only driver the storage layer calls for a payload
stamped below the current version; applying it twice leaves what the first pass
produced. It imports no model or constant, so the numbers here can describe
stores this build no longer reads.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from .exceptions import SchemaDowngradeError


def migrate(payload: dict[str, Any], *, from_version: int, to_version: int) -> dict[str, Any]:
    """Return a copy of ``payload`` migrated from ``from_version`` to ``to_version``.

    No step runs between versions: ``Item.from_dict`` reads an absent field as
    its default, and from schema 2 on ignores the ``location_path`` a schema-1
    item row saved, which the first save after the restamp leaves out. Schema 2
    exists so a build that reads only schema 1 refuses the store rather than
    loading every item without its path and saving that back. A 0.9.x build
    refuses it, but its message sends the user to 0.8.x, which adopts stamps 2
    through 9 as its own and would do exactly that; the way back from schema 2
    is the backup taken before the upgrade. Schema 3 adds the item's ``area_id``,
    which a row without one reads as ``None``; the stamp makes a build that knows
    only schema 2 refuse the store instead of loading every item without its area
    and saving that back. Schema 4 adds the item's ``container_id`` and
    ``related_ids``, read as unset when absent; the stamp makes a build that
    knows only schema 3 refuse the store instead of loading it without them and
    erasing every container and link with its first save. Schema 5 adds the item's
    ``checkout_note``, ``inspection_note`` and ``reminder_note``, read as unset when absent;
    the stamp makes a build that knows only schema 4 refuse the store instead of loading it
    without the notes and erasing them with its first save. From schema 4 a row
    also leaves out every key at the value its absence loads as
    (``models.ITEM_ROW_TEMPLATE``). A schema-3 build reads such a row unchanged,
    so that needs no stamp of its own. Going backwards raises
    ``SchemaDowngradeError``, since stamping ``to_version`` on a newer payload
    would relabel data this build cannot read.
    """

    if from_version > to_version:
        raise SchemaDowngradeError(
            f"refusing to migrate schema version {from_version} down to {to_version}: "
            "migrations are forward-only",
            stored_version=from_version,
        )

    data = deepcopy(payload)
    data["schema_version"] = to_version
    return data
