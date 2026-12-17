"""Items inside other items: a mobile container carries what it holds.

An item has one place: a location, an area, or a container. A contained item's
location, area and path are derived from its outermost container, so moving
the container moves its contents without writing them. Filters, counts and
sorting read that derived place. No item holds itself, and no chain runs more
than ``CONTAINER_MAX_DEPTH`` containers deep.
"""

from __future__ import annotations

import copy
import uuid

import pytest
from custom_components.haventory.exceptions import ValidationError
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.query import ItemFilter, Sort
from custom_components.haventory.repository import Repository
from custom_components.haventory.validation import CONTAINER_MAX_DEPTH


def _workshop() -> tuple[Repository, dict[str, uuid.UUID]]:
    """A toolbox on a garage shelf holding a meter and a case with a crimper in it."""

    repo = Repository()
    garage = repo.create_location(name="Garage", area_id="garage_area")
    shelf = repo.create_location(name="Shelf", parent_id=garage.id)
    attic = repo.create_location(name="Attic")
    box = repo.create_item(ItemCreate(name="Toolbox", location_id=str(shelf.id)))
    meter = repo.create_item(ItemCreate(name="Multimeter", container_id=str(box.id)))
    case = repo.create_item(ItemCreate(name="Crimp case", container_id=str(box.id)))
    crimper = repo.create_item(ItemCreate(name="Crimper", container_id=str(case.id)))
    ids = {
        "garage": garage.id,
        "shelf": shelf.id,
        "attic": attic.id,
        "box": box.id,
        "meter": meter.id,
        "case": case.id,
        "crimper": crimper.id,
    }
    return repo, ids


def _names(repo: Repository, flt: ItemFilter, sort: Sort | None = None) -> list[str]:
    return [it.name for it in repo.list_items(flt=flt, sort=sort, limit=None)["items"]]


def test_a_contained_item_takes_its_place_from_the_outermost_container() -> None:
    repo, t = _workshop()
    crimper = repo.get_item(t["crimper"])

    assert [ref.name for ref in crimper.container_path] == ["Toolbox", "Crimp case"]
    assert crimper.location_id is None
    assert crimper.placed_location_id == t["shelf"]
    assert crimper.location_path.display_path == "Garage / Shelf"
    direct = sorted([str(t["meter"]), str(t["case"])])
    assert repo.content_count(t["box"]) == len(direct)
    assert repo.contents_below(t["box"]) == [*direct, str(t["crimper"])]


def test_moving_a_container_moves_its_contents_without_writing_them() -> None:
    repo, t = _workshop()
    before = repo.get_item(t["crimper"]).version

    repo.update_item(t["box"], ItemUpdate(location_id=str(t["attic"])))

    crimper = repo.get_item(t["crimper"])
    assert crimper.placed_location_id == t["attic"]
    assert crimper.location_path.display_path == "Attic"
    assert crimper.version == before
    assert _names(repo, ItemFilter(location_id=str(t["garage"]))) == []


def test_renaming_a_container_renames_it_in_the_path_of_what_it_holds() -> None:
    repo, t = _workshop()

    repo.update_item(t["case"], ItemUpdate(name="Blue case"))

    assert [r.name for r in repo.get_item(t["crimper"]).container_path] == ["Toolbox", "Blue case"]
    assert _names(repo, ItemFilter(q="blue case")) == ["Blue case", "Crimper"]


def test_moving_a_location_moves_what_its_containers_hold() -> None:
    repo, t = _workshop()

    repo.update_location(t["shelf"], new_parent_id=t["attic"])

    assert repo.get_item(t["crimper"]).location_path.display_path == "Attic / Shelf"


@pytest.mark.parametrize(
    ("placement", "expected"),
    [
        ({"location_id": "attic"}, "location"),
        ({"area_id": "kitchen"}, "area"),
        ({"container_id": "case"}, "container"),
    ],
)
def test_naming_one_place_clears_the_others(placement, expected) -> None:
    repo, t = _workshop()
    payload = {k: (str(t[v]) if v in t else v) for k, v in placement.items()}

    moved = repo.update_item(t["meter"], ItemUpdate(**payload))

    assert (moved.location_id is not None, moved.area_id is not None) == (
        expected == "location",
        expected == "area",
    )
    assert (moved.container_id is not None) == (expected == "container")


