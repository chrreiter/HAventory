"""What ``load_state`` refuses to make sense of, and how it says so.

A corrupt or hand-edited ``haventory_store`` is the only way these paths are
reached: the import route rebuilds paths through ``build_location_path_from_map``,
whose own guard rejects a cyclic document before any state swap, and
``update_location`` refuses a move under a descendant. So everything here is about
the setup path reading a file somebody else wrote.

Two properties have to hold:

- the walk **terminates** — a cyclic parent chain is followed once per item
  during Home Assistant startup, so a walk that does not end never lets the
  instance finish booting;
- the damage is **reported** — entries that cannot be loaded are dropped from
  memory, and the next save would write the store without them.
"""

from __future__ import annotations

import logging
import uuid

import pytest
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.load_report import LOAD_DROP_LOG_LIMIT, LoadReport
from custom_components.haventory.location_paths import walk_location_chain
from custom_components.haventory.query import ItemFilter
from custom_components.haventory.repository import Repository
from custom_components.haventory.storage import CURRENT_SCHEMA_VERSION
from custom_components.haventory.validation import NAME_MAX_LENGTH

from repository_invariants import internal_indexes

EDITED_QUANTITY = 2


def _loc(
    loc_id: str, name: str, parent_id: str | None, id_path: list[str] | None = None
) -> dict[str, object]:
    """A location row as the store holds it, parent link and saved path included."""

    id_path = id_path or [loc_id]
    names = ["x"] * (len(id_path) - 1) + [name]
    return {
        "id": loc_id,
        "name": name,
        "parent_id": parent_id,
        "area_id": None,
        "path": {
            "id_path": id_path,
            "name_path": names,
            "display_path": " / ".join(names),
            "sort_key": " / ".join(names).casefold(),
        },
    }


def _cyclic_payload() -> dict[str, object]:
    """Two locations that are each other's parent, with an item in one."""

    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    item_id = str(uuid.uuid4())
    return {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {a: _loc(a, "A", b), b: _loc(b, "B", a)},
        "items": {
            item_id: {
                "id": item_id,
                "name": "Drill",
                "location_id": a,
                "quantity": 1,
                "status": "ok",
                "checked_out": False,
                "tags": [],
                "custom_fields": {},
                "version": 1,
            }
        },
    }


def test_a_cyclic_parent_chain_terminates() -> None:
    """The load completes at all, on a payload whose parents point in a circle.

    Asserted by the call returning rather than by a wall-clock bound, which is
    what makes it meaningful in CI.
    """

    payload = _cyclic_payload()

    repo = Repository.from_state(payload)

    assert isinstance(repo, Repository)
    assert set(repo.export_state()["locations"]) == set(payload["locations"])


def test_a_subtree_filter_on_a_tree_a_lossy_load_left_behind() -> None:
    """A loop answers as one subtree, and a parent the load dropped has none.

    The dropped parent's id is still in the saved path of the location below
    it, so a path match alone would find that location's items under it. The
    load makes the location a root, which no longer sits below the parent.
    """

    a, b, below, dropped, orphan = (str(uuid.uuid4()) for _ in range(5))

    def item(name: str, location_id: str) -> dict[str, object]:
        return {"id": str(uuid.uuid4()), "name": name, "location_id": location_id}

    rows = [item("Drill", a), item("Saw", below), item("Tape", orphan)]
    repo = Repository.from_state(
        {
            "schema_version": CURRENT_SCHEMA_VERSION,
            # No path can be built for a loop, so its members keep the path they
            # were saved with, and so do their items.
            "locations": {
                a: _loc(a, "A", b),
                b: _loc(b, "B", a),
                below: _loc(below, "Below", a, [a, below]),
                orphan: _loc(orphan, "Orphan", dropped, [dropped, orphan]),
            },
            "items": {str(row["id"]): row for row in rows},
        }
    )

    def under(location_id: str) -> set[str]:
        flt = ItemFilter(location_id=location_id, include_subtree=True)
        return {it.name for it in repo.list_items(flt=flt)["items"]}

    assert under(a) == {"Drill", "Saw"}
    assert repo.get_location_item_counts(b) == {"direct": 0, "subtree": 2}
    assert under(dropped) == set()
    assert under(orphan) == {"Tape"}
    assert repo.get_location_item_counts(orphan) == {"direct": 1, "subtree": 1}


