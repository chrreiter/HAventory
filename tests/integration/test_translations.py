"""Integration: the shipped ``translations/`` as real Home Assistant resolves them.

A German profile gets German config flow, options, entity names, quick filters and services; an
unshipped language falls back to English. The second half compares files for keys and placeholders,
which hassfest does not check.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from custom_components.haventory.const import DOMAIN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import translation

INTEGRATION = Path(__file__).resolve().parents[2] / "custom_components" / "haventory"


async def _catalog(hass: HomeAssistant, language: str, category: str) -> dict[str, str]:
    return await translation.async_get_translations(hass, language, category, {DOMAIN})


async def test_german_config_and_options_screens_resolve(hass: HomeAssistant) -> None:
    """The two screens a household sees before anything else, in German."""

    config = await _catalog(hass, "de", "config")
    assert config[f"component.{DOMAIN}.config.step.user.data.card_title"] == "Kartentitel"

    options = await _catalog(hass, "de", "options")
    assert options[f"component.{DOMAIN}.options.step.init.title"] == "HAventory-Optionen"
    # A section's own text, which is nested two levels deeper than anything else
    # in the document.
    section = f"component.{DOMAIN}.options.step.init.sections.todo"
    assert options[f"{section}.name"] == "Einkaufsliste"


async def test_german_entities_selectors_and_services_resolve(hass: HomeAssistant) -> None:
    """Everything else Home Assistant renders from a translation file."""

    entity = await _catalog(hass, "de", "entity")
    assert entity[f"component.{DOMAIN}.entity.sensor.items_total.name"] == "Anzahl Gegenstände"

    selector = await _catalog(hass, "de", "selector")
    key = f"component.{DOMAIN}.selector.quick_filters.options.checked_out"
    assert selector[key] == "Ausgeliehen"

    services = await _catalog(hass, "de", "services")
    assert services[f"component.{DOMAIN}.services.item_check_out.name"] == "Gegenstand ausleihen"


async def test_a_language_nothing_ships_falls_back_to_english(hass: HomeAssistant) -> None:
    """An unshipped language falls back to English, which is what makes a partial set safe to
    ship.
    """

    swedish = await _catalog(hass, "sv", "config")
    assert swedish[f"component.{DOMAIN}.config.step.user.data.card_title"] == "Card title"


async def test_german_service_refusals_resolve(hass: HomeAssistant) -> None:
    """The sentence Home Assistant's frontend shows for a refused service call."""

    exceptions = await _catalog(hass, "de", "exceptions")
    key = f"component.{DOMAIN}.exceptions.location_has_items.message"
    assert exceptions[key] == (
        "An diesem Ort befinden sich noch Gegenstände. "
        "Verschiebe oder lösche sie zuerst."  # codespell:ignore
    )


def _translation_files() -> list[Path]:
    """Every file Home Assistant reads a translated string out of."""

    return [INTEGRATION / "strings.json", *sorted((INTEGRATION / "translations").glob("*.json"))]


def _flatten(node: object, prefix: str = "") -> dict[str, str]:
    """A nested translation document as `a.b.c` -> value."""

    if not isinstance(node, dict):
        return {prefix: str(node)}
    out: dict[str, str] = {}
    for key, value in node.items():
        out.update(_flatten(value, f"{prefix}.{key}" if prefix else key))
    return out


def test_translation_strings_carry_no_urls() -> None:
    """No URL inside a translation string (hassfest fails CI on one); use a `{placeholder}`."""

    for path in _translation_files():
        text = path.read_text(encoding="utf-8")
        assert "http://" not in text and "https://" not in text, f"{path.name} contains a URL"


def test_translations_mirror_the_strings_key_tree() -> None:
    """Every language has exactly the keys `strings.json` declares."""

    expected = set(_flatten(json.loads((INTEGRATION / "strings.json").read_text(encoding="utf-8"))))
    for path in sorted((INTEGRATION / "translations").glob("*.json")):
        keys = set(_flatten(json.loads(path.read_text(encoding="utf-8"))))
        assert keys == expected, f"{path.name} does not mirror strings.json"


def test_translations_repeat_their_placeholders() -> None:
    """Placeholders match across languages, or the braces render literally."""

    english = _flatten(json.loads((INTEGRATION / "strings.json").read_text(encoding="utf-8")))
    placeholder = re.compile(r"\{(\w+)\}")
    for path in sorted((INTEGRATION / "translations").glob("*.json")):
        for key, value in _flatten(json.loads(path.read_text(encoding="utf-8"))).items():
            assert set(placeholder.findall(value)) == set(placeholder.findall(english[key])), (
                f"{path.name}: {key} does not carry the same placeholders as strings.json"
            )


def test_translation_flow_sections_match_strings() -> None:
    """`translations/en.json` repeats every section of `strings.json`, since HA renders from the
    translation file.
    """

    strings = json.loads((INTEGRATION / "strings.json").read_text(encoding="utf-8"))
    en = json.loads((INTEGRATION / "translations" / "en.json").read_text(encoding="utf-8"))
    assert en == strings
