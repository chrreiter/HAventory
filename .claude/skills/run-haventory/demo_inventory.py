"""Fill an empty HAventory with a believable household, for the README's screenshots.

Usage: .venv-integration/bin/python .claude/skills/run-haventory/demo_inventory.py (it has Pillow)
Reads HA_BASE_URL / HA_TOKEN as the other harnesses do, and refuses a store that holds items.
Dates are relative to today, so what is overdue or due stays that way.
"""

from __future__ import annotations

import asyncio
import io
import os
import random
import sys
import uuid
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import aiohttp
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts"))
from dev_env import load_env, ws_url  # noqa: E402 - needs the path above

SCHEMA_VERSION = 6
_ids = random.Random(7)  # noqa: S311 - stable ids for a demo, nothing secret


def _id() -> str:
    return str(uuid.UUID(int=_ids.getrandbits(128), version=4))


def _day(offset: int) -> str:
    return (date.today() + timedelta(days=offset)).isoformat()


# location: (parent, area of a top location)
LOCATIONS: dict[str, tuple[str | None, str | None]] = {
    "Pantry": (None, "Kitchen"),
    "Top shelf": ("Pantry", None),
    "Bottom shelf": ("Pantry", None),
    "Fridge": (None, "Kitchen"),
    "Freezer": (None, "Kitchen"),
    "Worktop": (None, "Kitchen"),
    "Sink cupboard": (None, "Kitchen"),
    "Wardrobe": (None, "Bedroom"),
    "Bedside drawers": (None, "Bedroom"),
    "Bookshelf": (None, "Living Room"),
    "Media cabinet": (None, "Living Room"),
    "Shelving unit": (None, "Garage"),
    "Tool wall": (None, "Garage"),
    "Workbench": (None, "Garage"),
    "Loft": (None, None),
    "Utility room": (None, None),
    "Cleaning cupboard": ("Utility room", None),
    "Laundry shelf": ("Utility room", None),
}

# (name, quantity, category, place, tags, low-stock threshold). A place starting "@" is an area.
ROWS: list[tuple[str, int, str, str | None, str, int | None]] = [
    ("Coffee beans", 1, "Food", "Top shelf", "coffee", 2),
    ("Espresso machine", 1, "Appliances", "Worktop", "kitchen coffee", None),
    ("Descaling tablets", 6, "Cleaning", "Top shelf", "coffee", 2),
    ("Spaghetti", 4, "Food", "Bottom shelf", "", 2),
    ("Basmati rice", 2, "Food", "Bottom shelf", "", 1),
    ("Chopped tomatoes", 8, "Food", "Bottom shelf", "tins", 4),
    ("Chickpeas", 5, "Food", "Bottom shelf", "tins", 2),
    ("Olive oil", 1, "Food", "Top shelf", "", 1),
    ("Baking powder", 2, "Food", "Top shelf", "baking", None),
    ("Plain flour", 3, "Food", "Bottom shelf", "baking", 1),
    ("Cake tins, set of three", 1, "Kitchenware", "Bottom shelf", "baking", None),
    ("Butter", 2, "Food", "Fridge", "", 1),
    ("Oat milk", 3, "Food", "Fridge", "", 2),
    ("Bread, sourdough", 2, "Food", "Freezer", "", 1),
    ("Peas", 2, "Food", "Freezer", "", None),
    ("Stand mixer", 1, "Appliances", "Worktop", "baking", None),
    ("Dishwasher tabs", 9, "Cleaning", "Sink cupboard", "", 10),
    ("Bin bags, 30 L", 2, "Household", "Sink cupboard", "", 2),
    ("Kitchen roll", 6, "Household", "Sink cupboard", "", 3),
    ("Fire blanket", 1, "Safety", "@Kitchen", "safety", None),
    ("Bed sheets, double", 3, "Bedding", "Wardrobe", "", None),
    ("Winter duvet", 2, "Bedding", "Wardrobe", "winter", None),
    ("Travel adapter", 3, "Travel", "Bedside drawers", "", None),
    ("Passports", 4, "Documents", "Bedside drawers", "", None),
    ("Board game, Carcassonne", 1, "Games", "Bookshelf", "", None),
    ("Board game, Azul", 1, "Games", "Bookshelf", "", None),
    ("Projector", 1, "Electronics", "Media cabinet", "av", None),
    ("HDMI cables", 5, "Electronics", "Media cabinet", "av", None),
    ("AA batteries", 4, "Household", "Media cabinet", "batteries", 8),
    ("Folding chairs", 6, "Furniture", "@Garage", "garden", None),
    ("Ladder", 1, "Tools", "@Garage", "", None),
    ("Cordless drill", 1, "Tools", "Tool wall", "", None),
    ("Drill bit set", 1, "Tools", None, "", None),
    ("Screwdriver set", 1, "Tools", "Tool wall", "", None),
    ("Adjustable spanner", 2, "Tools", "Tool wall", "", None),
    ("Spirit level", 1, "Tools", "Tool wall", "", None),
    ("Wood screws, 4 × 40", 120, "Tools", "Workbench", "fixings", 50),  # noqa: RUF001
    ("Wall plugs, 8 mm", 35, "Tools", "Workbench", "fixings", 40),
    ("Masking tape", 1, "Decorating", "Shelving unit", "", 2),
    ("Wall paint, white", 2, "Decorating", "Shelving unit", "", None),
    ("Bike pump", 1, "Outdoors", "Shelving unit", "bikes", None),
    ("Bike lights", 2, "Outdoors", "Shelving unit", "bikes", None),
    ("Tent, four person", 1, "Outdoors", "Shelving unit", "camping", None),
    ("Sleeping bags", 4, "Outdoors", "Shelving unit", "camping", None),
    ("Compost, 40 L", 1, "Garden", "Shelving unit", "garden", 2),
    ("Snow shovel", 1, "Garden", "@Garage", "winter", None),
    ("Christmas lights", 3, "Seasonal", "Loft", "winter", None),
    ("Suitcase, large", 2, "Travel", "Loft", "", None),
    ("Baby clothes, 0-6 months", 1, "Clothing", "Loft", "", None),
    ("Laundry detergent", 1, "Cleaning", "Laundry shelf", "", 2),
    ("Fabric softener", 2, "Cleaning", "Laundry shelf", "", 1),
    ("Smoke alarm batteries, 9 V", 2, "Household", "Cleaning cupboard", "batteries safety", 3),
    ("Bathroom cleaner", 2, "Cleaning", "Cleaning cupboard", "", 1),
    ("Vacuum bags", 4, "Household", "Cleaning cupboard", "", 2),
    ("HVAC filter", 2, "Household", "Utility room", "", 1),
    ("Fire extinguisher", 1, "Safety", "Utility room", "safety", None),
    ("First aid kit", 1, "Safety", "Utility room", "safety", None),
    ("Boiler", 1, "Appliances", "Utility room", "", None),
]