def _orphaned_chain() -> tuple[dict[str, object], dict[str, str]]:
    """Keller > Regal > Fach > Box, with Regal's row unreadable and an item in Fach."""

    ids = {n: str(uuid.uuid4()) for n in ("keller", "regal", "fach", "box", "item")}
    keller, regal, fach, box = (ids[n] for n in ("keller", "regal", "fach", "box"))
    payload: dict[str, object] = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {
            keller: _loc(keller, "Keller", None),
            regal: "unreadable",
            fach: _loc(fach, "Fach", regal, [keller, regal, fach]),
            box: _loc(box, "Box", fach, [keller, regal, fach, box]),
        },
        "items": {
            ids["item"]: {
                "id": ids["item"],
                "name": "Drill",
                "location_id": fach,
                "location_path": _loc(fach, "Fach", regal, [keller, regal, fach])["path"],
            }
        },
    }
    return payload, ids


def test_a_location_whose_parent_was_dropped_becomes_a_root_with_its_subtree() -> None:
    """Only the location naming the dropped row is re-rooted, and what is below follows it."""

    payload, ids = _orphaned_chain()
    repo = Repository.from_state(payload)

    report = repo.last_load_report
    assert report.dropped_location_ids == (ids["regal"],)
    assert report.locations_missing_parent == ((ids["fach"], ids["regal"]),)
    assert report.cyclic_location_ids == ()
    assert report.unrooted_location_ids == ()
    assert report.has_corruption

    assert repo.children_of(None) == {ids["keller"], ids["fach"]}
    assert repo.children_of(ids["fach"]) == {ids["box"]}
    assert repo.get_location(ids["fach"]).parent_id is None
    assert repo.get_location(ids["box"]).path.display_path == "Fach / Box"
    # The saved path still named the dropped Regal.
    drill = repo.get_item(ids["item"])
    assert drill.location_path.display_path == "Fach"
    assert repo.get_location_item_counts(ids["fach"]) == {"direct": 1, "subtree": 1}


def test_a_re_rooted_location_does_not_keep_an_area_it_held_below_a_root() -> None:
    """The stale area is dropped before the re-root, which would otherwise promote it."""

    payload, ids = _orphaned_chain()
    locations = payload["locations"]
    assert isinstance(locations, dict)
    locations[ids["fach"]]["area_id"] = "area-old"

    repo = Repository.from_state(payload)

    assert repo.get_location(ids["fach"]).parent_id is None
    assert repo.get_location(ids["fach"]).area_id is None
    assert repo.effective_area_id(ids["fach"]) is None


def test_a_re_rooted_location_and_its_items_can_be_edited() -> None:
    payload, ids = _orphaned_chain()
    repo = Repository.from_state(payload)

    assert repo.update_item(ids["item"], ItemUpdate(quantity=2)).quantity == EDITED_QUANTITY
    created = repo.create_item(ItemCreate(name="Saw", location_id=ids["fach"]))
    assert created.location_path.display_path == "Fach"
    assert repo.update_location(ids["fach"], name="Fach 2").name == "Fach 2"
    assert repo.get_item(ids["item"]).location_path.display_path == "Fach 2"
    assert repo.get_location(ids["box"]).path.display_path == "Fach 2 / Box"
    assert repo.update_location(ids["fach"], new_parent_id=ids["keller"]).parent_id is not None


def test_a_loop_is_reported_as_a_cycle_and_not_as_a_missing_parent() -> None:
    repo = Repository.from_state(_cyclic_payload())

    assert repo.last_load_report.cyclic_location_ids
    assert repo.last_load_report.locations_missing_parent == ()


def test_a_self_parenting_location_terminates() -> None:
    """The one-node cycle: a location whose parent is itself."""

    loc_id = str(uuid.uuid4())
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {loc_id: _loc(loc_id, "Loop", loc_id)},
        "items": {},
    }

    repo = Repository.from_state(payload)

    assert repo.last_load_report.cyclic_location_ids == (loc_id,)


