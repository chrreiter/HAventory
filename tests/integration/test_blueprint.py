"""The blueprints, set up through Home Assistant's own automation engine."""

from __future__ import annotations

import shutil
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
import yaml
from custom_components.haventory.const import BLUEPRINT_IMPORT_URL
from homeassistant.components.homeassistant.exposed_entities import async_expose_entity
from homeassistant.core import Context, Event, HomeAssistant
from homeassistant.helpers import llm
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import (
    async_capture_events,
    async_fire_time_changed,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
RELATIVE = "blueprints/automation/haventory/notifications.yaml"
SENT = "blueprint_test_message"
SEND = [{"event": SENT, "event_data": {"title": "{{ title }}", "message": "{{ message }}"}}]


@pytest.fixture
async def automate(hass: HomeAssistant, setup_entry):
    """Load HAventory and one automation made from the blueprint; returns what it sends."""

    async def _automate(**inputs: Any) -> list[Event]:
        target = Path(hass.config.path(RELATIVE))
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REPO_ROOT / RELATIVE, target)
        await hass.config.async_set_time_zone("Europe/Vienna")
        await setup_entry()
        use = {"path": "haventory/notifications.yaml", "input": {"notify_actions": SEND, **inputs}}
        assert await async_setup_component(
            hass, "automation", {"automation": {"alias": "Tell me", "use_blueprint": use}}
        )
        await hass.async_block_till_done()
        assert hass.states.get("automation.tell_me").state == "on"
        return async_capture_events(hass, SENT)

    yield _automate
    # The daily trigger holds a timer until its automation is off.
    await hass.services.async_call(
        "automation", "turn_off", {"entity_id": "automation.tell_me"}, blocking=True
    )


def _messages(sent: list[Event]) -> list[str]:
    return [event.data["message"] for event in sent]


async def test_low_stock_and_check_outs_are_told_as_they_happen(
    hass: HomeAssistant, automate, call_service
) -> None:
    sent = await automate(checkouts=True)
    item = (await call_service("item_create", name="Chair", quantity=5, low_stock_threshold=2))[
        "item"
    ]

    await call_service("item_set_quantity", item_id=item["id"], quantity=2)
    await call_service("item_set_quantity", item_id=item["id"], quantity=5)
    await call_service("item_check_out", item_id=item["id"], quantity=2)
    await call_service("item_check_out", item_id=item["id"])
    await call_service("item_check_in", item_id=item["id"])
    await hass.async_block_till_done()

    assert _messages(sent) == [
        "Chair is running low: 2 left, threshold 2",
        "Chair was checked out (2/5)",
        "Chair was checked out",
        "Chair is back",
    ]
    assert sent[0].data["title"] == "HAventory"


async def _at_eight(hass: HomeAssistant, freezer) -> None:
    now = dt_util.now()
    eight = now.replace(hour=8, minute=0, second=0, microsecond=0)
    freezer.move_to(eight if eight > now else eight + timedelta(days=1))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


async def test_the_daily_summary_names_what_is_overdue_due_and_coming_up(
    hass: HomeAssistant, freezer, automate, call_service
) -> None:
    """Each block only when it has a line, a repeat nobody marked done once, and an empty day
    silent.
    """

    freezer.move_to("2026-12-22T05:00:00+00:00")
    sent = await automate()
    await _at_eight(hass, freezer)
    assert sent == []

    garage = (await call_service("location_create", name="Garage"))["location"]
    await call_service(
        "item_create",
        name="Ladder",
        location_id=garage["id"],
        checkouts=[{"quantity": 1, "due_date": "2026-12-01", "note": "Tom's"}],
    )
    weekly = {"date": "2026-12-02", "interval": {"unit": "weeks", "count": 1}}
    await call_service("item_create", name="Plants", reminders=[weekly])
    await call_service("item_create", name="Extinguisher", inspection_date="2026-12-23")
    await call_service("item_create", name="Boiler", inspection_date="2026-12-24")
    await call_service("item_create", name="Car", inspection_date="2026-12-25")
    await _at_eight(hass, freezer)

    assert _messages(sent) == [
        "Overdue\n"
        "- 2026-12-01: Ladder due back: Tom's (Garage)\n"
        "- 2026-12-02: Plants reminder\n"
        "\n"
        "Today\n"
        "- Extinguisher inspection\n"
        "- Plants reminder\n"
        "\n"
        "Coming up\n"
        "- 2026-12-24: Boiler inspection"
    ]


@pytest.mark.parametrize(
    "case",
    [
        ({"inspections": True}, ["Due today: Boiler inspection: call Tom (Cellar)"]),
        (
            {"reminders": True, "text_reminder": "To do: {text}"},
            ["To do: Filter reminder: buy a new one"],
        ),
    ],
)
async def test_each_inspection_and_reminder_is_told_on_its_day_with_its_note(
    hass: HomeAssistant, freezer, automate, call_service, case
) -> None:
    inputs, expected = case
    freezer.move_to("2026-12-22T05:00:00+00:00")
    sent = await automate(digest=False, **inputs)
    cellar = (await call_service("location_create", name="Cellar"))["location"]
    await call_service(
        "item_create",
        name="Boiler",
        location_id=cellar["id"],
        inspections=[{"date": "2026-12-23", "note": "call Tom"}],
    )
    await call_service(
        "item_create", name="Filter", reminders=[{"date": "2026-12-23", "note": "buy a new one"}]
    )
    await call_service("item_create", name="Ladder", checkouts=[{"due_date": "2026-12-23"}])

    await _at_eight(hass, freezer)
    assert sent == []
    freezer.move_to("2026-12-23T06:59:00+00:00")
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    assert sent == []
    await _at_eight(hass, freezer)

    assert _messages(sent) == expected


