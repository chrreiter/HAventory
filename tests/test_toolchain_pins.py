"""The Python floor, the Node floor and the ruff pin agree everywhere.

Each is declared once (``requires-python``, ``engines.node``, the ``ruff==`` dev pin). Registered
copies are checked by count and value, then every committed file is swept for unregistered copies.
Patch-level and series spellings are both registered per file. ``.github/rulesets/main.json``'s
``backend (3.14)`` check name and ``hacs.json``'s HA floor are shaped so no pattern sees them.
"""

from __future__ import annotations

import json
import re
import subprocess
import tomllib
from collections import Counter
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[1]

PYPROJECT = REPO_ROOT / "pyproject.toml"
CARD_PACKAGE_JSON = REPO_ROOT / "cards" / "haventory-card" / "package.json"
PRE_COMMIT_CONFIG = REPO_ROOT / ".pre-commit-config.yaml"
CI_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"


def read_toml(path: Path) -> dict[str, Any]:
    return tomllib.loads(path.read_text(encoding="utf-8"))


def collapse(text: str) -> str:
    """Text with wrapping, comment leaders and Markdown emphasis flattened, so one pattern
    matches every spelling.
    """
    return re.sub(r"\s+", " ", re.sub(r"(?m)^[ \t]*#+[ \t]?", "", text.replace("**", "")))


# --- The Python floor ---

_PY = r"3\.\d+(?:\.\d+)?"

# Interpreter version spellings, anchored on "python" or "3.14-only" so package versions like
# ``aiohttp==3.14.2`` do not match.
PYTHON_VERSION_FORMS = re.compile(
    "|".join(
        (
            rf"--python[ =]({_PY})",  # uv: `uv venv --python 3.14`
            rf"python install ({_PY})",  # uv: `uv python install 3.14`
            rf"PYTHON:-({_PY})",  # shell default: `${HAVENTORY_INTEGRATION_PYTHON:-3.14}`
            rf"python[-_]version[\"']? *[:=] *\[? *[\"']?({_PY})",  # setup-python, mypy
            rf"requires-python *= *\">=({_PY})\"",  # the declaration
            rf"[Cc]?[Pp]ython[ :]?({_PY})",  # prose, `python3.14`
            rf"({_PY})-only",  # "the source is 3.14-only"
        )
    )
)

# ruff spells the same number without the dot.
RUFF_TARGET_VERSION = re.compile(r"target-version *= *\"py3(\d\d)\"")

# (path relative to the repository root, copies naming the series, copies
# naming the patch-level floor).
PYTHON_FLOOR_SITES: tuple[tuple[str, int, int], ...] = (
    ("pyproject.toml", 5, 2),
    (".github/workflows/ci.yml", 2, 0),
    (".github/workflows/codeql.yml", 1, 0),
    (".github/workflows/ha-latest.yml", 3, 0),
    (".github/workflows/card-smoke.yml", 3, 0),
    ("requirements-integration.txt", 2, 0),
    ("scripts/common.sh", 2, 0),
    (".claude/hooks/session-start.sh", 6, 0),
    (".claude/skills/run-haventory/SKILL.md", 1, 0),
    (".claude/skills/test-haventory/SKILL.md", 3, 0),
)

# `dev/` documents quote configuration as snapshots, not maintained copies.
SWEPT_SKIP_DIR_PREFIXES = ("dev/",)

# Committed files that carry versions nobody here writes.
SWEPT_SKIP_PATHS = frozenset(
    {
        "cards/haventory-card/package-lock.json",
        "uv.lock",
        # This file names the spellings it looks for; it is the register, not a copy.
        "tests/test_toolchain_pins.py",
    }
)

SWEPT_SUFFIXES = frozenset(
    {
        ".cfg",
        ".ini",
        ".js",
        ".json",
        ".md",
        ".mjs",
        ".py",
        ".pyi",
        ".sh",
        ".toml",
        ".ts",
        ".txt",
        ".yaml",
        ".yml",
    }
)

SWEPT_NAMES = frozenset({"Dockerfile"})


def declared_python_floor() -> str:
    """The interpreter version ``requires-python`` demands, patch level and all."""
    return read_toml(PYPROJECT)["project"]["requires-python"].removeprefix(">=")


