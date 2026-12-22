"""Schema handling for HAventory persistent storage.

``migrate`` is forward-only and idempotent. It imports no model or constant, so it can describe
stores this build no longer reads.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from .exceptions import SchemaDowngradeError


def migrate(payload: dict[str, Any], *, from_version: int, to_version: int) -> dict[str, Any]:
    """Return a copy of ``payload`` migrated from ``from_version`` to ``to_version``.

    No step transforms data: each schema only adds fields that read as their default when absent.
    ``item_functions.py`` reads the flat check-out, inspection and reminder of an older row.
    The stamps exist so an older build refuses a newer store instead of loading it without the new
    fields and erasing them on its first save (2: derived paths, 3: ``area_id``, 4: containers and
    links, 5: function notes, 6: lists of check-outs, inspections and reminders).
    Going backwards raises ``SchemaDowngradeError``.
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
