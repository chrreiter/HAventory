"""What Home Assistant logs about HAventory's use of its API.

It raises for its own integrations and only logs for a custom one, so without this a test passes
until the old API is gone. A deprecated constant is reported while HAventory is imported, so
``conftest.py`` imports this module first.
"""

from __future__ import annotations

import logging
import re

_ABOUT_HAVENTORY = re.compile(
    r"Detected that custom integration 'haventory'|The deprecated .* from haventory\b"
)


class UsageReports(logging.Handler):
    """Keeps each report until a test takes it."""

    def __init__(self) -> None:
        super().__init__(logging.WARNING)
        self._messages: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        message = record.getMessage()
        if _ABOUT_HAVENTORY.match(message):
            self._messages.append(message)

    def take(self) -> list[str]:
        """The reports since the last call."""
        taken, self._messages = self._messages, []
        return taken


USAGE_REPORTS = UsageReports()
logging.getLogger().addHandler(USAGE_REPORTS)
