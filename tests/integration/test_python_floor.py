"""Integration: the declared Python floor is not below the installed Home Assistant's own.

A lower floor lets uv pick an interpreter that cannot resolve Home Assistant, failing as an
unsatisfiable dependency. ``tests/test_toolchain_pins.py`` holds the copies to the declaration.
"""

from __future__ import annotations

import re
import tomllib
from importlib.metadata import metadata
from pathlib import Path

import pytest

PYPROJECT = Path(__file__).resolve().parents[2] / "pyproject.toml"


def lowest_admitted(requires_python: str) -> tuple[int, ...]:
    """The oldest interpreter a ``Requires-Python`` specifier set admits."""
    lower_bounds = re.findall(r">=\s*(\d+(?:\.\d+)*)", requires_python)
    assert len(lower_bounds) == 1, f"{requires_python!r} states no single lower bound"
    return tuple(int(part) for part in lower_bounds[0].split("."))


def declared_floor() -> tuple[int, ...]:
    """The floor ``requires-python`` declares."""
    requires_python = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))["project"][
        "requires-python"
    ]
    return lowest_admitted(requires_python)


def test_the_declared_floor_is_not_below_what_this_ha_release_demands() -> None:
    """`requires-python` admits no interpreter Home Assistant would refuse."""
    home_assistant = lowest_admitted(str(metadata("homeassistant")["Requires-Python"]))

    assert declared_floor() >= home_assistant, (
        f"pyproject.toml declares Python {declared_floor()}, Home Assistant "
        f"{metadata('homeassistant')['Version']} demands {home_assistant}"
    )


def test_a_lower_bound_is_read_out_of_a_compound_specifier() -> None:
    """Home Assistant may bound the top as well; only the bottom is the floor."""
    assert lowest_admitted(">=3.14.2,<3.16") == (3, 14, 2)
    assert lowest_admitted(">= 3.14") == (3, 14)


def test_a_specifier_without_a_lower_bound_is_refused() -> None:
    """An unbounded specifier compares as no floor at all, so it must not pass."""
    with pytest.raises(AssertionError):
        lowest_admitted("<3.16")