def test_an_acyclic_tree_keeps_its_full_ancestry() -> None:
    """The guard must not truncate a legitimate chain — three levels stay three."""

    repo = Repository()
    top = repo.create_location(name="House")
    mid = repo.create_location(name="Garage", parent_id=str(top.id))
    leaf = repo.create_location(name="Shelf", parent_id=str(mid.id))

    chain = walk_location_chain(leaf.id, locations_by_id=internal_indexes(repo)["locations_by_id"])

    assert [loc.id for loc in chain] == [leaf.id, mid.id, top.id]
    assert repo.last_load_report.cyclic_location_ids == ()


def test_a_clean_payload_reports_nothing() -> None:
    """The report is empty for a store this build can read end to end."""

    source = Repository()
    where = source.create_location(name="Garage")
    source.create_item(ItemCreate(name="Drill", location_id=str(where.id)))

    restored = Repository.from_state(source.export_state())

    assert restored.last_load_report == LoadReport()
    assert restored.last_load_report.has_corruption is False


def test_a_broken_item_is_reported_and_logged_at_error(caplog) -> None:
    """A row that cannot be loaded is named, not passed over in silence."""

    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": {"not-a-uuid": {"id": "not-a-uuid", "name": "Broken"}},
    }

    with caplog.at_level(logging.DEBUG):
        repo = Repository.from_state(payload)

    assert repo.last_load_report.dropped_item_ids == ("not-a-uuid",)
    assert repo.last_load_report.has_corruption is True
    failures = [r for r in caplog.records if "Failed to load item" in r.getMessage()]
    assert [r.levelno for r in failures] == [logging.ERROR]


def test_a_stored_key_with_a_percent_sign_still_reaches_the_log(caplog) -> None:
    """The key comes from the file, and the log line is passed `%`-args.

    A `%` in it once made `logging` fail to format the record, which dropped the
    one line naming the corrupt row.
    """

    key = "50%s off %d"
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": {key: {"id": key, "name": "Broken"}},
    }

    with caplog.at_level(logging.DEBUG):
        Repository.from_state(payload)

    failures = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert [r.getMessage() for r in failures] == [
        'Failed to load item from persisted state op=load_state_items item_id="50%s off %d"'
    ]


def test_a_broken_location_is_reported_and_logged_at_error(caplog) -> None:
    """Same for the location half of the load."""

    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {"nope": {"id": "nope", "name": ""}},
        "items": {},
    }

    with caplog.at_level(logging.DEBUG):
        repo = Repository.from_state(payload)

    assert repo.last_load_report.dropped_location_ids == ("nope",)
    failures = [r for r in caplog.records if "Failed to load location" in r.getMessage()]
    assert [r.levelno for r in failures] == [logging.ERROR]


def test_a_cycle_is_reported_without_dropping_anything() -> None:
    """Cyclic locations are reported, not removed.

    Dropping one cascades into its children and their items, and setup refuses on
    the report anyway — so nothing is rewritten and the file stays repairable.
    """

    payload = _cyclic_payload()

    repo = Repository.from_state(payload)
    report = repo.last_load_report

    assert set(report.cyclic_location_ids) == set(payload["locations"])
    assert report.dropped_location_ids == ()
    assert report.dropped_item_ids == ()
    assert report.has_corruption is True


def test_only_the_cycle_members_are_named_as_cyclic() -> None:
    """A branch hanging off a cycle is reported apart from the cycle itself.

    Only a member's own ``parent_id`` closes the loop, so it is the only row an
    edit can fix; the descendants are unreachable purely as a consequence. Naming
    them together sends the user to rows where there is nothing to change — and
    because ids sort arbitrarily, the members can fall outside a truncated sample
    entirely, which is what a real two-location cycle with three descendants did.
    """

    payload = _cyclic_payload()
    a, b = sorted(payload["locations"])  # type: ignore[arg-type]
    below = [str(uuid.uuid4()) for _ in range(3)]
    parent = a
    for index, child in enumerate(below):
        payload["locations"][child] = _loc(child, f"Below {index}", parent)  # type: ignore[index]
        parent = child

    report = Repository.from_state(payload).last_load_report

    assert set(report.cyclic_location_ids) == {a, b}
    assert set(report.unrooted_location_ids) == set(below)
    assert not set(report.cyclic_location_ids) & set(report.unrooted_location_ids)


