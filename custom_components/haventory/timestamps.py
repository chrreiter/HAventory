"""Canonical UTC timestamps and the household's local day.

Stored timestamps are fixed-width ``YYYY-MM-DDTHH:MM:SSZ``, so string order is chronological. Date
counts use ``today_local_date``, not the UTC date.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import TypeGuard

from homeassistant.util import dt as dt_util


def iso_utc_now() -> str:
    """The current time as the canonical ``YYYY-MM-DDTHH:MM:SSZ``."""

    return datetime.now(tz=UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


#: Canonical timestamps are fixed-width, so lexicographic order is chronological
#: order. Sorting and range filters rely on it.
_CANONICAL_TS_LENGTH = 20


def monotonic_timestamp_after(previous_ts: str) -> str:
    """The current canonical timestamp, bumped to one second past ``previous_ts``."""

    now_ts = iso_utc_now()
    if now_ts > previous_ts or not is_canonical_utc_timestamp(previous_ts):
        return now_ts
    bumped = datetime.fromisoformat(previous_ts) + timedelta(seconds=1)
    return bumped.isoformat().replace("+00:00", "Z")


def is_canonical_utc_timestamp(ts: object) -> TypeGuard[str]:
    """True when ``ts`` is exactly YYYY-MM-DDTHH:MM:SSZ; ``fromisoformat`` alone accepts forms
    that compare wrong.
    """

    if not (
        isinstance(ts, str)
        and len(ts) == _CANONICAL_TS_LENGTH
        and ts[4] == ts[7] == "-"
        and ts[10] == "T"
        and ts[13] == ts[16] == ":"
        and ts[19] == "Z"
    ):
        return False
    try:
        datetime.fromisoformat(ts)
    except ValueError:
        return False
    return True


def today_local_date() -> date:
    """Today in Home Assistant's configured time zone."""
    return dt_util.now().date()