def _details() -> dict[str, dict[str, Any]]:
    """What only some items have: people, dates, notes, extra fields."""

    return {
        "Espresso machine": {
            "description": "Descale with the tablets in the pantry; takes about 20 minutes.",
            "custom_fields": {"Serial number": "EM-4410-7", "Warranty until": _day(420)},
            "reminders": [
                {
                    "date": _day(9),
                    "interval": {"unit": "months", "count": 2},
                    "note": "descale",
                }
            ],
        },
        "Ladder": {
            "status": "on_loan",
            "checkouts": [{"quantity": 1, "due_date": _day(-3), "note": "lent to Tom"}],
        },
        "Folding chairs": {
            "checkouts": [
                {"quantity": 2, "due_date": _day(4), "note": "Mia's birthday"},
                {"quantity": 1, "due_date": None, "note": "on the balcony"},
            ]
        },
        "Board game, Azul": {
            "status": "on_loan",
            "checkouts": [{"quantity": 1, "due_date": _day(12), "note": "Sam"}],
        },
        "Bike lights": {"status": "needs_repair", "description": "The rear one flickers."},
        "Snow shovel": {"status": "missing"},
        "Fire extinguisher": {
            "description": "Annual service. The label is on the neck.",
            "inspections": [{"date": _day(-1), "note": "yearly check"}],
        },
        "First aid kit": {"inspections": [{"date": _day(40), "note": "expiry dates"}]},
        "Boiler": {"inspections": [{"date": _day(75), "note": "service contract"}]},
        "HVAC filter": {
            "reminders": [
                {"date": _day(0), "interval": {"unit": "months", "count": 3}, "note": "change it"}
            ]
        },
    }


def document(areas: dict[str, str]) -> dict[str, Any]:
    """The household as an import document."""

    places = {name: _id() for name in LOCATIONS}
    items = {row[0]: _id() for row in ROWS}
    details = _details()
    rows = []
    for name, quantity, category, place, tags, threshold in ROWS:
        row: dict[str, Any] = {
            "id": items[name],
            "name": name,
            "quantity": quantity,
            "category": category,
            "tags": tags.split(),
            "low_stock_threshold": threshold,
            **details.get(name, {}),
        }
        for entries in ("checkouts", "inspections", "reminders"):
            for entry in row.get(entries, ()):
                entry["id"] = _id()
                if entries == "reminders":
                    entry["anchor"] = entry["date"]
        if place is not None:
            key = "area_id" if place.startswith("@") else "location_id"
            row[key] = areas[place[1:]] if place.startswith("@") else places[place]
        rows.append(row)
    by_name = {row["name"]: row for row in rows}
    by_name["Drill bit set"]["container_id"] = items["Cordless drill"]
    by_name["Espresso machine"]["related_ids"] = [
        items["Coffee beans"],
        items["Descaling tablets"],
    ]
    return {
        "haventory_export_version": 1,
        "schema_version": SCHEMA_VERSION,
        "statuses": [
            {"slug": "on_loan", "label": "On loan", "color": "blue", "icon": "truck", "order": 3}
        ],
        "items": rows,
        "locations": [
            {
                "id": places[name],
                "name": name,
                "parent_id": places[parent] if parent else None,
                "area_id": areas[area] if area else None,
            }
            for name, (parent, area) in LOCATIONS.items()
        ],
    }


