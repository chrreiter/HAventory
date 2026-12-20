"""The location path, derived from the tree and never saved on an item.

``walk_location_chain`` stops quietly on a missing parent or loop; ``location_chain_to_root``
refuses a short chain.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator, Mapping

from .exceptions import ValidationError
from .models import Location, LocationPath
from .text import normalize_text_for_sort


def walk_location_chain(
    start_id: str | uuid.UUID, *, locations_by_id: Mapping[str, Location]
) -> Iterator[Location]:
    """Yield locations from ``start_id`` upward, stopping without raising on a missing parent or
    a loop.
    """

    cursor: str | None = str(start_id)
    seen: set[str] = set()
    while cursor is not None and cursor not in seen:
        location = locations_by_id.get(cursor)
        if location is None:
            return
        seen.add(cursor)
        yield location
        cursor = str(location.parent_id) if location.parent_id is not None else None


def location_chain_to_root(
    leaf_id: str | uuid.UUID, *, locations_by_id: Mapping[str, Location]
) -> list[Location]:
    """The chain root to leaf, refused when it does not reach a root."""

    chain = list(walk_location_chain(leaf_id, locations_by_id=locations_by_id))
    # Not `require_reference`: callers checked the leaf, so a miss is a broken tree.
    if not chain:
        raise ValidationError("location_id must reference an existing location")
    last_parent = chain[-1].parent_id
    if last_parent is not None:
        if str(last_parent) in {str(node.id) for node in chain}:
            raise ValidationError("location graph too deep or cyclic")
        raise ValidationError("location_id must reference an existing location chain")
    chain.reverse()
    return chain


def build_location_path(location_chain: list[Location]) -> LocationPath:
    """Build a LocationPath from a chain ordered root->leaf."""

    name_path = tuple(loc.name for loc in location_chain)
    display = " / ".join(name_path)
    return LocationPath(
        id_path=tuple(loc.id for loc in location_chain),
        name_path=name_path,
        display_path=display,
        sort_key=normalize_text_for_sort(display),
    )


def build_location_path_from_map(
    leaf_location_id: str | uuid.UUID, *, locations_by_id: Mapping[str, Location]
) -> LocationPath:
    """The path of one location, refused when its chain does not reach a root."""

    return build_location_path(
        location_chain_to_root(leaf_location_id, locations_by_id=locations_by_id)
    )