def test_more_than_one_place_is_refused() -> None:
    repo, t = _workshop()

    with pytest.raises(ValidationError) as refused:
        repo.create_item(
            ItemCreate(name="Both", location_id=str(t["shelf"]), container_id=str(t["box"]))
        )

    assert refused.value.translation_key == "placement_conflict"


@pytest.mark.parametrize(
    ("item", "container", "key"),
    [
        ("box", "box", "container_cycle"),
        ("box", "crimper", "container_cycle"),
        ("meter", "missing", "container_not_found"),
    ],
)
def test_an_unusable_container_is_refused(item, container, key) -> None:
    repo, t = _workshop()
    target = str(t[container]) if container in t else str(uuid.uuid4())
    before = repo.get_item(t[item])

    with pytest.raises(ValidationError) as refused:
        repo.update_item(t[item], ItemUpdate(container_id=target))

    assert refused.value.translation_key == key
    assert repo.get_item(t[item]) is before


def test_nesting_stops_at_the_cap_counting_what_the_moved_item_holds() -> None:
    repo = Repository()
    chain = [repo.create_item(ItemCreate(name="Level 0"))]
    for depth in range(1, CONTAINER_MAX_DEPTH + 1):
        chain.append(
            repo.create_item(ItemCreate(name=f"Level {depth}", container_id=str(chain[-1].id)))
        )

    with pytest.raises(ValidationError) as refused:
        repo.create_item(ItemCreate(name="Too deep", container_id=str(chain[-1].id)))
    assert refused.value.translation_key == "container_too_deep"

    # A box holding one item fits one level less deep than an empty one would.
    box = repo.create_item(ItemCreate(name="Box"))
    repo.create_item(ItemCreate(name="In box", container_id=str(box.id)))
    with pytest.raises(ValidationError):
        repo.update_item(box.id, ItemUpdate(container_id=str(chain[-2].id)))
    repo.update_item(box.id, ItemUpdate(container_id=str(chain[-3].id)))


@pytest.mark.parametrize(
    ("flt", "expected"),
    [
        (
            ItemFilter(location_id="garage", include_subtree=True),
            {"Toolbox", "Multimeter", "Crimp case", "Crimper"},
        ),
        (
            ItemFilter(location_id="shelf", include_subtree=False),
            {"Toolbox", "Multimeter", "Crimp case", "Crimper"},
        ),
        (ItemFilter(area_id="garage_area"), {"Toolbox", "Multimeter", "Crimp case", "Crimper"}),
        (ItemFilter(container_id="box"), {"Multimeter", "Crimp case"}),
        (ItemFilter(container_id="case"), {"Crimper"}),
        (ItemFilter(orphaned_only=True), {"Loose"}),
        (ItemFilter(q="toolbox"), {"Toolbox", "Multimeter", "Crimp case", "Crimper"}),
    ],
)
def test_filters_read_the_place_a_container_gives(flt, expected) -> None:
    repo, t = _workshop()
    repo.create_item(ItemCreate(name="Loose"))
    resolved = ItemFilter(**{k: str(t[v]) if v in t else v for k, v in flt.items()})

    assert set(_names(repo, resolved)) == expected


def test_counts_put_contained_items_under_their_containers_place() -> None:
    repo, t = _workshop()
    repo.create_item(ItemCreate(name="Loose"))

    assert repo.get_counts()["no_location_count"] == 1
    on_shelf = {"Toolbox", "Multimeter", "Crimp case", "Crimper"}
    assert repo.count_matching_by_location()[str(t["shelf"])] == len(on_shelf)
    crate = repo.create_item(ItemCreate(name="Crate", area_id="kitchen"))
    repo.create_item(ItemCreate(name="Lid", container_id=str(crate.id)))
    assert repo.count_items_placed_in_areas() == {"kitchen": (2, None)}