def _picture() -> Image.Image:
    """An espresso machine in flat shapes, drawn large and scaled down for smooth edges."""

    image = Image.new("RGB", (1600, 1600), "#e9dccb")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 1220, 1600, 1600), fill="#b98a5e")
    draw.rounded_rectangle((360, 300, 1240, 1260), 70, fill="#c0392b")
    draw.rounded_rectangle((440, 660, 1160, 1140), 30, fill="#2b2b2e")
    draw.rounded_rectangle((330, 250, 1270, 360), 40, fill="#d9dbde")
    draw.rounded_rectangle((330, 1140, 1270, 1270), 30, fill="#d9dbde")
    draw.ellipse((700, 420, 900, 620), fill="#f7f7f5", outline="#8f9396", width=16)
    draw.line((800, 520, 855, 465), fill="#c0392b", width=14)
    for x in (520, 1010):
        draw.ellipse((x, 465, x + 110, 575), fill="#f0d9b5")
    draw.rounded_rectangle((650, 640, 950, 740), 24, fill="#d9dbde")
    draw.rounded_rectangle((760, 700, 1330, 750), 24, fill="#4a3326")
    draw.rectangle((775, 740, 825, 830), fill="#9da1a5")
    draw.line((800, 830, 800, 960), fill="#6b4226", width=14)
    draw.arc((900, 950, 1010, 1060), 270, 90, fill="#ffffff", width=24)
    draw.rounded_rectangle((680, 930, 930, 1110), 50, fill="#ffffff")
    return image.resize((800, 800), Image.Resampling.LANCZOS)


class _Client:
    def __init__(self, session: aiohttp.ClientSession, base: str, token: str) -> None:
        self._session, self._base, self._token = session, base, token
        self._ws: Any = None
        self._id = 0

    async def connect(self) -> None:
        self._ws = await self._session.ws_connect(ws_url(self._base))
        await self._ws.receive_json()
        await self._ws.send_json({"type": "auth", "access_token": self._token})
        if (await self._ws.receive_json())["type"] != "auth_ok":
            raise SystemExit("HA_TOKEN was refused")

    async def send(self, command: str, **data: Any) -> Any:
        self._id += 1
        await self._ws.send_json({"id": self._id, "type": command, **data})
        answer = await self._ws.receive_json()
        if not answer["success"]:
            raise SystemExit(f"{command}: {answer['error']}")
        return answer["result"]

    async def attach(self, item_id: str, kind: str, name: str, mime: str, body: bytes) -> None:
        form = aiohttp.FormData()
        form.add_field("file", body, filename=name, content_type=mime)
        headers = {"Authorization": f"Bearer {self._token}"}
        url = f"{self._base}/api/file_upload"
        async with self._session.post(url, data=form, headers=headers) as response:
            response.raise_for_status()
            file_id = (await response.json())["file_id"]
        await self.send(
            "haventory/item/attachment/add",
            item_id=item_id,
            file_id=file_id,
            kind=kind,
            filename=name,
        )


def _encoded(picture: Image.Image, kind: str) -> bytes:
    buffer = io.BytesIO()
    picture.save(buffer, kind)
    return buffer.getvalue()


async def main() -> None:
    load_env(REPO_ROOT)
    base, token = os.environ["HA_BASE_URL"].rstrip("/"), os.environ["HA_TOKEN"]
    async with aiohttp.ClientSession() as session:
        client = _Client(session, base, token)
        await client.connect()
        if (await client.send("haventory/stats"))["items_total"]:
            raise SystemExit(f"{base} already holds items; this only fills an empty inventory")
        known = {a["name"]: a["area_id"] for a in await client.send("config/area_registry/list")}
        for name in ("Kitchen", "Bedroom", "Living Room", "Garage"):
            if name not in known:
                area = await client.send("config/area_registry/create", name=name)
                known[name] = area["area_id"]
        household = document(known)
        await client.send("haventory/import/execute", document=household)
        espresso = next(i["id"] for i in household["items"] if i["name"] == "Espresso machine")
        picture = _picture()
        photo = _encoded(picture, "PNG")
        await client.attach(espresso, "picture", "espresso-machine.png", "image/png", photo)
        manual = _encoded(picture, "PDF")
        await client.attach(espresso, "manual", "Espresso manual.pdf", "application/pdf", manual)
        print(await client.send("haventory/stats"))


if __name__ == "__main__":
    asyncio.run(main())
