"""Stored records a test builds by hand, written the way the integration writes them.

``stored_payload`` is the envelope Home Assistant's ``Store`` keeps under the
integration's key, so a test seeding ``hass_storage`` writes the same version
and key the real save does.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from typing import Any

from custom_components.haventory.models import EMPTY_LOCATION_PATH, Location
from custom_components.haventory.repository import Repository
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION, STORAGE_KEY, DomainStore


def stored_payload(stored: Repository | Mapping[str, Any] | object) -> dict[str, Any]:
    """What ``hass_storage`` holds under the integration's key for this dataset.

    A ``Repository`` is written the way the integration's own save writes it. A
    mapping is the store's ``data`` as given (copied), for a payload no save could
    have written: an older schema, a corrupt row, a hand-edited file. Anything
    else is written exactly as given, for a ``data`` that is not even a mapping.
    """

    data: object
    if isinstance(stored, Repository):
        data = {**stored.export_state(), "schema_version": CURRENT_SCHEMA_VERSION}
    elif isinstance(stored, Mapping):
        data = dict(stored)
    else:
        data = stored
    return {"version": DomainStore.HA_STORE_VERSION, "key": STORAGE_KEY, "data": data}


def make_location(id: str, name: str, parent_id: str | None) -> Location:
    """A location with no derived path, as a test that builds the path itself needs."""

    return Location(
        id=uuid.UUID(id),
        parent_id=(uuid.UUID(parent_id) if parent_id is not None else None),
        name=name,
        path=EMPTY_LOCATION_PATH,
    )