def test_a_location_sort_puts_contents_after_their_container() -> None:
    repo, t = _workshop()
    repo.create_item(ItemCreate(name="Anvil", location_id=str(t["shelf"])))

    names = _names(repo, ItemFilter(), Sort(field="location", order="asc"))

    assert names.index("Anvil") < names.index("Multimeter")
    assert names.index("Multimeter") < names.index("Crimper")


def test_deleting_a_container_is_refused_until_its_contents_are_released() -> None:
    repo, t = _workshop()

    with pytest.raises(ValidationError) as refused:
        repo.delete_item(t["box"])
    assert refused.value.translation_key == "item_has_contents"
    assert refused.value.translation_placeholders == {"count": "2"}

    meter_version = repo.get_item(t["meter"]).version
    repo.delete_item(t["box"], contents="release")

    meter = repo.get_item(t["meter"])
    assert meter.location_id == t["shelf"]
    assert meter.container_id is None
    assert meter.version == meter_version + 1
    # What the released case holds stays inside it.
    assert [r.name for r in repo.get_item(t["crimper"]).container_path] == ["Crimp case"]
    assert repo.get_item(t["crimper"]).placed_location_id == t["shelf"]


def test_contents_survive_a_round_trip_and_a_loose_item_saves_no_container_key() -> None:
    repo, t = _workshop()

    state = repo.export_state()
    reloaded = Repository.from_state(state)

    assert "container_id" not in state["items"][str(t["box"])]
    assert state["items"][str(t["meter"])]["container_id"] == str(t["box"])
    assert reloaded.get_item(t["crimper"]).containment == repo.get_item(t["crimper"]).containment


@pytest.mark.parametrize("damage", ["missing_container", "cycle", "too_deep"])
def test_a_load_cuts_a_broken_chain_and_reports_the_item_it_cut(damage) -> None:
    repo, t = _workshop()
    # A copy: the exported rows are the repository's cached saved form.
    state = copy.deepcopy(repo.export_state())
    rows = state["items"]
    if damage == "missing_container":
        del rows[str(t["box"])]
        cut = t["meter"]
    elif damage == "cycle":
        rows[str(t["box"])].pop("location_id")
        rows[str(t["box"])]["container_id"] = str(t["crimper"])
        cut = None
    else:
        parent = t["crimper"]
        for depth in range(CONTAINER_MAX_DEPTH):
            child = uuid.uuid4()
            rows[str(child)] = {**rows[str(t["crimper"])], "id": str(child), "name": f"D{depth}"}
            rows[str(child)]["container_id"] = str(parent)
            parent = child
        cut = None

    reloaded = Repository.from_state(state)
    report = reloaded.last_load_report

    assert report.has_corruption
    reasons = {"missing_container": "missing", "cycle": "loop", "too_deep": "too_deep"}
    assert {reason for _, _, reason in report.items_missing_location} == {reasons[damage]}
    if cut is not None:
        assert str(cut) in {item_id for item_id, _, _ in report.items_missing_location}
        assert reloaded.get_item(cut).container_id is None


def test_deleting_a_box_with_its_contents_deletes_everything_inside_it() -> None:
    repo, t = _workshop()
    outside = repo.create_item(ItemCreate(name="Manual", related_ids=[str(t["crimper"])]))
    before = repo.get_item(outside.id).version

    deleted = repo.delete_item(t["box"], contents="delete")

    assert set(deleted) == {str(t["meter"]), str(t["case"]), str(t["crimper"])}
    assert [it.name for it in repo.iter_items()] == ["Manual"]
    # A link to an item deleted with the box is taken off the item left behind.
    assert repo.get_item(outside.id).related_ids == ()
    assert repo.get_item(outside.id).version == before + 1


def test_a_delete_naming_an_unknown_fate_for_the_contents_is_refused() -> None:
    repo, t = _workshop()

    with pytest.raises(ValidationError):
        repo.delete_item(t["box"], contents="keep")

    assert repo.content_count(t["box"]) == 2  # noqa: PLR2004 - the meter and the case