async def test_what_is_switched_off_is_never_sent(
    hass: HomeAssistant, freezer, automate, call_service
) -> None:
    freezer.move_to("2026-12-22T05:00:00+00:00")
    sent = await automate(low_stock=False, digest=False)
    item = (await call_service("item_create", name="Tea", inspection_date="2026-12-22"))["item"]
    await call_service("item_update", item_id=item["id"], low_stock_threshold=1)
    await call_service("item_check_out", item_id=item["id"])
    await _at_eight(hass, freezer)

    assert sent == []


def test_the_import_link_names_the_blueprint_where_it_is() -> None:
    """Home Assistant re-imports from ``source_url``, so it has to follow the file."""

    text = (REPO_ROOT / RELATIVE).read_text(encoding="utf-8")
    url = f"https://github.com/chrreiter/HAventory/blob/main/{RELATIVE}"
    head = yaml.safe_load(text.split("\ntriggers:", 1)[0])
    assert head["blueprint"]["source_url"] == url
    assert parse_qs(urlsplit(BLUEPRINT_IMPORT_URL).query) == {"blueprint_url": [url]}
    for page in ("README.md", "docs/automations.md"):
        assert BLUEPRINT_IMPORT_URL in (REPO_ROOT / page).read_text(encoding="utf-8"), page


ASK_ASSIST = "blueprints/automation/haventory/ask_assist.yaml"


@pytest.fixture
async def ask(hass: HomeAssistant, setup_entry):
    """Load HAventory, Assist and the sentence blueprint; returns what a sentence is answered."""

    target = Path(hass.config.path(ASK_ASSIST))
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(REPO_ROOT / ASK_ASSIST, target)
    await setup_entry()
    for component in ("homeassistant", "conversation"):
        assert await async_setup_component(hass, component, {})
    use = {"path": "haventory/ask_assist.yaml"}
    assert await async_setup_component(
        hass, "automation", {"automation": {"alias": "Ask", "use_blueprint": use}}
    )
    await hass.async_block_till_done()

    async def _ask(text: str, language: str = "en") -> str:
        answer = await hass.services.async_call(
            "conversation",
            "process",
            {"text": text, "language": language},
            blocking=True,
            return_response=True,
        )
        return answer["response"]["speech"]["plain"]["speech"]

    return _ask


async def test_assist_says_where_an_item_is(ask, call_service, add_areas) -> None:
    garage = add_areas("Garage")["Garage"]
    cellar = (await call_service("location_create", name="Cellar"))["location"]
    shelf = (await call_service("location_create", name="Shelf B", parent_id=cellar["id"]))[
        "location"
    ]
    box = (await call_service("item_create", name="Toolbox", location_id=shelf["id"]))["item"]
    await call_service("item_create", name="Cordless drill", container_id=box["id"])
    chairs = (await call_service("item_create", name="Chairs", quantity=6, area_id=garage))["item"]
    await call_service("item_check_out", item_id=chairs["id"], quantity=2)
    await call_service("item_create", name="Bohrmaschine", quantity=2)

    assert await ask("Where is the drill?") == "Cordless drill, Cellar, Shelf B, Toolbox."
    assert await ask("Where's my drill") == "Cordless drill, Cellar, Shelf B, Toolbox."
    chairs_answer = "Chairs, quantity 6, 2 checked out, Garage."
    assert await ask("How many chairs do we have?") == chairs_answer
    german = await ask("Wo liegt die Bohrmaschine?", "de")
    assert german == "Bohrmaschine, Anzahl 2, kein Ort."
    assert await ask("Where are the unicorns?") == "I found nothing for unicorns in the inventory."
    # Without an article it is Home Assistant's own question about a person.
    assert "inventory" not in await ask("Where is Anna?")


async def test_assist_names_a_few_items_and_counts_the_rest(ask, call_service) -> None:
    for number in range(5):
        await call_service("item_create", name=f"Cable {number}")

    assert await ask("Wo sind die Cable", "de") == (
        "Cable 0, kein Ort. Cable 1, kein Ort. Cable 2, kein Ort. Und 2 weitere."
    )


FIND_ITEM = "blueprints/script/haventory/find_item.yaml"


async def test_a_language_model_can_search_only_once_the_script_is_exposed(
    hass: HomeAssistant, setup_entry, call_service
) -> None:
    target = Path(hass.config.path(FIND_ITEM))
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(REPO_ROOT / FIND_ITEM, target)
    await setup_entry()
    for component in ("homeassistant", "llm"):
        assert await async_setup_component(hass, component, {})
    use = {"path": "haventory/find_item.yaml"}
    assert await async_setup_component(
        hass, "script", {"script": {"find": {"alias": "Find an item", "use_blueprint": use}}}
    )
    await call_service("item_create", name="Cordless drill", description="a secret")
    context = llm.LLMContext(
        platform="test",
        context=Context(),
        language="en",
        assistant="conversation",
        device_id=None,
    )

    async def assist() -> tuple[llm.APIInstance, list[llm.Tool]]:
        api = await llm.async_get_api(hass, llm.LLM_API_ASSIST, context)
        return api, [tool for tool in api.tools if tool.name.startswith("script__")]

    assert (await assist())[1] == []

    async_expose_entity(hass, "conversation", "script.find", True)
    api, [tool] = await assist()
    [query] = tool.parameters.schema
    assert (query, "singular" in query.description) == ("query", True)
    answer = await api.async_call_tool(
        llm.ToolInput(tool_name=tool.name, tool_args={"query": "drill"})
    )
    found = answer.data["result"]
    assert [item["name"] for item in found["items"]] == ["Cordless drill"]
    assert "a secret" not in str(found)
