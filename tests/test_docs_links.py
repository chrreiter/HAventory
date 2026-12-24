"""Relative links, heading anchors and repository images in public docs resolve. External links
are not checked.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

#: `[text](target)` — the target is everything up to the closing paren.
LINK = re.compile(r"\[[^\]]*\]\(([^)]+)\)")

#: Floors that show the glob and pattern still match.
MIN_DOCUMENTS = 7
MIN_RELATIVE_LINKS = 15


def _documents() -> list[Path]:
    named = [REPO_ROOT / "README.md", REPO_ROOT / "CONTRIBUTING.md", REPO_ROOT / "CLAUDE.md"]
    return named + sorted((REPO_ROOT / "docs").glob("*.md"))


def _broken_links(document: Path, root: Path) -> list[str]:
    """Relative link targets in ``document`` that resolve to nothing under ``root``."""

    broken: list[str] = []
    for raw in LINK.findall(document.read_text(encoding="utf-8")):
        target = raw.split()[0].strip()  # drop an optional "title"
        if target.startswith(("http://", "https://", "mailto:", "#")):
            continue
        path = target.split("#", 1)[0]
        if not path:
            continue
        if not (document.parent / path).resolve().is_relative_to(root):
            broken.append(f"{document.name} → {target} (escapes the repository)")
        elif not (document.parent / path).exists():
            broken.append(f"{document.name} → {target}")
    return broken


def test_every_relative_link_resolves() -> None:
    """No document points at a path this repository does not hold."""

    documents = _documents()
    assert len(documents) >= MIN_DOCUMENTS, "the document set collapsed; the glob found nothing"

    relative = [
        target
        for d in documents
        for target in LINK.findall(d.read_text(encoding="utf-8"))
        if not target.startswith(("http://", "https://", "mailto:", "#"))
    ]
    assert len(relative) >= MIN_RELATIVE_LINKS, (
        f"only {len(relative)} relative links extracted — the extractor stopped matching"
    )

    broken = [entry for d in documents for entry in _broken_links(d, REPO_ROOT)]
    assert not broken, "dangling relative links:\n  " + "\n  ".join(broken)


#: A Markdown heading, and the fenced blocks whose `#` lines are comments instead.
HEADING = re.compile(r"^#{1,6} +(.+?) *$", re.MULTILINE)
FENCE = re.compile(r"^ *```.*?^ *```", re.MULTILINE | re.DOTALL)


def _anchors(document: Path) -> set[str]:
    """The anchors GitHub gives the document's headings."""

    anchors: set[str] = set()
    for heading in HEADING.findall(FENCE.sub("", document.read_text(encoding="utf-8"))):
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).lower()
        slug = re.sub(r"[^\w\- ]", "", text).replace(" ", "-")
        repeat = 0
        while (anchor := f"{slug}-{repeat}" if repeat else slug) in anchors:
            repeat += 1
        anchors.add(anchor)
    return anchors


def test_every_anchor_names_a_heading() -> None:
    """A link into a section breaks silently when the heading is reworded."""

    broken = []
    for document in _documents():
        for raw in LINK.findall(FENCE.sub("", document.read_text(encoding="utf-8"))):
            path, _, anchor = raw.split()[0].partition("#")
            if not anchor or "://" in path:
                continue
            target = document.parent / path if path else document
            if target.suffix == ".md" and anchor not in _anchors(target):
                broken.append(f"{document.name} → {raw}")
    assert not broken, "links to headings that do not exist:\n  " + "\n  ".join(broken)


# The Marketplace renders `README.md` off-repo, so screenshots use absolute
# `raw.githubusercontent.com` URLs, checked here.

#: `![alt](target)` — a link with a bang in front of it.
IMAGE = re.compile(r"!\[[^\]]*\]\(([^)\s]+)")

#: The prefix a raw URL for this repository carries, up to the git ref.
RAW_PREFIX = "https://raw.githubusercontent.com/chrreiter/HAventory/"

#: Badges come from other hosts and are checked by nobody here; the screenshots
#: are what this floor is about.
MIN_REPOSITORY_IMAGES = 4


def _tracked_paths() -> set[str]:
    """Every path git tracks; a screenshot on disk but not committed would 404."""
    # S603/S607: a fixed argument list, and `git` from PATH as everywhere else.
    listing = subprocess.run(  # noqa: S603
        ["git", "-C", str(REPO_ROOT), "ls-files", "-z"],  # noqa: S607
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8")
    return set(filter(None, listing.split("\0")))


def _repository_images(document: Path) -> list[str]:
    """Repository-relative paths the document's raw-URL images name."""

    found: list[str] = []
    for target in IMAGE.findall(document.read_text(encoding="utf-8")):
        if not target.startswith(RAW_PREFIX):
            continue
        # Everything after the git ref is the path inside the repository.
        _ref, _, path = target.removeprefix(RAW_PREFIX).partition("/")
        found.append(path)
    return found


def _missing_images(document: Path, tracked: set[str]) -> list[str]:
    return [
        f"{document.name} → {path}" for path in _repository_images(document) if path not in tracked
    ]


def test_every_repository_image_names_a_committed_file() -> None:
    """A screenshot that was renamed or never added is a broken image for everyone."""

    documents = _documents()
    referenced = [path for d in documents for path in _repository_images(d)]
    assert len(referenced) >= MIN_REPOSITORY_IMAGES, (
        f"only {len(referenced)} repository image(s) found — the README lost its screenshots, "
        "or they stopped being referenced by raw URL"
    )

    tracked = _tracked_paths()
    missing = [entry for d in documents for entry in _missing_images(d, tracked)]
    assert not missing, "images naming nothing this repository holds:\n  " + "\n  ".join(missing)
