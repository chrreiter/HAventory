"""Checks across the Python/TypeScript boundary that neither side can make alone."""

from __future__ import annotations

import json
import re
from pathlib import Path

from custom_components.haventory import frontend_registration
from custom_components.haventory.const import (
    MEDIA_NAME_TOKEN_PARAM,
    MEDIA_SIZE_PARAM,
    MEDIA_SIZE_THUMB,
    MEDIA_URL_TEMPLATE,
    PANEL_ICON,
    QUICK_FILTER_KEYS,
    STATUS_COLORS,
    STATUS_ICONS,
)
from custom_components.haventory.models import seed_status_definitions

REPO_ROOT = Path(__file__).resolve().parents[1]


def _vite_config() -> str:
    return (REPO_ROOT / "cards" / "haventory-card" / "vite.config.ts").read_text(encoding="utf-8")


def test_the_card_build_names_its_entry_after_the_loaded_file() -> None:
    """The entry keeps the fixed name every loader and ``_CARD_FILENAME`` use."""
    config = _vite_config()

    match = re.search(r"entryFileNames: '([^']+)'", config)
    assert match is not None
    assert match.group(1) == frontend_registration._CARD_FILENAME == "haventory-card.js"


def test_the_card_build_puts_hashed_chunks_under_chunks() -> None:
    """Chunks live in ``www/chunks/`` with a content hash, where the sweeps look and so changed
    chunks get new URLs.
    """
    config = _vite_config()

    match = re.search(r"chunkFileNames: '([^']+)'", config)
    assert match is not None
    assert match.group(1).startswith("chunks/")
    assert "[hash]" in match.group(1)


def test_the_card_build_writes_its_manifest_where_the_sweep_reads_it() -> None:
    """The build manifest goes to ``chunks/manifest.json``, the path the sweep and release check
    read.
    """
    config = _vite_config()

    assert re.search(r"manifest: 'chunks/manifest\.json',", config) is not None


def test_the_card_build_keeps_the_eager_graph_out_of_the_entry() -> None:
    """``manualChunks`` keeps chunks from importing the entry, which would define every element
    twice.
    """
    config = _vite_config()

    assert re.search(r"^\s*manualChunks:", config, re.MULTILINE) is not None


def test_the_sidebar_icon_is_the_one_the_card_bundle_publishes() -> None:
    """``PANEL_ICON`` names an icon set only the card registers; a mismatch silently drops the
    sidebar icon.
    """
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "brand-icon.ts").read_text(
        encoding="utf-8"
    )

    def declared(name: str) -> str:
        match = re.search(rf"^export const {name} = '([^']+)';$", source, re.MULTILINE)
        assert match is not None, f"{name} is no longer declared in brand-icon.ts"
        return match.group(1)

    assert PANEL_ICON == f"{declared('HAVENTORY_ICONSET')}:{declared('HAVENTORY_ICON_NAME')}"


def test_the_card_builds_media_urls_on_the_route_the_backend_serves() -> None:
    """The attachment route matches on both sides."""
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "media.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(r"^export const MEDIA_URL_TEMPLATE = '([^']+)';$", source, re.MULTILINE)
    assert match is not None, "MEDIA_URL_TEMPLATE is no longer declared in media.ts"

    assert match.group(1) == MEDIA_URL_TEMPLATE


def test_the_card_versions_media_urls_under_the_parameter_the_backend_reads() -> None:
    """The name-token parameter matches on both sides; drift would silently make attachments
    uncacheable.
    """
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "media.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(r"^export const MEDIA_NAME_TOKEN_PARAM = '([^']+)';$", source, re.MULTILINE)
    assert match is not None, "MEDIA_NAME_TOKEN_PARAM is no longer declared in media.ts"

    assert match.group(1) == MEDIA_NAME_TOKEN_PARAM


def test_the_card_asks_for_a_row_tile_by_the_name_the_backend_accepts() -> None:
    """The size parameter and value match on both sides."""
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "media.ts").read_text(
        encoding="utf-8"
    )
    for name, expected in (
        ("MEDIA_SIZE_PARAM", MEDIA_SIZE_PARAM),
        ("MEDIA_VARIANT_THUMB", MEDIA_SIZE_THUMB),
    ):
        match = re.search(
            rf"^export const {name}(?:: MediaVariant)? = '([^']+)';$", source, re.MULTILINE
        )
        assert match is not None, f"{name} is no longer declared in media.ts"
        assert match.group(1) == expected


