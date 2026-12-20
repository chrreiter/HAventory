"""Dates a test writes relative to the household's day.

Measure from `dt_util.now()` in the instance's time zone, as the integration does;
`datetime.now(UTC)` disagrees with it for part of each day.
"""

from __future__ import annotations

from datetime import timedelta

from homeassistant.util import dt as dt_util


def day_offset(days: int) -> str:
    """A calendar date `days` from today in the instance's zone, as YYYY-MM-DD."""

    return (dt_util.now().date() + timedelta(days=days)).isoformat()
