"""Stored records built by hand. ``stored_payload`` is the envelope ``Store`` keeps, so seeded
``hass_storage`` matches a real save.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from typing import Any

from custom_components.haventory.models import EMPTY_LOCATION_PATH, Location
from custom_components.haventory.repository import Repository
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION, STORAGE_KEY, DomainStore


def stored_payload(stored: Repository | Mapping[str, Any] | object) -> dict[str, Any]:
    """What ``hass_storage`` holds for this dataset: a ``Repository`` as saved, a mapping as
    ``data`` (copied), anything else verbatim.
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
