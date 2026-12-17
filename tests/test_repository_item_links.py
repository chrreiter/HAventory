"""Related items: links saved on both items, as versioned edits of each.

A link is symmetric. Whichever item a write names, both rows carry it, both
versions move, and a delete takes the link off the item left behind. The cap
counts both sides, and a load completes a half link rather than dropping it.
"""

from __future__ import annotations

import copy
import uuid

import pytest
from custom_components.haventory.exceptions import NotFoundError, ValidationError
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.query import ItemFilter
from custom_components.haventory.repository import Repository
from custom_components.haventory.validation import RELATED_MAX_COUNT


def _links(repo: Repository, item_id: uuid.UUID) -> set[str]:
    return {str(r) for r in repo.get_item(item_id).related_ids}


def _pair() -> tuple[Repository, uuid.UUID, uuid.UUID]:
    repo = Repository()
    vacuum = repo.create_item(ItemCreate(name="Vacuum cleaner"))
    bags = repo.create_item(ItemCreate(name="Filter bags", related_ids=[str(vacuum.id)]))
    return repo, vacuum.id, bags.id


def test_a_link_named_on_create_is_saved_on_both_items() -> None:
    repo, vacuum, bags = _pair()

    assert _links(repo, bags) == {str(vacuum)}
    assert _links(repo, vacuum) == {str(bags)}
    # The other item changed, so a client holding its version must re-read it.
    assert repo.get_item(vacuum).version == repo.get_item(bags).version + 1


def test_a_link_added_or_removed_on_update_moves_both_items() -> None:
    repo, vacuum, bags = _pair()
    hose = repo.create_item(ItemCreate(name="Spare hose"))

    repo.update_item(vacuum, ItemUpdate(related_add=[str(hose.id)], related_remove=[str(bags)]))

    assert _links(repo, vacuum) == {str(hose.id)}
    assert _links(repo, hose.id) == {str(vacuum)}
    assert _links(repo, bags) == set()


def test_adding_a_link_that_exists_and_removing_one_that_does_not_change_nothing() -> None:
    repo, vacuum, bags = _pair()
    stranger = repo.create_item(ItemCreate(name="Stranger"))
    before = repo.get_item(bags).version

    repo.update_item(vacuum, ItemUpdate(related_add=[str(bags)], related_remove=[str(stranger.id)]))

    assert repo.get_item(bags).version == before
    assert _links(repo, stranger.id) == set()


@pytest.mark.parametrize(
    ("make_payload", "key", "error"),
    [
        (lambda own, _: {"related_add": [own]}, "related_self", ValidationError),
        (lambda _, missing: {"related_add": [missing]}, "related_not_found", ValidationError),
        (lambda *_: {"related_add": ["not-a-uuid"]}, None, ValidationError),
        (lambda *_: {"related_add": "a string"}, None, ValidationError),
    ],
)
def test_an_update_naming_an_unusable_link_is_refused(make_payload, key, error) -> None:
    repo, vacuum, _ = _pair()
    before = repo.get_item(vacuum)

    with pytest.raises(error) as refused:
        repo.update_item(vacuum, make_payload(str(vacuum), str(uuid.uuid4())))

    if key is not None:
        assert refused.value.translation_key == key
    assert repo.get_item(vacuum) is before


def test_a_create_naming_a_missing_item_is_refused() -> None:
    repo = Repository()

    with pytest.raises(ValidationError) as refused:
        repo.create_item(ItemCreate(name="Bags", related_ids=[str(uuid.uuid4())]))

    assert refused.value.translation_key == "related_not_found"
    assert list(repo.iter_items()) == []


def test_the_cap_refuses_growth_on_either_side_of_a_link() -> None:
    repo = Repository()
    hub = repo.create_item(ItemCreate(name="Hub"))
    for n in range(RELATED_MAX_COUNT):
        repo.create_item(ItemCreate(name=f"Part {n}", related_ids=[str(hub.id)]))
    lone = repo.create_item(ItemCreate(name="Lone"))

    # The hub is full, whether the new link is written from it or onto it.
    for write in (
        lambda: repo.update_item(hub.id, ItemUpdate(related_add=[str(lone.id)])),
        lambda: repo.update_item(lone.id, ItemUpdate(related_add=[str(hub.id)])),
        lambda: repo.create_item(ItemCreate(name="One more", related_ids=[str(hub.id)])),
    ):
        with pytest.raises(ValidationError) as refused:
            write()
        assert refused.value.translation_key == "related_too_many"

    # Losing a link is always allowed.
    some_part = next(iter(repo.get_item(hub.id).related_ids))
    repo.update_item(hub.id, ItemUpdate(related_remove=[str(some_part)]))
    assert len(repo.get_item(hub.id).related_ids) == RELATED_MAX_COUNT - 1


def test_deleting_an_item_takes_its_links_off_the_items_it_was_linked_to() -> None:
    repo, vacuum, bags = _pair()
    before = repo.get_item(vacuum).version

    repo.delete_item(bags)

    assert _links(repo, vacuum) == set()
    assert repo.get_item(vacuum).version == before + 1
    with pytest.raises(NotFoundError):
        repo.get_item(bags)


def test_related_to_lists_the_linked_items_and_nothing_else() -> None:
    repo, vacuum, bags = _pair()
    repo.create_item(ItemCreate(name="Unrelated"))

    linked = repo.list_items(flt=ItemFilter(related_to=str(vacuum)), limit=None)["items"]

    assert [it.id for it in linked] == [bags]
    assert repo.list_items(flt=ItemFilter(related_to=str(uuid.uuid4())))["items"] == []


def test_links_survive_a_round_trip_and_an_item_without_links_saves_no_key() -> None:
    repo, vacuum, bags = _pair()
    alone = repo.create_item(ItemCreate(name="Alone"))

    state = repo.export_state()
    reloaded = Repository.from_state(state)

    assert "related_ids" not in state["items"][str(alone.id)]
    assert _links(reloaded, vacuum) == {str(bags)}
    assert _links(reloaded, bags) == {str(vacuum)}


@pytest.mark.parametrize(
    ("vacuum_row_links", "bags_row_links", "expected"),
    [
        # A half link, as a hand edit or an unreadable partner row leaves it, is completed.
        (None, "vacuum", {"vacuum": {"bags"}, "bags": {"vacuum"}}),
        # A link to an item the load does not hold, or to the item itself, is dropped.
        (["missing"], ["self"], {"vacuum": set(), "bags": set()}),
    ],
)
def test_a_load_completes_half_links_and_drops_dangling_ones(
    vacuum_row_links, bags_row_links, expected
) -> None:
    repo, vacuum, bags = _pair()
    # A copy: the exported rows are the repository's cached saved form.
    state = copy.deepcopy(repo.export_state())
    names = {"vacuum": str(vacuum), "bags": str(bags), "missing": str(uuid.uuid4())}

    def as_ids(row_links, own: str) -> list[str]:
        if row_links == "vacuum":
            return [names["vacuum"]]
        return [own if n == "self" else names[n] for n in row_links or []]

    state["items"][str(vacuum)]["related_ids"] = as_ids(vacuum_row_links, str(vacuum))
    state["items"][str(bags)]["related_ids"] = as_ids(bags_row_links, str(bags))
    reloaded = Repository.from_state(state)

    assert not reloaded.last_load_report.has_corruption
    assert _links(reloaded, vacuum) == {names[n] for n in expected["vacuum"]}
    assert _links(reloaded, bags) == {names[n] for n in expected["bags"]}
