"""Text folding for search and sort.

``normalize_text_for_sort`` folds both sides of a search and the name sort key.
``LocationPath.from_dict`` re-derives ``sort_key`` on load, so a fold change needs no migration.
"""

from __future__ import annotations

import unicodedata
from typing import Final

#: Latin letters Unicode gives no decomposition, folded to the letters a
#: keyboard without them types instead. ``casefold`` already turns "ß" into "ss".
_LATIN_FOLDS: Final = str.maketrans(
    {
        "ø": "o",
        "ł": "l",
        "đ": "d",
        "ð": "d",
        "ħ": "h",
        "\u0131": "i",  # dotless i
        "þ": "th",
        "æ": "ae",
        "œ": "oe",
    }
)


def normalize_text_for_sort(text: str) -> str:
    """Case- and accent-folded, whitespace-collapsed text. Only combining marks are dropped, so
    any script still matches.
    """

    if not text:
        return ""
    if not text.isascii():
        # Fold before the split (folding can emit a mark, e.g. "İ") and again on return
        # (compatibility forms can decompose into capitals).
        decomposed = unicodedata.normalize("NFKD", text.casefold().translate(_LATIN_FOLDS))
        stripped = "".join(char for char in decomposed if not unicodedata.combining(char))
        # Recomposed so Hangul is matched and sorted by syllable, not by jamo.
        text = unicodedata.normalize("NFC", stripped)
    return " ".join(text.split()).casefold()


def category_key(category: str | None) -> str:
    """A category's grouping key: trimmed and casefolded, accents kept (unlike sort)."""
    return (category or "").strip().casefold()
