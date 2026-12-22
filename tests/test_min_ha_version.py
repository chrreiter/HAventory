"""The minimum Home Assistant version agrees everywhere.

``hacs.json`` is the source of truth; the copies are listed explicitly, since a version grep matches
unrelated pins. ``requirements-integration.txt`` is the one number that may sit lower: the tests
need a phacc build, which follows a Home Assistant release by weeks. The README is held to a
single version by shape.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]

# Three components, so a trailing sentence period cannot be swallowed into the
# match and a two-component claim ("2026.3") fails rather than passing loosely.
VERSION = r"\d+\.\d+\.\d+"

# (path, pattern, expected number of occurrences). Every capture group must
# equal the hacs.json floor.
DECLARATION_SITES: tuple[tuple[str, str, int], ...] = (
    ("README.md", rf"Minimum Home Assistant (?:version: )?\*\*({VERSION})\*\*", 2),
    (".github/ISSUE_TEMPLATE/bug_report.yml", rf"Minimum supported is ({VERSION})\.", 1),
    (
        ".github/ISSUE_TEMPLATE/bug_report.yml",
        rf"supported Home Assistant version \(>= ({VERSION})\)",
        1,
    ),
    ("pyproject.toml", rf"HA ({VERSION}) =>", 1),
    (".github/workflows/ci.yml", rf"declared HA ({VERSION}) runtime", 1),
)


# A Home Assistant version as the README writes one; whitespace is flattened because prose wraps.
BOLD_VERSION = re.compile(rf"\*\*({VERSION})\*\*")
HOME_ASSISTANT = re.compile(r"\b(?:Home Assistant|HA)\b")
CONTEXT_CHARS = 120


def home_assistant_versions_in(text: str) -> list[str]:
    """Every bold three-component version the text states about Home Assistant."""
    flattened = re.sub(r"\s+", " ", text)
    return [
        match.group(1)
        for match in BOLD_VERSION.finditer(flattened)
        if HOME_ASSISTANT.search(flattened[max(0, match.start() - CONTEXT_CHARS) : match.start()])
    ]


def declared_floor() -> str:
    """The minimum supported HA version as HACS reads it."""
    return json.loads((REPO_ROOT / "hacs.json").read_text(encoding="utf-8"))["homeassistant"]


def as_tuple(version: str) -> tuple[int, ...]:
    """A version in the shape that compares."""
    return tuple(int(part) for part in version.split("."))


def test_the_test_pin_does_not_pass_the_floor() -> None:
    """Tests on a newer release than the floor would pass on an API the floor does not have."""
    text = (REPO_ROOT / "requirements-integration.txt").read_text(encoding="utf-8")
    pins = re.findall(rf"^homeassistant==({VERSION})$", text, flags=re.MULTILINE)

    assert len(pins) == 1
    assert as_tuple(pins[0]) <= as_tuple(declared_floor())


def test_floor_is_a_release_that_has_the_marketplace() -> None:
    """The install steps go through the Marketplace, which Home Assistant ships since 2026.11."""
    assert as_tuple(declared_floor())[:2] >= (2026, 11)


@pytest.mark.parametrize(("relative_path", "pattern", "occurrences"), DECLARATION_SITES)
def test_declaration_sites_match_hacs_json(
    relative_path: str, pattern: str, occurrences: int
) -> None:
    """Every copy of the floor agrees with ``hacs.json``."""
    text = (REPO_ROOT / relative_path).read_text(encoding="utf-8")
    found = re.findall(pattern, text, flags=re.MULTILINE)

    assert len(found) == occurrences, (
        f"{relative_path}: expected {occurrences} match(es) for {pattern!r}, found {len(found)}"
    )
    assert set(found) == {declared_floor()}, (
        f"{relative_path} declares {sorted(set(found))}, hacs.json declares {declared_floor()!r}"
    )


def test_readme_names_one_home_assistant_version() -> None:
    """The README names no second Home Assistant version in any wording."""
    stated = home_assistant_versions_in((REPO_ROOT / "README.md").read_text(encoding="utf-8"))

    assert set(stated) == {declared_floor()}, (
        f"README.md states Home Assistant {sorted(set(stated))}; hacs.json declares "
        f"{declared_floor()!r}, and there is one floor — anchor a second number in "
        f"DECLARATION_SITES or drop it"
    )


def test_a_second_home_assistant_version_is_reported() -> None:
    """The guard sees the number that was added, not only the declared one."""
    sample = (
        "Minimum Home Assistant version: **2026.3.1** is the oldest release that\n"
        "runs the integration. For Home Assistant itself we recommend\n"
        "**2026.6.0** or newer.\n"
    )

    assert home_assistant_versions_in(sample) == ["2026.3.1", "2026.6.0"]


def test_a_version_that_is_not_home_assistants_is_left_alone() -> None:
    """The card and the integration carry their own versions, in the same shape."""
    assert home_assistant_versions_in("The store listing lands with **1.0.0**.") == []