def declared_python_series() -> str:
    """The floor's ``major.minor`` — the spelling a runtime target is written in."""
    major, minor, *_ = declared_python_floor().split(".")
    return f"{major}.{minor}"


def python_versions_in(text: str) -> list[str]:
    """Every interpreter version a file states, in both spellings."""
    collapsed = collapse(text)
    dotted = [
        next(group for group in match.groups() if group is not None)
        for match in PYTHON_VERSION_FORMS.finditer(collapsed)
    ]
    compact = [f"3.{match.group(1)}" for match in RUFF_TARGET_VERSION.finditer(collapsed)]
    return dotted + compact


def swept_files() -> list[Path]:
    """Every committed text file (from the git index, so local-only files do not fail the gate)."""
    # S603/S607: the argument list is fixed, and `git` comes from PATH the same
    # way it did for the clone this test is reading.
    tracked = subprocess.run(  # noqa: S603
        ["git", "-C", str(REPO_ROOT), "ls-files", "-z"],  # noqa: S607
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8")
    found: list[Path] = []
    for relative in sorted(filter(None, tracked.split("\0"))):
        if relative.startswith(SWEPT_SKIP_DIR_PREFIXES) or relative in SWEPT_SKIP_PATHS:
            continue
        path = REPO_ROOT / relative
        # A deletion not yet staged leaves the index entry behind with no file
        # under it; there is nothing to read.
        if not path.is_file():
            continue
        if path.suffix in SWEPT_SUFFIXES or path.name in SWEPT_NAMES:
            found.append(path)
    return found


def test_the_floor_cannot_drop_below_the_syntax_the_source_uses() -> None:
    """3.14 is a hard floor: PEP 758 syntax does not parse on older interpreters."""
    major, minor = (int(part) for part in declared_python_series().split("."))
    assert (major, minor) >= (3, 14)


def test_the_floor_is_declared_at_patch_level() -> None:
    """The floor is declared at patch level, matching Home Assistant's own (``>=3.14.2``)."""
    assert re.fullmatch(r"\d+\.\d+\.\d+", declared_python_floor()), (
        f"requires-python declares {declared_python_floor()!r}, which names no patch release"
    )


@pytest.mark.parametrize(("relative_path", "series_copies", "floor_copies"), PYTHON_FLOOR_SITES)
def test_python_floor_sites_match_pyproject(
    relative_path: str, series_copies: int, floor_copies: int
) -> None:
    """Every registered copy names the floor, in the spelling registered for it."""
    found = Counter(python_versions_in((REPO_ROOT / relative_path).read_text(encoding="utf-8")))
    expected = Counter(
        {
            version: count
            for version, count in (
                (declared_python_series(), series_copies),
                (declared_python_floor(), floor_copies),
            )
            if count
        }
    )

    assert found == expected, (
        f"{relative_path} states {dict(found)}; registered here are {series_copies} copy/copies "
        f"of the {declared_python_series()} series and {floor_copies} of the "
        f"{declared_python_floor()} floor — register the new copy here or drop it"
    )


def test_no_unregistered_file_states_an_interpreter_version() -> None:
    """A copy in a file this test does not know about fails the same way."""
    registered = {path for path, *_ in PYTHON_FLOOR_SITES}
    carrying = {
        path.relative_to(REPO_ROOT).as_posix()
        for path in swept_files()
        if python_versions_in(path.read_text(encoding="utf-8", errors="replace"))
    }

    assert carrying == registered, (
        f"unregistered: {sorted(carrying - registered)}; "
        f"registered but no longer carrying one: {sorted(registered - carrying)}"
    )


# --- The Node floor ---

# Prose states the floor as a major, or as the major and minor `engines` names.
NODE_PROSE = re.compile(r"Node ?(\d+)(?:\.(\d+))?")

NODE_PROSE_SITES: tuple[str, ...] = (
    "CONTRIBUTING.md",
    "docs/developing.md",
    "scripts/setup.sh",
    ".claude/skills/run-haventory/SKILL.md",
    ".claude/skills/test-haventory/SKILL.md",
)


def declared_node_range() -> str:
    """The Node range the card's ``engines`` field demands."""
    return json.loads(CARD_PACKAGE_JSON.read_text(encoding="utf-8"))["engines"]["node"]


def node_majors() -> set[str]:
    """The majors ``engines`` names — one per comparator in the range."""
    named = re.findall(r"\d+(?:\.\d+)*", declared_node_range())
    return {version.split(".")[0] for version in named}


def node_floor() -> tuple[str, str]:
    """The oldest supported major and minor, as ``engines`` states them."""
    with_minor = re.findall(r"\d+\.\d+", declared_node_range())
    major, minor = min(with_minor, key=lambda v: tuple(map(int, v.split(".")))).split(".")
    return major, minor


def workflows() -> dict[str, dict[str, Any]]:
    return {
        path.name: yaml.safe_load(path.read_text(encoding="utf-8"))
        for path in sorted(WORKFLOWS_DIR.glob("*.yml"))
    }


def values_for_key(node: Any, key: str) -> list[Any]:
    """Every value stored under ``key`` anywhere in a parsed workflow."""
    if isinstance(node, dict):
        return [
            *(node[key] if key in node and isinstance(node[key], list) else []),
            *([node[key]] if key in node and not isinstance(node[key], list) else []),
            *(value for child in node.values() for value in values_for_key(child, key)),
        ]
    if isinstance(node, list):
        return [value for child in node for value in values_for_key(child, key)]
    return []


def test_ci_frontend_matrix_is_exactly_the_majors_engines_names() -> None:
    """The CI matrix tests exactly the majors `engines` allows."""
    matrix = yaml.safe_load(CI_WORKFLOW.read_text(encoding="utf-8"))["jobs"]["frontend"]
    tested = {str(version) for version in matrix["strategy"]["matrix"]["node-version"]}

    assert tested == node_majors()


def test_every_workflow_node_pin_is_a_supported_major() -> None:
    """A job pinned to an unsupported major builds the card on it anyway."""
    for name, workflow in workflows().items():
        # A matrix reference is checked where the matrix is declared, not here.
        pins = (str(value) for value in values_for_key(workflow, "node-version"))
        pinned = {value for value in pins if "${{" not in value}
        assert pinned <= node_majors(), f"{name} pins Node {sorted(pinned - node_majors())}"


def test_prose_node_versions_agree_with_engines() -> None:
    """Documented majors are supported, and a stated minor is the floor's."""
    major, minor = node_floor()
    for relative_path in NODE_PROSE_SITES:
        text = collapse((REPO_ROOT / relative_path).read_text(encoding="utf-8"))
        for stated_major, stated_minor in NODE_PROSE.findall(text):
            assert stated_major in node_majors(), f"{relative_path} names Node {stated_major}"
            if stated_minor:
                assert (stated_major, stated_minor) == (major, minor), (
                    f"{relative_path} states Node {stated_major}.{stated_minor}, "
                    f"engines declares {declared_node_range()!r}"
                )


# --- Tool pins written twice ---
# ruff is pinned exactly because formatter output changes between releases; the pre-commit rev is a
# second copy, bumped together by dependabot.


def dev_dependency_pin(name: str) -> str:
    """The version the ``dev`` dependency group pins a tool to."""
    group = read_toml(PYPROJECT)["dependency-groups"]["dev"]
    return next(entry for entry in group if entry.startswith(f"{name}==")).removeprefix(f"{name}==")


def pre_commit_rev(repo_url: str) -> str:
    """The revision ``.pre-commit-config.yaml`` checks a hook repository out at."""
    config = yaml.safe_load(PRE_COMMIT_CONFIG.read_text(encoding="utf-8"))
    rev = next(repo["rev"] for repo in config["repos"] if repo["repo"] == repo_url)
    return str(rev).removeprefix("v")


def test_pre_commit_runs_the_pinned_ruff() -> None:
    """A pre-commit hook on another ruff reformats what CI then rejects."""
    hook = pre_commit_rev("https://github.com/astral-sh/ruff-pre-commit")
    assert hook == dev_dependency_pin("ruff")


def test_the_documented_commands_name_no_ruff_version() -> None:
    """No ``ruff==`` in the skill's prose; dependabot cannot see it."""
    text = (REPO_ROOT / ".claude/skills/test-haventory/SKILL.md").read_text(encoding="utf-8")

    assert re.findall(r"ruff==\S+", text) == []