def test_a_wholesale_item_corruption_does_not_flood_the_log(caplog) -> None:
    """Every broken row is counted; only the first few are named.

    The log is where the refusal message sends the user, so a store with a
    thousand unreadable rows must not bury every other line under a thousand
    ERROR records.
    """

    broken = {f"not-a-uuid-{n}": {"id": f"not-a-uuid-{n}", "name": "Broken"} for n in range(200)}
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": broken,
    }

    with caplog.at_level(logging.DEBUG):
        repo = Repository.from_state(payload)

    assert len(repo.last_load_report.dropped_item_ids) == len(broken)
    named = [r for r in caplog.records if "Failed to load item" in r.getMessage()]
    assert len(named) == LOAD_DROP_LOG_LIMIT
    # The count still reaches the log — it is the part that says how bad it is.
    overflow = [r for r in caplog.records if "Further rows failed to load" in r.getMessage()]
    assert [getattr(r, "dropped_total", None) for r in overflow] == [len(broken)]


def test_a_bounded_corruption_logs_every_row_and_no_summary(caplog) -> None:
    """Under the cap nothing is withheld, and no summary claims otherwise."""

    broken = {f"not-a-uuid-{n}": {"id": f"not-a-uuid-{n}", "name": "Broken"} for n in range(3)}
    payload = {"schema_version": CURRENT_SCHEMA_VERSION, "locations": {}, "items": broken}

    with caplog.at_level(logging.DEBUG):
        Repository.from_state(payload)

    named = [r for r in caplog.records if "Failed to load item" in r.getMessage()]
    assert len(named) == len(broken)
    assert not [r for r in caplog.records if "Further rows failed to load" in r.getMessage()]


@pytest.mark.parametrize(
    ("report", "expected"),
    [
        (LoadReport(), False),
        (LoadReport(dropped_item_ids=("i",)), True),
        (LoadReport(dropped_location_ids=("l",)), True),
        (LoadReport(cyclic_location_ids=("c",)), True),
        (LoadReport(unrooted_location_ids=("u",)), True),
        (LoadReport(locations_missing_parent=(("l", "p"),)), True),
        (LoadReport(items_missing_location=(("i", "l", "missing"),)), True),
    ],
)
def test_has_corruption_covers_every_kind(report: LoadReport, expected: bool) -> None:
    """Setup keys off this one property, so each tuple has to feed it."""

    assert report.has_corruption is expected


def test_a_reload_leaves_exactly_what_a_fresh_repository_holds() -> None:
    """One list of fields, so neither construction path can outgrow the other.

    A field only ``__init__`` sets survives a reload carrying the previous
    load's content; a field only the reset sets is missing until the first
    load. Both show up here as a difference between the two repositories.
    """

    used = Repository()
    where = used.create_location(name="Garage")
    used.create_item(ItemCreate(name="Drill", location_id=str(where.id)))

    used.load_state({"schema_version": CURRENT_SCHEMA_VERSION, "locations": {}, "items": {}})

    assert vars(used) == vars(Repository())


#: Marks a key a case wants *absent* rather than set to something unreadable.
#: The two are different bugs — a missing key read as ``""``, a stored ``null``
#: as the literal ``"None"`` — so both have to be reachable from one table.
ABSENT = object()


def _without_absent(row: dict[str, object]) -> dict[str, object]:
    return {key: value for key, value in row.items() if value is not ABSENT}


def _item(item_id: str, **overrides: object) -> dict[str, object]:
    """An item row as the store holds it, with one field bent out of shape."""

    row: dict[str, object] = {
        "id": item_id,
        "name": "Drill",
        "location_id": None,
        "quantity": 1,
        "status": "ok",
        "checked_out": False,
        "tags": [],
        "custom_fields": {},
        "version": 1,
    }
    row.update(overrides)
    return _without_absent(row)


