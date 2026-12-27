# Automating HAventory

What HAventory gives the rest of Home Assistant: **eight sensors and a calendar on one
device**, **two events** on the bus, **`haventory.*` actions** to change and search the inventory,
**reminders**, a **to-do list** it can keep in step with what has run low, and answers to
[**Assist**](#assist), if you want them. Nothing
polls: every change reaches the sensors, the calendar and every open card at once.

## Notifications without YAML

The **HAventory notifications** blueprint covers what most households want from an
inventory:

- **Low stock**: a message when an item reaches its low-stock threshold.
- **Daily summary**: once a day, the check-outs, inspections and reminders that are overdue,
  due today or coming up. A day with nothing to report sends nothing.
- **Each inspection** and **each reminder**: a message of its own on the day it is due, with
  its note and location, if you switch it on. It comes at the same time of day as the summary.
- **Check-outs and returns**: a message each time, if you switch it on.

[![Import the blueprint into Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fchrreiter%2FHAventory%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fhaventory%2Fnotifications.yaml)

Press the button, choose **Import blueprint**, then **Create automation** and tick what you
want to hear about. Messages appear in Home Assistant's own notifications until you replace
the action under **Notification**. For a phone, pick its notification action and put
`{{ title }}` and `{{ message }}` in its two fields.

To hear about different things in different ways, make one automation for each. The words
around the dates can be changed under **Wording**. A blueprint does not update with
HAventory: to get a newer version, open **Settings → Automations & scenes → Blueprints** and
choose **Re-import blueprint** in its menu.

Everything below is for automations of your own.

## The sensors

The HAventory device under **Settings → Devices & services** carries:

| Sensor | Default entity id | What it counts |
|---|---|---|
| Item count | `sensor.haventory_item_count` | every item |
| Low stock count | `sensor.haventory_low_stock_count` | items at or below their low-stock threshold |
| Checked out count | `sensor.haventory_checked_out_count` | items with anything checked out and not yet back |
| Checked out overdue count | `sensor.haventory_checked_out_overdue_count` | checked-out items whose due date has passed |
| Checked out due count | `sensor.haventory_checked_out_due_count` | checked-out items due today or earlier |
| Inspection overdue count | `sensor.haventory_inspection_overdue_count` | items whose inspection date has passed |
| Inspection due count | `sensor.haventory_inspection_due_count` | items due for inspection today or earlier |
| Location count | `sensor.haventory_location_count` | locations in the tree |

The ids are the ones Home Assistant normally generates. If you renamed the device or an
entity, check yours under **Settings → Entities**.

These count items, not units or entries: an item with three check-outs counts once, and is
overdue or due when its soonest date is.

*Due* includes today and *overdue* does not, here and everywhere else in HAventory. The four
date-based counts also change at midnight, so *Checked out overdue count* can grow overnight
without anyone touching the inventory.

**One day, and it is your Home Assistant's.** Everything that asks whether a date has passed
(these counts, the filters, the calendar, reminders and the card) uses the time zone your
Home Assistant is set to, and rolls over at its midnight.

## The calendar

`calendar.haventory` shows the dates already on your items:

| Event | Where the date comes from |
|---|---|
| *Ladder due back* | the due date of a check-out |
| *Extinguisher inspection* | an inspection date |
| *HVAC filter reminder* | a [reminder](#reminders), and every repeat of it |

Each check-out, inspection and reminder of an item has its own event. A check-out of only
part of the quantity leads with how many: *2 × Ladder due back*. A check-out without a due
date has no event.

A check-out, inspection or reminder with a note shows it after the name:
*Ladder due back: lent to Tom*, *Extinguisher inspection: DGUV V3*, *HVAC filter reminder:
yearly maintenance*. Without a note the title is as above.

Each is an all-day event, with the item's location as its description. The titles are
written in the language Home Assistant itself runs in (**Settings → System → General**),
not the reading user's, so an automation that uses them gets the same text for everyone.

The entity's attributes always carry the next event to come. Its state is `on` only while an
event is running, which for an all-day event means today.

Nothing is scheduled: the events are worked out whenever something reads the calendar, so
editing a date changes the calendar at once. A date appears only on its own day and is gone
from the calendar the day after. An overdue due date or inspection still shows in its
sensor. A repeating reminder keeps showing its future repeats on the calendar whether or
not you mark it done. A one-off reminder whose date has passed is simply gone, and no sensor
counts it.

Get notified the way you would for a birthday:

```yaml
automation:
  - alias: Say what the inventory wants today
    triggers:
      - trigger: calendar
        event: start
        entity_id: calendar.haventory
    actions:
      - action: notify.notify
        data:
          title: HAventory
          message: >-
            {{ trigger.calendar_event.summary }}
            ({{ trigger.calendar_event.description }})
```

Add `offset: "-48:0:0"` to the trigger to be told two days ahead instead.

## The events

- `haventory_item_changed`, with `action` one of `created`, `updated`, `moved`,
  `quantity_changed`, `checked_out`, `checked_in`, `deleted`. The data also carries
  `item_id`, `name`, `quantity`, `checked_out_quantity`, `location_id`, `location_path`,
  `effective_area_id` and `version`. `checked_out_quantity` is how many are out afterwards, so a
  `checked_in` with a number above 0 is a partial return. Writing `checkouts` or the flat fields
  with `haventory.item_update` fires `updated`, not `checked_out` or `checked_in`.
  `location_path` is the path as one line of text (`Garage / Shelf A`), ready for a
  notification; the WebSocket item carries it as an object with the ids beside the names.
  Linking two items fires `updated` for each. An item that only moved because the box it
  sits in moved fires nothing, as with a location move; the box fires `moved`.
- `haventory_low_stock`, with `action` `entered` or `cleared`, fired only when an item
  crosses its threshold. The data also carries `item_id`, `name`, `quantity` and
  `low_stock_threshold`.

Both fire only after the change is saved. The complete payloads are in
[`data_shapes.md`](data_shapes.md#home-assistant-bus-events).

Tell whoever is home when something runs low:

```yaml
automation:
  - alias: Notify when stock runs low
    triggers:
      - trigger: event
        event_type: haventory_low_stock
        event_data:
          action: entered
    actions:
      - action: notify.notify
        data:
          title: Running low
          message: >-
            {{ trigger.event.data.name }} is down to
            {{ trigger.event.data.quantity }}
            (threshold {{ trigger.event.data.low_stock_threshold }})
```

React to one item being checked out:

```yaml
automation:
  - alias: Media room lights when the projector goes out
    triggers:
      - trigger: event
        event_type: haventory_item_changed
        event_data:
          action: checked_out
    conditions: "{{ trigger.event.data.name == 'Projector' }}"
    actions:
      - action: light.turn_on
        target:
          entity_id: light.media_room
```

## Actions

HAventory's actions are listed under **Developer tools → Actions**, with every field
described. Changes made through them reach every open card, the sensors and the calendar
the same way an edit in the card does.

| Action | Required fields | What it does |
|---|---|---|
| `haventory.item_find` | `query` | Answers with the items a search finds. See [Finding items](#finding-items). |
| `haventory.item_create` | `name` | Creates an item. Every other field is optional, `container_id` and `related_ids` included; photos and manuals are added in the card. |
| `haventory.item_update` | `item_id` | Changes only the fields you pass. `null` empties an optional field. `related_add` and `related_remove` link and unlink items. |
| `haventory.item_delete` | `item_id` | Deletes an item and its photos and manuals. An item that holds others is refused unless `contents` is `release` (what it held takes its place) or `delete` (deleted with it). |
| `haventory.item_move` | `item_id` | Moves an item to `location_id`, straight into the area `area_id`, or inside the item `container_id`, or out of every place if all three are left out. |
| `haventory.item_adjust_quantity` | `item_id`, `delta` | Adds `delta` to the quantity (negative to take away). |
| `haventory.item_set_quantity` | `item_id`, `quantity` | Sets the quantity. |
| `haventory.item_check_out` | `item_id` | Adds a check-out of `quantity`, or of everything not yet out, until `due_date` if given. `checkout_note` says who has it. |
| `haventory.item_check_in` | `item_id` | Marks the check-out `checkout_id` back, or all of them. |
| `haventory.reminder_bump` | `item_id` | Marks the reminder `reminder_id`, or the soonest, done. See [Reminders](#reminders). |
| `haventory.location_create` | `name` | Creates a location, inside `parent_id` if given. |
| `haventory.location_update` | `location_id` | Renames it (`name`) or moves it inside another location (`parent_id`). |
| `haventory.location_delete` | `location_id` | Deletes a location that holds no items and no other locations. |

Dates are written `YYYY-MM-DD`. Amounts are whole numbers, and `3.0`, as an `input_number`
gives it, counts as one. `area_id` on the two location actions sets the Home
Assistant area of the whole tree the location belongs to, because an area always sits on the
top location of a tree. Every action on an existing item also takes an optional
`expected_version`: if the item has changed since that version, the call fails instead of
overwriting the other change. An item is in a location (`location_id`) or directly in a Home
Assistant area (`area_id`), never both: naming one replaces the other, and naming both is
refused. The `haventory_item_changed` event carries the item's `effective_area_id` for either.

**Finding an id.** Open the item in the card: the **ID** row with a **Copy** button sits at
the bottom of the detail sheet (on narrow screens) or of the edit form. A location's id is
in the full view under ⋮ → **Organize…** → Locations, in the location's editor. A JSON
export carries both.

A button by the coffee machine that books one bag out:

```yaml
automation:
  - alias: One bag of coffee used
    triggers:
      - trigger: state
        entity_id: input_button.coffee_used
    actions:
      - action: haventory.item_adjust_quantity
        data:
          item_id: "0f2c…"
          delta: -1
```

A script that files a delivery:

```yaml
script:
  file_the_coffee_delivery:
    sequence:
      - action: haventory.item_create
        data:
          name: Coffee beans
          quantity: 2
          category: Food
          tags: [pantry]
          low_stock_threshold: 2
          location_id: "8a11…"
```

`haventory.item_create` and `haventory.item_update` also take `checkouts`, `inspections`
and `reminders`, each the whole list ([shapes](data_shapes.md#input-shapes)).

`item_check_out` fails when everything is already out or the quantity is 0. To move the due
date of an item that is out, use `item_update` with `due_date`.

Lend two of an item, and take the same two back later. The answer lists the check-outs with
their ids:

```yaml
script:
  lend_two_chairs:
    sequence:
      - action: haventory.item_check_out
        data:
          item_id: "0f2c…"
          quantity: 2
          checkout_note: lent to Tom
        response_variable: lent
      - action: persistent_notification.create
        data:
          message: >-
            Check-out id:
            {{ (lent.item.checkouts | selectattr('note', 'eq', 'lent to Tom') | first).id }}
  chairs_are_back:
    fields:
      checkout_id:
        required: true
    sequence:
      - action: haventory.item_check_in
        data:
          item_id: "0f2c…"
          checkout_id: "{{ checkout_id }}"
```

Every action that changes something answers with the item or location as it stands
afterwards, so a script can pick it up with `response_variable` and use it in the next step,
as the [reminder example](#reminders) below does. The response shapes are in
[`data_shapes.md`](data_shapes.md#service-responses).

### Finding items

`haventory.item_find` takes the words the card's search takes and says where the matching items
are and how many there are. It changes nothing. It answers with at most `limit` items, 5 unless
you say otherwise. Items with the words in their name come first, and `total` says how many
matched in all.

```yaml
script:
  where_is_the_drill:
    sequence:
      - action: haventory.item_find
        data:
          query: drill
        response_variable: found
      - action: notify.notify
        data:
          message: >-
            {% for item in found['items'] %}
            {{ item.name }}: {{ item.location_path or item.area or 'no location' }}
            {% else %}
            Nothing found
            {% endfor %}
```

Write `found['items']`, not `found.items`, which means something else in a template. Each
field is in [`data_shapes.md`](data_shapes.md#service-responses).

## Reminders

A reminder is a date you set on an item, such as **change the HVAC filter every 3 months**.
Open the item in the card, pick a date under **Reminder**, and optionally say how often it
repeats, in days, weeks or months. Leave the repeat empty for a single date.

The calendar shows the next occurrence and the ones after it. A monthly repeat keeps its day
of the month: one set on the 31st lands on 28 February and then on 31 March again.

Where a reminder shows in the card:

- The item's detail sheet, on a phone, has a **Reminder** row for each reminder, with the next
  date and the repeat (*Aug 31 · every 3 months*) and a **Mark done** button.
- The full view has a **Reminder** column. It starts hidden; switch it on under ⋮ →
  **Columns…**.
- The **to do** pill narrows the list to reminders that are due, today included.

**Mark done** moves a repeating reminder on to its next date. If the reminder is overdue it
counts from today, so one you forgot for a year lands on its next future date rather than
on another one already past. A one-off reminder has no next date and goes. An inspection has
the same button, which removes its date. **Undo** takes either back.

From an automation, a repeating reminder is moved on with `haventory.reminder_bump`, here on a
button by the furnace:

```yaml
automation:
  - alias: The filter has been changed
    triggers:
      - trigger: state
        entity_id: input_button.hvac_filter_changed
    actions:
      - action: haventory.reminder_bump
        data:
          item_id: "0f2c…"
        response_variable: bumped
      - action: notify.notify
        data:
          message: "Next filter change: {{ bumped.item.reminder_date }}"
```

An item can have several reminders, and several inspections. `reminder_bump` without
`reminder_id` marks the soonest one, and `reminder_date` on the item is the soonest one's
date, which after a bump can belong to another reminder.

To set or clear the reminder of an item that has at most one, write the fields with
`haventory.item_create` or `haventory.item_update`. `reminder_date: null` together with
`reminder_interval: null` clears the reminder, and `reminder_interval: null` alone makes it a
one-off. `reminder_note` says what is due; clearing the reminder takes the note with it. An
item with several takes the whole `reminders` list instead.

```yaml
      - action: haventory.item_update
        data:
          item_id: "0f2c…"
          reminder_date: "2026-09-01"
          reminder_interval: { unit: months, count: 3 }
```

## Shopping list

Pick a to-do list under **Settings → Devices & services → HAventory → Configure → Shopping
list**, and low stock writes itself onto it. An item at or below its low-stock threshold
appears as `Peanut butter ×2`: the name, and how many to buy so that it is above the threshold
again. Restock it and the line goes away.

The field is empty by default, which means off. Any to-do list that can have lines deleted
works: Home Assistant's own **Local to-do** lists, or a shared Google Tasks or CalDAV list.
A list that can only be added to is not offered, because restocking could never take its
lines off again.

- **It only touches its own lines.** A list you already use for other things is safe.
- **Delete one of its lines by hand and it stays deleted** while the item is still low. It
  comes back the next time the item runs low again.
- **Clearing the field stops the mirroring and leaves the list as it is.** Picking a
  different list moves the lines across.
- **It catches up.** After a restart, a bulk edit or an import, the list ends up matching
  what is low, with nothing listed twice.

A list that is unavailable or refuses a change never blocks the change to the inventory.
HAventory logs a warning and tries again on the next change.

## Assist

Ask Home Assistant's voice assistant where something is: *"Where is the drill?"*, *"Wie viele
Batterien haben wir?"* This is optional, and off until you import the blueprint. HAventory
only looks the item up, with [`haventory.item_find`](#finding-items). Home Assistant does the
rest.

### Without a language model

The **HAventory for Assist** blueprint answers a few fixed sentences in English and German. It
needs no language model and no cloud. Home Assistant recognizes the sentence itself, whichever
assistant you use. If you speak rather than type, your speech goes wherever your assistant's
speech recognition runs, which can also be local.

[![Import the blueprint into Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fchrreiter%2FHAventory%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fhaventory%2Fask_assist.yaml)

Press the button, choose **Import blueprint**, then **Create automation** and save. You can
change the sentences there.

- **Say the words the item has.** *Drills* does not find *Cordless drill*, because the search
  looks for the text as it is.
- **These sentences come before Home Assistant's own.** *Where is the kitchen light?* asks
  HAventory too, which finds nothing. *Where is Anna?* has no *the* or *my* in it, so it still
  reaches Home Assistant.

### With a language model

If your assistant uses a language model, local or in the cloud, it can look items up by
itself. It copes with other words and longer questions.

[![Import the blueprint into Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fchrreiter%2FHAventory%2Fblob%2Fmain%2Fblueprints%2Fscript%2Fhaventory%2Ffind_item.yaml)

1. Press the button and choose **Import blueprint**, then **Create script**. Save it with a
   name and a description that say what it does, such as *Find a household item* and *Finds
   where a household item is stored and how many there are*. The model decides by them when to
   use it.
2. Open the script's **Settings → Voice assistants** and turn on **Assist**.
3. In the settings of your model's conversation agent, make sure **Device control** is on
   under its AI tools.

**Nothing reaches a model before step 2.** After it, with a model in the cloud, the names,
quantities and places of the items it finds leave your home. With a local model they do not.
Notes, descriptions and custom fields are searched but never passed on.

**HAventory brings no language-model tool of its own.** Home Assistant lets an integration
offer one through a file called `llm.py`. HAventory does not support that for now, for two
reasons: it keeps everything local unless you decide otherwise, and that interface still
changes quickly. The script does the same job, and you can see it and switch it off.
