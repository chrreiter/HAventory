"""``q`` is a substring test: every query word appears somewhere in the item's folded text."""

from custom_components.haventory.repository import Repository

# ruff: noqa: PLR2004


def test_fast_text_search_exact_words() -> None:
    """Fast text search finds exact word matches."""
    repo = Repository()

    i1 = repo.create_item({"name": "Phillips Screw 50mm", "tags": ["hardware"]})
    i2 = repo.create_item({"name": "Flathead Screw 30mm", "tags": ["hardware"]})
    repo.create_item({"name": "Hammer", "description": "Heavy duty"})

    results = repo.list_items(flt={"q": "Phillips"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id

    results = repo.list_items(flt={"q": "screw"})["items"]
    assert len(results) == 2
    assert {x.id for x in results} == {i1.id, i2.id}

    results = repo.list_items(flt={"q": "50mm"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id


def test_text_search_prefix_autocomplete() -> None:
    """Text search supports name prefix matching for autocomplete."""
    repo = Repository()
    i1 = repo.create_item({"name": "Screwdriver"})
    i2 = repo.create_item({"name": "Screw"})
    repo.create_item({"name": "Scraper"})

    results = repo.list_items(flt={"q": "Scr"})["items"]
    assert len(results) == 3

    results = repo.list_items(flt={"q": "Screw"})["items"]
    assert len(results) == 2
    assert {x.id for x in results} == {i1.id, i2.id}

    results = repo.list_items(flt={"q": "Screwd"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id


def test_text_search_matches_inside_a_word() -> None:
    """A fragment that starts no word still matches the word holding it."""
    repo = Repository()
    i1 = repo.create_item({"name": "Battery AA"})

    results = repo.list_items(flt={"q": "atter"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id


def test_text_search_accent_insensitive_end_to_end() -> None:
    """An unaccented query finds accented content through ``list_items``."""
    repo = Repository()
    i1 = repo.create_item({"name": "Probe Café"})
    repo.create_item({"name": "Plain Mug"})

    for query in ("cafe", "CAFE", "Cafe"):
        results = repo.list_items(flt={"q": query})["items"]
        assert len(results) == 1, f"q={query!r} should match 'Probe Café'"
        assert results[0].id == i1.id

    # Accented query still works
    results = repo.list_items(flt={"q": "café"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id

    # Prefix search stays accent-insensitive too
    results = repo.list_items(flt={"q": "caf"})["items"]  # codespell:ignore caf
    assert len(results) == 1
    assert results[0].id == i1.id


def test_text_search_multi_word_and_logic() -> None:
    """Multi-word text search uses AND logic."""
    repo = Repository()
    i1 = repo.create_item({"name": "Red Box", "description": "Large"})
    repo.create_item({"name": "Blue Box", "description": "Small"})
    repo.create_item({"name": "Red Bag", "description": "Large"})

    results = repo.list_items(flt={"q": "Red Box"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id

    results = repo.list_items(flt={"q": "Large"})["items"]
    assert len(results) == 2

    results = repo.list_items(flt={"q": "Red Large"})["items"]
    # i1: name="Red Box", desc="Large". Matches Red AND Large.
    # i3: name="Red Bag", desc="Large". Matches Red AND Large.
    assert len(results) == 2

    results = repo.list_items(flt={"q": "Blue Large"})["items"]
    assert len(results) == 0


def test_text_search_short_fragment_matches_mid_word() -> None:
    """A one- or two-character fragment matches mid-word."""
    repo = Repository()
    i1 = repo.create_item({"name": "Kiwi"})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "wi"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id

    results = repo.list_items(flt={"q": "w"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id


def test_short_fragment_matches_beyond_the_word_starts_it_hits() -> None:
    """ "wi" matches both "Wine" and "Kiwi"."""
    repo = Repository()
    kiwi = repo.create_item({"name": "Kiwi"})
    wine = repo.create_item({"name": "Wine"})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "wi"})["items"]
    assert {x.id for x in results} == {kiwi.id, wine.id}


def test_a_q_filter_still_narrows_by_its_siblings() -> None:
    """``q`` alongside an indexed filter answers over that filter's candidates."""
    repo = Repository()
    kiwi = repo.create_item({"name": "Kiwi", "category": "Fruit"})
    repo.create_item({"name": "Kiwi Box", "category": "Storage"})

    results = repo.list_items(flt={"q": "wi", "category": "Fruit"})["items"]
    assert [x.id for x in results] == [kiwi.id]


def test_punctuation_only_query_is_matched_literally() -> None:
    """Punctuation is text like any other, not a query with nothing in it."""
    repo = Repository()
    i1 = repo.create_item({"name": "Wow!!!"})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "!!!"})["items"]
    assert len(results) == 1
    assert results[0].id == i1.id


def test_mid_word_match_survives_a_word_start_hit_elsewhere() -> None:
    """Another item's name never decides whether this one matches."""
    repo = Repository()
    light = repo.create_item({"name": "Light"})
    flashlight = repo.create_item({"name": "Flashlight"})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "light"})["items"]
    assert {x.id for x in results} == {light.id, flashlight.id}


def test_accented_query_matches_unaccented_content() -> None:
    """Accents are stripped on both sides, so either spelling finds the other."""
    repo = Repository()
    plain = repo.create_item({"name": "Cafe Sign"})
    repo.create_item({"name": "Plain Mug"})

    for query in ("café", "CAFÉ", "Café"):
        results = repo.list_items(flt={"q": query})["items"]
        assert [x.id for x in results] == [plain.id], f"q={query!r} should match 'Cafe Sign'"


def test_multi_word_query_ands_across_fields_and_the_path() -> None:
    """Each query word may land in a different field, and all of them must land."""
    repo = Repository()
    shelf = repo.create_location(name="Basement Shelf")
    match = repo.create_item(
        {
            "name": "Torch",
            "description": "Spare emergency lamp",
            "category": "Tools",
            "tags": ["camping"],
            "location_id": str(shelf.id),
        }
    )
    repo.create_item({"name": "Torch", "description": "Spare emergency lamp"})

    # name + description + tag + category + display path, one word from each.
    results = repo.list_items(flt={"q": "torch emergency camping tools basement"})["items"]
    assert [x.id for x in results] == [match.id]

    # A word no field carries drops the item, however many of the others match.
    results = repo.list_items(flt={"q": "torch attic"})["items"]
    assert results == []


def test_a_query_in_a_script_without_ascii_forms_narrows() -> None:
    """Japanese has no ASCII rendering and no spaces; the query still has a word."""
    repo = Repository()
    battery = repo.create_item({"name": "電池ケース"})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "電池"})["items"]
    assert [x.id for x in results] == [battery.id]

    assert repo.list_items(flt={"q": "工具"})["items"] == []


def test_a_cyrillic_query_narrows_and_ignores_case() -> None:
    repo = Repository()
    cable = repo.create_item({"name": "Кабель HDMI", "tags": ["Электрика"]})
    repo.create_item({"name": "Молоток"})
    repo.create_item({"name": "Hammer"})

    for query in ("кабель", "КАБЕЛЬ", "абел", "электрика hdmi"):
        results = repo.list_items(flt={"q": query})["items"]
        assert [x.id for x in results] == [cable.id], query

    assert repo.list_items(flt={"q": "кабель молоток"})["items"] == []


def test_a_non_latin_location_name_is_searchable() -> None:
    repo = Repository()
    garage = repo.create_location(name="Гараж")
    drill = repo.create_item({"name": "Drill", "location_id": str(garage.id)})
    repo.create_item({"name": "Hammer"})

    results = repo.list_items(flt={"q": "гараж"})["items"]
    assert [x.id for x in results] == [drill.id]


def test_latin_letters_without_a_decomposition_match_their_plain_spelling() -> None:
    """These letters carry no combining mark to strip, so they are folded by name."""
    repo = Repository()
    soren = repo.create_item({"name": "Søren's lamp"})
    lodz = repo.create_item({"name": "Łódź map"})
    street = repo.create_item({"name": "Straße sign"})

    for query, expected in (
        ("soren", soren),
        ("SØREN", soren),
        ("lodz", lodz),
        ("łódź", lodz),
        ("strasse", street),
        ("straße", street),
    ):
        results = repo.list_items(flt={"q": query})["items"]
        assert [x.id for x in results] == [expected.id], query


def test_a_custom_field_value_is_searchable() -> None:
    repo = Repository()
    drill = repo.create_item(
        {"name": "Drill", "custom_fields": {"Serial": "SN-4711", "Year": 2019, "Cordless": True}}
    )
    repo.create_item({"name": "Hammer"})

    for query in ("sn-4711", "drill 2019"):
        results = repo.list_items(flt={"q": query})["items"]
        assert [x.id for x in results] == [drill.id], query
    # A yes or no is no text a person typed.
    assert repo.list_items(flt={"q": "true"})["items"] == []


def test_a_tag_is_found_as_the_card_shows_it() -> None:
    repo = Repository()
    rope = repo.create_item({"name": "Rope", "tags": ["camping"]})
    repo.create_item({"name": "Hammer"})

    assert [x.id for x in repo.list_items(flt={"q": "#Camping"})["items"]] == [rope.id]
    assert repo.list_items(flt={"q": "#"})["items"] == []


def test_a_query_of_nothing_but_marks_and_spaces_narrows_nothing() -> None:
    """With no word left to test, the filter excludes nobody."""
    repo = Repository()
    repo.create_item({"name": "Кабель"})
    repo.create_item({"name": "Hammer"})

    assert len(repo.list_items(flt={"q": " \u0301 "})["items"]) == 2
