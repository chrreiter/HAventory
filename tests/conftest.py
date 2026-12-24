"""The checks every test runs after it: the repository indexes agree with what they index, and Home
Assistant had nothing to say about an API HAventory uses.
"""

import functools

import pytest

from ha_usage_reports import USAGE_REPORTS

# isort: split
from custom_components.haventory.repository import Repository

from repository_invariants import collect_index_issues


@pytest.fixture(autouse=True)
def _home_assistant_reports_no_outdated_use():
    """Fail the test in which Home Assistant first reports HAventory; it reports a line once."""

    yield
    assert USAGE_REPORTS.take() == []


@pytest.fixture(autouse=True)
def _repository_indexes_agree_with_what_they_index(request):
    """Check every repository a test built, once the test finishes.

    The constructor is wrapped for the test's duration, so repositories reached through Home
    Assistant are covered too; the list keeps them alive until the check.
    ``@pytest.mark.index_drift`` opts out.
    """

    built: list = []
    original_init = Repository.__init__

    @functools.wraps(original_init)
    def _record(self, *args, **kwargs):
        original_init(self, *args, **kwargs)
        built.append(self)

    Repository.__init__ = _record
    try:
        yield
    finally:
        Repository.__init__ = original_init

    if request.node.get_closest_marker("index_drift") is not None:
        return

    for repo in built:
        issues = collect_index_issues(repo)
        assert issues == [], f"repository indexes disagree with what they index: {issues}"
