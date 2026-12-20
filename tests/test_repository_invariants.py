"""Tests for the index checks the suite relies on: healthy, one drift, and each count comparison."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.repository import Repository

from repository_invariants import collect_index_issues, internal_indexes


def _seeded() -> tuple[Repository, str]:
    """A repository with a location, a plain item and a checked-out one."""

    repo = Repository()
    where = repo.create_location(name="Garage")
    repo.create_item(ItemCreate(name="Drill", location_id=str(where.id)))
    borrowed = repo.create_item(ItemCreate(name="Ladder", location_id=str(where.id)))
    repo.update_item(str(borrowed.id), ItemUpdate(checked_out=True))
    return repo, str(borrowed.id)


def test_a_consistent_repository_reports_nothing() -> None:
    """The healthy answer is an empty list — which is what the oracle demands."""

    repo, _ = _seeded()

    assert collect_index_issues(repo) == []


@pytest.mark.index_drift
def test_an_item_missing_from_the_checked_out_index_is_reported() -> None:
    """Drift between an item and its index entry is detected."""

    repo, borrowed_id = _seeded()
    internal_indexes(repo)["checked_out_item_ids"].discard(borrowed_id)

    assert "checked_out_item_missing_from_index" in collect_index_issues(repo)


def test_every_count_is_compared_against_the_collection_it_summarises() -> None:
    """All five count checks fire when the served numbers stop matching the collections."""

    repo, _ = _seeded()
    served = {
        "items_total": 99,
        "locations_total": 99,
        "checked_out_count": 99,
        "low_stock_count": 99,
        "no_location_count": 99,
    }

    # Scoped to the assertion: the suite's own index check runs at teardown and
    # must see the real counts, whichever fixture the test runner tears down first.
    with patch.object(Repository, "get_counts", lambda _self: served):
        issues = set(collect_index_issues(repo))

    assert issues == {
        "items_total_count_mismatch",
        "locations_total_count_mismatch",
        "checked_out_count_mismatch",
        "low_stock_count_mismatch",
        "no_location_count_mismatch",
    }
