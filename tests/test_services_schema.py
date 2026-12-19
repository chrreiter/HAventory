"""Tests for service ingress schemas (voluptuous).

These tests verify required fields, defaults, and basic typing at the
Home Assistant services boundary, avoiding duplication of domain rules
which are covered by model/repository tests.
"""

from __future__ import annotations

from typing import get_type_hints

import pytest
import voluptuous as vol
from custom_components.haventory.item_writes import ItemCreate, ItemUpdate
from custom_components.haventory.services import (
    SCHEMA_ITEM_ADJUST_QTY,
    SCHEMA_ITEM_CHECK_IN,
    SCHEMA_ITEM_CHECK_OUT,
    SCHEMA_ITEM_CREATE,
    SCHEMA_ITEM_DELETE,
    SCHEMA_ITEM_MOVE,
    SCHEMA_ITEM_SET_QTY,
    SCHEMA_ITEM_UPDATE,
    SCHEMA_LOCATION_CREATE,
    SCHEMA_LOCATION_DELETE,
    SCHEMA_LOCATION_UPDATE,
)
from custom_components.haventory.ws import ws_item_create, ws_item_update


def test_item_create_schema_defaults_and_required() -> None:
    """item_create requires name and sets sane defaults."""

    out = SCHEMA_ITEM_CREATE({"name": "Hammer"})
    assert out["quantity"] == 1
    assert out["checked_out"] is False
    assert out["tags"] == []
    assert out["custom_fields"] == {}

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_CREATE({})


def test_negative_schema_cases() -> None:
    """Negative cases: wrong types and missing required fields are rejected."""

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_UPDATE({})

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_SET_QTY({"item_id": "i", "quantity": "not-int"})

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_ADJUST_QTY({"item_id": "i", "delta": "x"})

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_CHECK_OUT({"due_date": "2030-01-01"})

    with pytest.raises(vol.Invalid):
        SCHEMA_ITEM_MOVE({})

    with pytest.raises(vol.Invalid):
        SCHEMA_LOCATION_UPDATE({})

    with pytest.raises(vol.Invalid):
        SCHEMA_LOCATION_DELETE({})


def test_item_update_schema_shapes() -> None:
    """item_update requires item_id and accepts optional fields."""

    out = SCHEMA_ITEM_UPDATE({"item_id": "00000000-0000-4000-8000-000000000000"})
    assert out["item_id"].startswith("0000")

    # Optional None values permitted for nullable fields
    out2 = SCHEMA_ITEM_UPDATE(
        {"item_id": "00000000-0000-4000-8000-000000000000", "description": None}
    )
    assert "description" in out2 and out2["description"] is None


def test_item_helper_schemas_types() -> None:
    """Helper schemas enforce basic typing and required fields."""

    DELTA = 1
    aj = SCHEMA_ITEM_ADJUST_QTY({"item_id": "i", "delta": DELTA})
    assert aj["delta"] == DELTA

    TARGET_QTY = 5
    sq = SCHEMA_ITEM_SET_QTY({"item_id": "i", "quantity": TARGET_QTY})
    assert sq["quantity"] == TARGET_QTY

    co = SCHEMA_ITEM_CHECK_OUT({"item_id": "i", "due_date": "2025-01-01"})
    assert co["due_date"] == "2025-01-01"
    ci = SCHEMA_ITEM_CHECK_IN({"item_id": "i"})
    assert ci["item_id"] == "i"

    mv = SCHEMA_ITEM_MOVE({"item_id": "i", "location_id": None})
    assert mv["location_id"] is None

    dl = SCHEMA_ITEM_DELETE({"item_id": "i"})
    assert dl["item_id"] == "i"


def test_location_schemas_required_and_optional() -> None:
    """Location create/update/delete schemas basic behavior."""

    lc = SCHEMA_LOCATION_CREATE({"name": "Garage"})
    assert lc["name"] == "Garage"

    lc2 = SCHEMA_LOCATION_CREATE({"name": "Shelf", "parent_id": None})
    assert lc2["parent_id"] is None

    lu = SCHEMA_LOCATION_UPDATE({"location_id": "loc"})
    assert lu["location_id"] == "loc"

    ld = SCHEMA_LOCATION_DELETE({"location_id": "loc"})
    assert ld["location_id"] == "loc"


@pytest.mark.parametrize(
    ("payload_type", "service_schema", "ws_handler", "addressing"),
    [
        pytest.param(ItemCreate, SCHEMA_ITEM_CREATE, ws_item_create, set(), id="create"),
        pytest.param(
            ItemUpdate,
            SCHEMA_ITEM_UPDATE,
            ws_item_update,
            {"item_id", "expected_version"},
            id="update",
        ),
    ],
)
def test_both_surfaces_take_every_item_write_field(
    payload_type: type, service_schema: vol.Schema, ws_handler: object, addressing: set[str]
) -> None:
    # The two schemas are written out apart, with different validators, so a
    # field added to the payload type and to one surface only would go unnoticed.
    fields = set(get_type_hints(payload_type)) | addressing
    assert {str(key) for key in service_schema.schema} == fields
    ws_keys = {str(key) for key in ws_handler._ws_schema.schema} - {"id", "type"}  # type: ignore[attr-defined]
    assert ws_keys == fields