#: Every spelling of "this row has no name". ``.get("name", "")`` answered the
#: first with ``""`` and the second with the literal string ``"None"``; the rest
#: are what a third-party writer or a hand-edit produces.
UNREADABLE_NAMES: list[tuple[str, dict[str, object]]] = [
    ("missing", {"name": ABSENT}),
    ("null", {"name": None}),
    ("blank", {"name": ""}),
    ("whitespace", {"name": "   "}),
    ("number", {"name": 42}),
    ("list", {"name": ["Drill"]}),
]
UNREADABLE_IDS = [label for label, _ in UNREADABLE_NAMES]


@pytest.mark.parametrize(("label", "overrides"), UNREADABLE_NAMES, ids=UNREADABLE_IDS)
def test_an_item_with_no_readable_name_is_dropped(label: str, overrides: dict[str, object]) -> None:
    """A row no write path could have produced is corrupt, not an item named "".

    The write paths all refuse a name that is empty after a trim, so the load
    path drops such a row rather than coercing it: a coerced row is one the model
    itself rejects, made permanent by the next save, and an empty name indexes no
    search tokens, so it is unfindable as well as unnameable.
    """

    item_id = str(uuid.uuid4())
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": {item_id: _item(item_id, **overrides)},
    }

    repo = Repository.from_state(payload)

    assert repo.last_load_report.dropped_item_ids == (item_id,)
    assert repo.last_load_report.has_corruption is True
    assert repo.export_state()["items"] == {}


@pytest.mark.parametrize(("label", "overrides"), UNREADABLE_NAMES, ids=UNREADABLE_IDS)
def test_a_location_with_no_readable_name_is_dropped(
    label: str, overrides: dict[str, object]
) -> None:
    """The location twin behaves the same — it had the identical coercion."""

    loc_id = str(uuid.uuid4())
    row = _loc(loc_id, "Garage", None)
    row.update(overrides)
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {loc_id: _without_absent(row)},
        "items": {},
    }

    repo = Repository.from_state(payload)

    assert repo.last_load_report.dropped_location_ids == (loc_id,)
    assert repo.export_state()["locations"] == {}


def test_an_unreadable_name_is_logged_at_error_like_any_other_corrupt_row(caplog) -> None:
    """It reaches the same report and the same log line the Repairs card reads.

    No new wiring was needed: ``ValidationError`` is already what both ``except``
    blocks in ``load_state`` catch, so the row lands in ``dropped_item_ids`` and
    feeds the corrupt-store repair that shipped with the load report.
    """

    item_id = str(uuid.uuid4())
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": {item_id: _item(item_id, name=None)},
    }

    with caplog.at_level(logging.DEBUG):
        Repository.from_state(payload)

    failures = [r for r in caplog.records if "Failed to load item" in r.getMessage()]
    assert [r.levelno for r in failures] == [logging.ERROR]
    assert [getattr(r, "item_id", None) for r in failures] == [item_id]


def test_a_name_that_only_needs_trimming_still_loads() -> None:
    """Padding is not corruption, and the row keeps the name a write would give it.

    Every write path trims, so a padded stored name is a hand-edit rather than
    something this codebase wrote — and the honest reading of it is the trimmed
    name, not a refusal.
    """

    item_id, loc_id = str(uuid.uuid4()), str(uuid.uuid4())
    location = _loc(loc_id, "Garage", None)
    location["name"] = "  Garage  "
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {loc_id: location},
        "items": {item_id: _item(item_id, name="  Drill  ")},
    }

    repo = Repository.from_state(payload)

    assert repo.last_load_report == LoadReport()
    assert repo.get_item(item_id).name == "Drill"
    assert repo.get_location(loc_id).name == "Garage"


def test_a_stored_name_over_the_cap_still_loads() -> None:
    """The cap binds what an edit may add, not what a store may already hold.

    Deliberate, and the reason the load path checks non-emptiness only: an
    over-cap name predates the cap, so refusing it here would drop rows this
    integration itself wrote — and a corrupt-store refusal blocks setup.
    """

    item_id = str(uuid.uuid4())
    long_name = "L" * (NAME_MAX_LENGTH + 50)
    payload = {
        "schema_version": CURRENT_SCHEMA_VERSION,
        "locations": {},
        "items": {item_id: _item(item_id, name=long_name)},
    }

    repo = Repository.from_state(payload)

    assert repo.last_load_report == LoadReport()
    assert repo.get_item(item_id).name == long_name