def test_every_status_icon_has_a_glyph_in_the_bundle() -> None:
    """``STATUS_ICONS`` names only glyphs the card defines."""
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "icons.ts").read_text(
        encoding="utf-8"
    )
    defined = set(re.findall(r"^  ([A-Za-z][A-Za-z0-9]*):", source, re.MULTILINE))

    assert set(STATUS_ICONS) <= defined, f"no glyph for: {sorted(set(STATUS_ICONS) - defined)}"


def test_the_card_offers_exactly_the_vocabularies_the_backend_accepts() -> None:
    """The picker's offered colours and glyphs match the backend's vocabularies (`#rrggbb`
    literals aside).
    """
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "status.ts").read_text(
        encoding="utf-8"
    )

    def declared(name: str) -> list[str]:
        match = re.search(rf"export const {name}: readonly \w+\[\] = \[(.*?)\];", source, re.S)
        assert match is not None, f"{name} is no longer declared in status.ts"
        return re.findall(r"'([^']+)'", match.group(1))

    assert declared("STATUS_COLORS") == list(STATUS_COLORS)
    assert declared("STATUS_ICONS") == list(STATUS_ICONS)


def test_the_cards_built_in_statuses_are_the_ones_the_backend_seeds() -> None:
    """``BUILT_IN_STATUSES`` mirrors ``seed_status_definitions()``, labels included.

    The card shows it until ``haventory/config`` answers, and (#536) translates a built-in only
    while its stored label equals this English copy.
    """
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "status.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(
        r"export const BUILT_IN_STATUSES: readonly StatusDefinition\[\] = \[(.*?)\n\];",
        source,
        re.S,
    )
    assert match is not None, "BUILT_IN_STATUSES is no longer declared in status.ts"

    def field(entry: str, name: str) -> str:
        found = re.search(rf"\b{name}:\s*'([^']*)'", entry)
        assert found is not None, f"{name} is missing from a BUILT_IN_STATUSES entry"
        return found.group(1)

    def order(entry: str) -> int:
        found = re.search(r"\border:\s*(\d+)", entry)
        assert found is not None, "order is missing from a BUILT_IN_STATUSES entry"
        return int(found.group(1))

    declared = [
        (
            field(entry, "slug"),
            field(entry, "label"),
            order(entry),
            field(entry, "color"),
            field(entry, "icon"),
        )
        for entry in re.findall(r"\{([^{}]*)\}", match.group(1))
    ]
    seeded = [
        (d.slug, d.label, d.order, d.color, d.icon) for d in seed_status_definitions().values()
    ]

    assert declared == seeded


def test_the_options_flow_offers_exactly_the_pills_the_card_draws() -> None:
    """The pill vocabulary matches on both sides; a name only one knows is dropped silently."""
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "quick-filters.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(r"export const QUICK_FILTER_KEYS = \[(.*?)\] as const;", source, re.S)
    assert match is not None, "QUICK_FILTER_KEYS is no longer declared in quick-filters.ts"
    declared = re.findall(r"'([^']+)'", match.group(1))

    assert declared == list(QUICK_FILTER_KEYS)


def test_every_pill_the_options_flow_offers_carries_a_label() -> None:
    """Every selector option has a translation, or it renders its raw wire name."""
    strings = json.loads(
        (REPO_ROOT / "custom_components" / "haventory" / "strings.json").read_text(encoding="utf-8")
    )
    labels = strings["selector"]["quick_filters"]["options"]

    assert sorted(labels) == sorted(QUICK_FILTER_KEYS)
    assert all(isinstance(text, str) and text for text in labels.values())


def test_every_status_colour_has_a_rule_in_the_chip_stylesheet() -> None:
    """``STATUS_COLORS`` names only tones the card can paint."""
    source = (REPO_ROOT / "cards" / "haventory-card" / "src" / "ui" / "chip.ts").read_text(
        encoding="utf-8"
    )
    styled = set(re.findall(r"\.hv-status-chip\.tone-([a-z-]+)", source))

    expected = {token.replace("_", "-") for token in STATUS_COLORS}
    assert expected <= styled, f"no rule for: {sorted(expected - styled)}"
