"""Exception taxonomy for the HAventory integration.

Caller-fixable errors extend ``ServiceValidationError`` so Home Assistant logs no traceback for
them. ``str(exception)`` is the English log and WebSocket message; refusals a person can meet also
carry a translation key, kept in step with the card by ``tests/test_exception_translations.py``. The
taxonomy also decides log severity for both boundaries.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

from homeassistant.exceptions import HomeAssistantError, ServiceValidationError

from .const import DOMAIN


class HaventoryError(HomeAssistantError):
    """Base HAventory error. ``key`` names an entry under ``exceptions`` in ``strings.json``;
    placeholders are stringified here.
    """

    def __init__(
        self,
        message: str,
        *,
        key: str | None = None,
        placeholders: Mapping[str, object] | None = None,
    ) -> None:
        super().__init__(
            message,
            translation_domain=DOMAIN if key else None,
            translation_key=key,
            translation_placeholders=(
                {name: str(value) for name, value in placeholders.items()}
                if key and placeholders
                else None
            ),
        )


class ValidationError(HaventoryError, ServiceValidationError):
    """Raised when input payloads fail validation or violate invariants."""


class ImportRejectedError(ValidationError):
    """An import document that cannot be applied; ``errors`` lists every reason found."""

    def __init__(
        self, message: str, *, errors: list[dict[str, Any]], key: str | None = None
    ) -> None:
        super().__init__(message, key=key)
        self.errors = errors


class NotFoundError(HaventoryError, ServiceValidationError):
    """Raised when a requested resource does not exist."""


class ConflictError(HaventoryError, ServiceValidationError):
    """Raised when an operation conflicts with current state (e.g., version)."""


class StorageError(HaventoryError):
    """Raised when storage operations fail or data is corrupted."""


class NotLoadedError(StorageError, ServiceValidationError):
    """No config entry owns the data. Maps to ``storage_error`` but is logged without a
    traceback.
    """


#: The errors a surface answers with their own code. A repository call raises one
#: before it changes anything; anything else is a bug.
DOMAIN_ERRORS = (ValidationError, NotFoundError, ConflictError, StorageError)


def translation_fields(exc: BaseException) -> dict[str, object]:
    """The translation fields under Home Assistant's error-envelope names; empty when no key is
    set.
    """

    key = getattr(exc, "translation_key", None)
    if not key:
        return {}
    fields: dict[str, object] = {
        "translation_domain": getattr(exc, "translation_domain", None),
        "translation_key": key,
    }
    placeholders = getattr(exc, "translation_placeholders", None)
    if placeholders:
        fields["translation_placeholders"] = dict(placeholders)
    return fields


# Codes an operator has to act on; the rest are the caller's to fix and resend.
OPERATOR_ACTIONABLE_CODES = frozenset({"storage_error", "unknown_error"})


def error_code(exc: BaseException) -> str:
    """Map an exception to its contract error code."""

    if isinstance(exc, ValidationError):
        return "validation_error"
    if isinstance(exc, NotFoundError):
        return "not_found"
    if isinstance(exc, ConflictError):
        return "conflict"
    if isinstance(exc, StorageError):
        return "storage_error"
    return "unknown_error"


def _is_client_recoverable(code: str, exc: BaseException | None) -> bool:
    """Whether the caller, not an operator, can act on the rejection."""

    if isinstance(exc, NotLoadedError):
        return True
    return code not in OPERATOR_ACTIONABLE_CODES


def log_severity(code: str, exc: BaseException | None = None) -> int:
    """Return the log level a boundary rejection carrying ``code`` is logged at."""

    return logging.WARNING if _is_client_recoverable(code, exc) else logging.ERROR


def log_exc_info(code: str, exc: BaseException | None = None) -> bool | None:
    """The ``exc_info`` for a boundary log: a traceback only for operator codes. ``None``, not
    ``False``, so the record has no falsy slot.
    """

    return None if _is_client_recoverable(code, exc) else True


class SchemaDowngradeError(StorageError):
    """Stored data carries a schema version this build cannot read. Not transient; the payload is
    left untouched.
    """

    def __init__(self, message: str, *, stored_version: int | None = None) -> None:
        super().__init__(message)
        self.stored_version = stored_version


class CorruptSchemaVersionError(StorageError):
    """Stored ``schema_version`` is not an integer. ``stored_version`` is its ``repr``, so
    ``"4"`` and ``4`` differ.
    """

    def __init__(self, message: str, *, stored_version: str | None = None) -> None:
        super().__init__(message)
        self.stored_version = stored_version


def log_refusal(
    logger: logging.LoggerAdapter[logging.Logger], exc: BaseException, context: Mapping[str, object]
) -> str:
    """Log a refusal at its code's level and return the code; shared by every surface."""
    code = error_code(exc)
    logger.log(
        log_severity(code, exc), str(exc), extra={**context}, exc_info=log_exc_info(code, exc)
    )
    return code


def error_body(exc: BaseException) -> dict[str, object]:
    """The wire's error body for a refusal: its code, its message, its translation."""

    return {"code": error_code(exc), "message": str(exc), **translation_fields(exc)}
