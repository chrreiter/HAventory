"""`context_logger`: append the `extra=` context to the message as `key=value` pairs.

Home Assistant's formatter drops everything but the message and its args. `%` in values is escaped
only when there are args to format. No call passes `domain`; the logger name carries it.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

# Long enough for a path, a URL or a store key; short enough that one field
# cannot push the message itself off the readable part of a line.
_MAX_VALUE_CHARS = 160

# What a value has to contain before it needs quoting: anything that would break
# a reader splitting the tail on spaces and then on the first `=`.
_NEEDS_QUOTING = (" ", "\t", "\n", "=", '"')


def _render_value(value: Any) -> str:
    text = str(value)
    if len(text) > _MAX_VALUE_CHARS:
        text = text[: _MAX_VALUE_CHARS - 1] + "…"
    if any(char in text for char in _NEEDS_QUOTING) or text == "":
        return '"' + text.replace('"', "'").replace("\n", " ") + '"'
    return text


def render_context(context: Mapping[str, Any]) -> str:
    """The `key=value` tail for one record's context, `op` first."""

    fields = list(context.items())
    fields.sort(key=lambda pair: pair[0] != "op")
    return " ".join(f"{key}={_render_value(value)}" for key, value in fields)


class ContextLogger(logging.LoggerAdapter[logging.Logger]):
    """A logger whose `extra=` context is also written into the message."""

    def log(self, level: int, msg: Any, *args: Any, **kwargs: Any) -> None:
        """Append the context and pass `extra=` on.

        Overrides `log` rather than `process`, which never sees the args. The extra stack level
        keeps the caller's file and line.
        """

        if not self.isEnabledFor(level):
            return
        context = kwargs.get("extra")
        if isinstance(context, Mapping):
            tail = render_context(context)
            if tail:
                msg = f"{msg} {tail.replace('%', '%%') if args else tail}"
        kwargs["stacklevel"] = kwargs.get("stacklevel", 1) + 1
        self.logger.log(level, msg, *args, **kwargs)


def context_logger(name: str) -> ContextLogger:
    """The logger a module should use. Same underlying logger, same name."""

    return ContextLogger(logging.getLogger(name), {})
