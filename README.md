# HAventory

[![CI](https://github.com/chrreiter/HAventory/actions/workflows/ci.yml/badge.svg)](https://github.com/chrreiter/HAventory/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/chrreiter/HAventory?include_prereleases)](https://github.com/chrreiter/HAventory/releases)
[![License: Apache-2.0](https://img.shields.io/github/license/chrreiter/HAventory)](LICENSE)

**Know what you own, where it is, and when it needs you, without leaving Home Assistant.**

Where is the good drill? How much coffee is left? Who borrowed the ladder? When is the fire
extinguisher due for its check? HAventory is a household inventory built into Home
Assistant: a sidebar page, a dashboard card, and sensors, a calendar and actions your
automations can use.

![The same inventory on a phone, a tablet and a monitor](https://raw.githubusercontent.com/chrreiter/HAventory/main/docs/assets/screenshots/screens.png)

## Why HAventory

Most inventory options for Home Assistant are one of two things: a separate app (its own
server or add-on, its own login, its own backups) that Home Assistant talks to, or a list of
counters that knows nothing about where a thing is. HAventory is neither.

- **Nothing else to run.** It is an integration, not an add-on, so it works on every kind of
  install: Home Assistant OS, Container or Core. No extra server, no database, no account, no
  cloud. Your household logs in with the Home Assistant accounts it already has.
- **Locations as deep as your house.** Home Assistant stops at floor and area. HAventory
  files a thing in *Garage › Shelving unit › Top box*, and a tree linked to a Home Assistant
  area puts everything inside it in that area. Something that just stands on the floor of a
  room can go straight into the area, with no location made up for it.
- **Part of Home Assistant, not beside it.** Eight count sensors, a calendar, two events,
  `haventory.*` actions and a to-do list it keeps in step. "Tell me when the dishwasher tabs
  run low" or "remind me two days before the ladder is due back" is an ordinary
  automation.
- **Live on every screen.** A change on the phone shows on the wall tablet at once, with no
  refresh. If two people edit the same item, the second save is stopped and offers the
  latest version, instead of silently overwriting the first.
- **Your data stays yours.** The inventory, photos and manuals live in your Home Assistant
  config folder and go into every Home Assistant backup. A JSON export and import are there
  for moving or keeping a readable copy.
- **Made for a phone as much as a desktop.** Bottom sheets, a quantity stepper on every row,
  and a *Take photo* tile in the item editor.

## What it does

- **Items** with a quantity, category, tags, status, notes and your own extra fields. Only
  the name is required.
- **Search and filters.** Search looks at everything you wrote on an item and where it is,
  and ignores case and accents. Filter by location (with or without what is inside it),
  area, category, tags, status, low stock, check-outs and dates. One-tap pills show what is
  low, overdue, due for inspection or checked out.
- **Low stock.** Give an item a threshold and HAventory can write it onto any Home
  Assistant to-do list when it runs low, and take it off again when you restock.
- **Check-outs.** Lend something out with a due date; it is marked overdue once the date
  passes. Lend two of your six chairs to one neighbour and one to another, each with its own
  note and due date. An item can also have several inspections and reminders, and each
  check-out, inspection and reminder carries its own short note ("lent to Tom", "DGUV V3",
  "yearly maintenance").
- **Inspection dates and repeating reminders** ("change the filter every three months"),
  shown on `calendar.haventory`. A ready-made
  [notifications blueprint](docs/automations.md#notifications-without-yaml) tells you about
  them.
- **Photos and PDF manuals** on each item.
- **Items that belong together.** Link the vacuum cleaner to its spare bags, wherever each
  is kept, and open one from the other. Put the multimeter in the toolbox, and when the
  toolbox goes to the garage, everything in it goes along.
- **Bulk edits and tidying up.** Move, retag, check out or delete a whole selection. Rename
  or merge locations, categories, tags and statuses in one place. Statuses are your own:
  *OK*, *Missing* and *Needs repair* to begin with.
- **A sidebar page and any number of dashboard cards**, in English or German, following each
  user's Home Assistant language.

![The HAventory full view: a location tree beside a sortable table of items](https://raw.githubusercontent.com/chrreiter/HAventory/main/docs/assets/screenshots/full-view.png)

![The card with an item open for editing](https://raw.githubusercontent.com/chrreiter/HAventory/main/docs/assets/screenshots/item-editor.png)

![HAventory on a phone: the list, an item's detail sheet, and the filter sheet](https://raw.githubusercontent.com/chrreiter/HAventory/main/docs/assets/screenshots/phone.png)

## Is it for you?

HAventory is built for the things in a home: tools, spare parts, cleaning supplies, the
pantry, games, documents, things you lend out. It is a good fit if you already run Home
Assistant and want that inventory next to the rest of the house.

It is probably not what you want if you need:

- **barcode scanning** or product lookups from an online database,
- **meal planning, recipes or best-before tracking** for food (a dedicated grocery app does
  that better),
- **per-user permissions.** Everyone logged in to Home Assistant can read and change the
  whole inventory, the same as Home Assistant's own to-do and shopping lists
  ([why](https://github.com/chrreiter/HAventory/issues/479)),
- **a business stock system** with purchase orders, prices or several sites.

## Install

Minimum Home Assistant **2026.12.2**.

<!-- ha-marketplace:exclude-start -->
[![Open your Home Assistant instance and open a repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=chrreiter&repository=HAventory&category=integration)

HAventory is not in the Marketplace catalog yet, so it goes in as a custom repository. The
button above opens your own Home Assistant and offers to add it. By hand: open **Settings →
Marketplace → Add from link**, enter `chrreiter/HAventory`, and choose the type
**Integration** if it asks. The Marketplace needs a GitHub connection for a custom repository
and walks you through it.
<!-- ha-marketplace:exclude-end -->

1. Install **HAventory** from its Marketplace page, then restart Home Assistant.
2. Add it under **Settings → Devices & services → Add integration → HAventory**:

   [![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=haventory)

3. Reload the browser page once, so a tab that was already open picks up the card.

The card ships inside the integration and registers itself: there is no resource to add by
hand, YAML-mode dashboards included. More on setup, the card's options, updating and
removing: [`docs/installing.md`](docs/installing.md).

## First steps

1. **Open HAventory from the sidebar.** Setup adds the entry unless you turned it off.
2. **Build a few locations.** In the location tree, choose **New location…**. ⋮ →
   **Organize…** → Locations makes one inside another, from the row's **+** or, on a phone,
   its ⋮, and ties a tree to a Home Assistant area. A location missing while you add an item
   can be made from the item's **Location** field: the **+** beside an area or a location
   creates one inside it and files the item there, and the list stays open for the next level.
   An item does not need a location: pick an area in the same field, or **Place item here**
   under **New location…** for an area nothing is in yet, and the item stands directly in that
   area. It is in a location or in an area, never both, and **No location** lists only the
   items placed in neither. A Home Assistant area you later delete reads **Removed area** until
   you move its items out with a bulk **Move to…**.
3. **Add items** with **Add item**. Add a quantity and a low-stock threshold for things you
   use up, a due date when you lend something out.
4. **Put a card on a dashboard** (optional): **Add card**, then search *HAventory*. On the
   redesigned Overview, which hosts no cards, use **Edit → Add shortcut → HAventory**.
5. **Tune it** under **Settings → Devices & services → HAventory → Configure**: the title,
   the sidebar entry, which quick-filter pills show, and the to-do list low stock goes to.

6. **Get told when something needs you** (optional). The
   [notifications blueprint](docs/automations.md#notifications-without-yaml) sends low-stock
   messages and a daily summary of what is overdue or due, with nothing to write. It does not
   come with the installation, so import it once and create an automation from it:

   [![Import the blueprint into Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fchrreiter%2FHAventory%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fhaventory%2Fnotifications.yaml)

For automations of your own, [`docs/automations.md`](docs/automations.md) has every sensor,
event and action, with copy-paste examples.

## Good to know

- **Size.** A household inventory is comfortable, and ten thousand items still loads and
  scrolls smoothly. Every change saves the whole inventory, so a very large one saves more
  slowly, and no limit is enforced.
- **Backups.** A Home Assistant backup carries the inventory and its photos. HAventory's own
  JSON export carries the data but not the files:
  [backups and import](docs/installing.md#backups-export-and-import).
- **Updating.** New releases show up under **Settings → Updates**. Take a Home Assistant
  backup first if you might want to go back, because a release that changes the storage
  format cannot be undone without it: [updating](docs/installing.md#updating).
- **Android companion app.** The *Take photo* tile opens the file picker there, not the
  camera: [photos and manuals](docs/installing.md#photos-and-manuals).
- **Something wrong?** See [troubleshooting](docs/installing.md#troubleshooting).

## Design decisions

A few choices shape what HAventory does and does not do. They are deliberate, so a request
to reverse one is a discussion rather than a bug.

- **It keeps its own inventory.** Home Assistant has no inventory feature of its own and no
  nested places, and a location tree is the reason HAventory exists. So locations, items,
  check-outs, reminders and low stock stay HAventory's data even where a core feature looks
  similar. Where Home Assistant has a surface that fits, HAventory publishes to it (sensors,
  a calendar, a to-do list) rather than moving into it.
- **Areas belong to Home Assistant.** HAventory reads the area list and never creates or
  changes an area. The rest of Home Assistant, from devices to dashboards, shares the same
  areas, so they are managed in one place: Home Assistant's own settings.
- **One minimum Home Assistant version.** The release under [Install](#install) is the only
  one stated, with no lower "also runs on" number beside it. Two numbers leave you to guess
  which applies to you, and the lower one would point at releases with known security
  problems. Minimum Home Assistant version: **2026.12.2**.
- **Reminders are worked out, not scheduled.** A repeating reminder is a rule, and its dates
  are computed from it each time they are needed. Nothing is queued and no upcoming date is
  stored, so a restart cannot lose one, and editing the rule moves every future date at
  once. HAventory sends no notifications of its own: your automations decide who hears about
  a due date, and how ([examples](docs/automations.md)). The one thing on a clock is a
  refresh at local midnight, so the next date and the due counts roll over.

## Where next

- [`docs/installing.md`](docs/installing.md): setup options, the card's configuration,
  YAML-mode dashboards, photos, backups and import, troubleshooting, removing HAventory.
- [`docs/automations.md`](docs/automations.md): the sensors, the calendar, the events, the
  `haventory.*` actions, reminders and the to-do list mirror, with examples.
- Writing a client or working on the code: [`CONTRIBUTING.md`](CONTRIBUTING.md), the
  [WebSocket API](docs/backend_api_contract.md) and its [data shapes](docs/data_shapes.md),
  and [`docs/developing.md`](docs/developing.md).

Bugs and feature requests go through the
[issue tracker](https://github.com/chrreiter/HAventory/issues/new/choose), questions through
[Discussions](https://github.com/chrreiter/HAventory/discussions), and security problems
through [private reporting](SECURITY.md) rather than a public issue. Taking part means
following the [Code of Conduct](CODE_OF_CONDUCT.md). New languages are welcome:
[adding a language](CONTRIBUTING.md#adding-a-language).
