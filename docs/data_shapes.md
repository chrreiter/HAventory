## HAventory Data Shapes

The shapes the WebSocket API, the `haventory.*` services and the store exchange. The source
of truth is `custom_components/haventory/models.py` (the entities), `item_writes.py` and
`query.py` (the write and query input `TypedDict`s), `validation.py` (the field checks and
caps) and `serialization.py` (what goes on the wire). What each command does with
them is [`backend_api_contract.md`](backend_api_contract.md).

`ScalarValue` below is `string | number | boolean`, the values `custom_fields` accepts.

### Item

Everything down to `attachments` is the **one** shape `Item.to_dict()` produces: what an
export document carries, and what the store holds less two things. The store never saves
`location_path`, and it leaves out every other key that holds the value an absent key loads
as: `null`, an empty list or object, `quantity` 1, `status` `ok`, `version` 1. `id`, `name`,
`created_at` and `updated_at` are always saved. The API and an export spell out every key.
The fields after `attachments` are what the API adds. They are resolved per request and
never stored or exported, so they appear on WebSocket results, events and service responses
only:

- `checked_out`, `due_date`, `checkout_note`, `inspection_date`, `inspection_note`,
  `reminder_date`, `reminder_anchor`, `reminder_interval`, `reminder_note`: the soonest entry
  of each list (see "Check-outs, inspections and reminders").
- `effective_area_id`: the area of the item's location tree when it has a location,
  otherwise the item's own `area_id`. For an item inside another, its outermost container's.
- `container_path`: the containers the item sits inside, outermost first, as `{id, name}`;
  empty for an item in no container.
- `content_count`: how many items sit directly inside this one.

An item is in exactly one of four states, and at most one of `location_id`, `area_id` and
`container_id` is set:

| state | `location_id` | `area_id` | `container_id` | `location_path` |
|---|---|---|---|---|
| in a location | set | `null` | `null` | the location's path |
| directly in an area | `null` | set | `null` | empty |
| inside another item | `null` | `null` | set | the outermost container's path |
| not placed | `null` | `null` | `null` | empty |

An item inside another sits where its outermost container sits: location filters, counts,
the location sort and `effective_area_id` all read that container's place. Moving or
renaming a container changes the `location_path` and `container_path` of everything inside
it without bumping their `version`, as a location move does. Containers nest at most five
deep, and no item holds itself, directly or through what it holds.

`area_id` is Home Assistant's area id, and the area's name is never stored: a client reads it
from `haventory/area/list`. An id Home Assistant no longer has stays on the item.

```json
{
  "id": "uuid-v4",
  "name": "string",
  "description": "string|null",
  "quantity": 0,
  "status": "slug (a status definition's slug; built-ins: ok|missing|needs_repair)",
  "checkouts": [ <Checkout>, ... ],
  "inspections": [ <Inspection>, ... ],
  "reminders": [ <Reminder>, ... ],
  "location_id": "uuid-v4|null",
  "area_id": "string|null",
  "container_id": "uuid-v4|null",
  "tags": ["string", "..."],
  "category": "string|null",
  "low_stock_threshold": 0,
  "custom_fields": {"k": "scalar"},
  "related_ids": ["uuid-v4", "..."],
  "created_at": "YYYY-MM-DDTHH:MM:SSZ",
  "updated_at": "YYYY-MM-DDTHH:MM:SSZ",
  "version": 1,
  "location_path": {
    "id_path": ["uuid-v4", "..."],
    "name_path": ["string", "..."],
    "display_path": "Garage / Shelf A",
    "sort_key": "garage / shelf a"
  },
  "attachments": [ <Attachment>, ... ],

  "checked_out": false,
  "due_date": "YYYY-MM-DD|null",
  "checkout_note": "string|null",
  "inspection_date": "YYYY-MM-DD|null",
  "inspection_note": "string|null",
  "reminder_date": "YYYY-MM-DD|null",
  "reminder_anchor": "YYYY-MM-DD|null",
  "reminder_interval": {"unit": "days|weeks|months", "count": 1},
  "reminder_note": "string|null",
  "effective_area_id": "string|null",
  "container_path": [{"id": "uuid-v4", "name": "string"}, "..."],
  "content_count": 0
}
```

- `location_path` is **derived**: the backend computes it from the location tree, carries
  it on every item and in every answer, and never saves it with the item. No client writes
  it. A location rename or move changes it across the subtree **without** bumping `version`
  or restamping `updated_at` (see the contract's "Versioning and concurrency").
- `related_ids` are the items this one is linked to, sorted. A link is symmetric and saved
  on both items: a write that adds or removes one is a versioned edit of the other item too,
  and deleting an item takes its links off the others. At most 50 per item.
- `status` is exactly one slug from the store's `statuses` collection. It is non-nullable:
  setting `ok` is how a flagged state clears. It is independent of the check-outs and
  `quantity`. A stored item with no status, or one the collection does not define, loads as
  `ok`; an explicit unknown or `null` value in a write is `validation_error`.
- `quantity` is how many the household owns, checked-out units included.
- An item is **low on stock** when it has a `low_stock_threshold` and `quantity` is at or
  below it. Checking units out does not change that.
- `attachments` is **metadata only**; the files live on disk (see "Attachments"). Only the
  attachment commands write it, so an ordinary item save cannot rewrite it. Unlike the
  derived path, attaching or detaching a file *is* an item edit and bumps `version` and
  `updated_at`. A stored item with no list loads with an empty one.

#### Check-outs, inspections and reminders

An item holds a list of each:

```json
{ "id": "uuid-v4", "quantity": 1, "due_date": "YYYY-MM-DD|null", "note": "string|null" }
{ "id": "uuid-v4", "date": "YYYY-MM-DD", "note": "string|null" }
{ "id": "uuid-v4", "date": "YYYY-MM-DD", "anchor": "YYYY-MM-DD",
  "interval": {"unit": "days|weeks|months", "count": 1}, "note": "string|null" }
```

That is a `<Checkout>`, an `<Inspection>` and a `<Reminder>`. A stored entry carries every
key.

- A **check-out** is part of the quantity that is out: how many (at least 1), optionally until
  when, and who has it. The check-outs of an item may not add up to more than its
  `quantity`.
- An **inspection** `date` is when the item is next due for inspection. Before today it is
  overdue; on or before today it is due. It is independent of the check-outs.
- A **reminder** is described under "Reminders".
- Each list is kept soonest first. Check-outs without a due date come last, and entries with
  the same date keep the order they were written in.
- At most 20 check-outs, 10 inspections and 10 reminders per item.

The flat fields on the wire read the first entry of each list: `due_date` and
`checkout_note` the first check-out, `inspection_date` and `inspection_note` the first
inspection, the four `reminder_*` fields the first reminder. Each is `null` when the list is
empty, and `checked_out` is `true` while the item has any check-out. Filters, sorts, counts
and sensors read these, so an item is overdue or due when its soonest entry is.

A stored row with no `checkouts`, `inspections` or `reminders` key is read from the flat
fields of the same names, which is how a store below schema 6 loads: each becomes one entry
whose `id` is the item's `id`, and a check-out covers the whole quantity (at least 1). Such a
row can have more out than it owns. It loads, and stays editable as long as a write does not
widen the gap.

#### Notes

Every entry can carry a `note`: `string|null`. The flat fields `checkout_note`,
`inspection_note` and `reminder_note` are the soonest entry's.

- A note is trimmed, and one that is empty after trimming is `null`. It is at most 200
  characters (see "Input caps") and one line: a line break of any kind is `validation_error`
  `note_line_break`.
- A flat note exists only while its function does. A flat write that leaves one on an unused
  function is `validation_error` with the key `checkout_note_not_checked_out`,
  `inspection_note_without_date` or `reminder_note_without_date`.
- Removing an entry removes its note: checking in, setting `inspection_date` to `null`, or
  clearing a reminder. `reminder/bump` keeps the note, because the series goes on.
- A note edit is an item edit: `version` and `updated_at` move.
- The notes of every entry are matched by `ItemFilter.q`, and each is shown in its calendar
  event's summary (`docs/automations.md` → "The calendar"). The `haventory_item_changed` event
  does not carry them.
- A stored note no write could have left (over a line, over the cap, or not trimmed) loads as
  `null` and the row is kept.

#### Reminders

Two of a reminder's fields are dates on purpose:

- `date`: the next occurrence nobody has marked done. What the calendar shows first and what
  `reminder/bump` advances.
- `anchor`: what the series is measured from. Equal to `date` until the first bump.
- `interval`: `{unit, count}`, `unit` one of `days`, `weeks`, `months` and `count` an integer
  from 1 to 1000; `null` for a one-off. An interval with no date is `validation_error`.

The anchor is **derived on write**. A write that gives a reminder a new date sets the anchor
to that date; one that keeps an entry's `id` and `date` keeps its anchor. `reminder/bump` and
`haventory.reminder_bump` move the date and keep the anchor, which is why it is stored. A write
that moves an entry back to an earlier date of its own series, with the interval unchanged,
keeps it too, which undoes a bump. A `reminders` entry may carry `anchor`, so it can be sent back as it was
read, and the value is ignored. An import does take it, so a restore keeps a series
mid-flight, and refuses an anchor later than its own date.

Occurrences are **derived on read, never stored**. `calendar.haventory` expands the anchor
and the interval over whatever window is read. Month steps are measured from the anchor and
clamped onto short months: a series anchored on the 31st gives 28 February and then 31
March, after any number of bumps. A past anchor is what a reminder nobody has bumped looks
like. A stored interval that cannot be read loads as `null`, and an anchor that is absent,
unreadable or later than its date loads as the date.

#### Input shapes

`ItemCreate` (only `name` required):

- `name: string`
- `description?: string|null`
- `quantity?: integer >= 0` (default 1)
- `status?: <status slug>` (default `ok`; checked against the live set)
- `checkouts?: [{id?, quantity?, due_date?, note?}]|null` (`quantity` default 1)
- `inspections?: [{id?, date, note?}]|null`
- `reminders?: [{id?, date, interval?, note?, anchor?}]|null` (`anchor` is ignored)
- `checked_out?: boolean`
- `due_date?: YYYY-MM-DD|null` (only valid when `checked_out` is true)
- `checkout_note?: string|null` (only valid while the item is checked out)
- `inspection_date?: YYYY-MM-DD|null`
- `inspection_note?: string|null` (only valid with an `inspection_date`)
- `reminder_date?: YYYY-MM-DD|null` (also sets the anchor, see "Reminders")
- `reminder_interval?: {unit, count}|null` (requires `reminder_date`)
- `reminder_note?: string|null` (only valid with a `reminder_date`)
- `location_id?: uuid-v4|null`
- `area_id?: string|null` (checked against Home Assistant's areas only when it changes)
- `container_id?: uuid-v4|null`: the item to put this one inside. One placement with
  `location_id` and `area_id`: naming one as a value clears the others, naming more than one
  is `validation_error` `placement_conflict`. Refused as `container_not_found`,
  `container_cycle` or `container_too_deep`.
- `related_ids?: uuid-v4[]`: items to link this one to (`related_not_found`,
  `related_too_many`)
- `tags?: string[]` (trimmed, casefolded, de-duplicated)
- `category?: string|null` (an item joining a category other items are in takes their casing;
  one already in it may change its own)
- `low_stock_threshold?: integer >= 0|null`
- `custom_fields?: { [k: string]: ScalarValue }`

The three lists and the flat fields write the same data:

- A list names **all** of its entries. `null` or `[]` empties it. An entry with no `id` is
  new, and one with an `id` keeps it. An unknown key in an entry, two entries with one `id`,
  and naming a list together with one of its own flat fields are `validation_error`.
- The flat fields describe one entry. On an item with at most one entry of the function they
  create, change or remove it; a check-out they create takes the whole quantity
  (`checkout_no_stock` when that is 0). On an item with several, a flat value equal to the
  soonest entry's changes nothing and any other is `function_has_several`.
- `checked_out: false`, with no `due_date` or `checkout_note` value beside it, checks in
  every check-out, however many there are.
- A write that leaves more checked out than `quantity` is `checkouts_over_stock`, and one
  that lowers `quantity` below what is out is `quantity_below_checked_out`.

`ItemUpdate` (all optional; `null` clears a nullable field):

- the `ItemCreate` fields except `custom_fields`, with `status` non-nullable and
  `tags?: string[]|null`
- `reminder_date` re-anchors the series, see "Reminders". `null` is refused while an
  interval is stored; clear both together.
- `reminder_interval` is checked against the stored `reminder_date` when the update does
  not name one
- `custom_fields_set?: { [k: string]: ScalarValue }`
- `custom_fields_unset?: string[]`
- `related_add?: uuid-v4[]`, `related_remove?: uuid-v4[]` in place of `related_ids`: the
  links to add and to take away. A link to the item itself is `related_self`.

Neither shape carries `attachments` or a flat `reminder_anchor`.

### Status definitions

The store's `statuses` collection, and the `statuses` array in `haventory/config` and in an
export document:
```json
{ "slug": "needs_repair", "label": "Needs repair", "order": 2, "color": "amber", "icon": "wrench" }
```

- `slug` is the immutable identity, the exact string every item stores: 1–64 characters of
  lowercase letters, digits and underscores.
- `label` is the only part a rename touches, so renaming a status rewrites no item. The
  three seeded statuses (`ok`, `missing`, `needs_repair`) are stored in English, and the card
  *displays* each in the reader's own language for as long as its label is still the seeded
  English. A rename replaces it for everyone. Nothing writes a translation back, so an export
  stays language-neutral.
- `order` is display order; ties break by slug.
- `color` is one of ten tone tokens (`neutral`, `green`, `blue`, `amber`, `red`, each also
  in a `_strong` form) **or** a `#rrggbb` literal, folded to lowercase. The card resolves a
  token against the active Home Assistant theme: a light form is a tint with deep ink, a
  strong form a saturated fill. A literal looks the same in every theme, and the card picks
  its text colour from the fill's luminance. Default `neutral`.
- `icon` is one of ten glyph names the card bundle carries: `check`, `alert`, `wrench`,
  `hand`, `box`, `truck`, `clock`, `cancel`, `star`, `help`. Default `check`.
- An absent `color` or `icon` reads as its default.
- `ok` is the fixed default: what an unknown stored value loads as, and what "flagged"
  (`status !== "ok"`) is defined against, so it always exists and cannot be deleted.
- **An absent `statuses` section means the built-in three**, in a store and in an export
  document alike. A store that carries one keeps exactly it: every built-in but `ok` can be
  deleted, and nothing seeds back into a collection that exists.

### Attachments

Per-item file metadata. The bytes never enter the HA `Store`, which is one JSON document
rewritten in full on every mutation.
```json
{
  "id": "uuid-v4",
  "kind": "picture|manual",
  "filename": "drill.png",
  "mime": "image/png",
  "size": 20480,
  "uploaded_at": "YYYY-MM-DDTHH:MM:SSZ",
  "title": "Dishwasher manual (EN)",
  "order": 0
}
```

- `mime` is the **sniffed** type, read from the file's own leading bytes. Pictures accept
  `image/jpeg`, `image/png`, `image/webp` and `image/gif`; manuals accept
  `application/pdf`. `image/svg+xml` is refused.
- `filename` is display metadata. The file on disk is named from `id` and the type.
- `title` is what the user called it; **empty means show `filename`**.
- `order` is the position among the item's attachments of the same *kind*, from zero. **The
  picture at `order` 0 is the item's cover**; there is no separate flag. An upload takes the
  next free position in its kind. An absent `title` or `order` reads as `""` or `0`, and a
  list whose entries all default keeps its stored order.
- Caps: 10 pictures and 10 manuals per item, 8 MB per file. `haventory/config` reports them.
- Files live at `<config>/haventory/attachments/<item_id>/<attachment_id><ext>`: inside the
  config directory so Home Assistant backups carry them, and outside both the integration
  package (which the Marketplace replaces on upgrade) and `<config>/www` (which is `/local`, served
  without authentication). They are served only through the authenticated media view, which
  also serves a derived row tile; both are in the contract under "Attachments".
- An item's directory is removed once its last file is deleted. At setup, a file no stored
  metadata references is deleted, except when the store holds no items at all: then every
  file is left alone and a warning says how many there are, because a store that was lost or
  not read yet looks the same. Every file is also left alone while a store Home Assistant could
  not parse lies beside the new one, as `.storage/haventory_store.corrupt.<time>`.

### Location

```json
{
  "id": "uuid-v4",
  "name": "string",
  "parent_id": "uuid-v4|null",
  "area_id": "string|null",
  "path": {
    "id_path": ["uuid-v4", "..."],
    "name_path": ["string", "..."],
    "display_path": "Garage / Shelf A",
    "sort_key": "garage / shelf a"
  }
}
```

A tree's area lives on its root: setting an area on a nested location stores it on the root
and clears it below, so `area_id` is non-null only on roots. The items under a root report
it as `effective_area_id`. A nested location's `area_id` in a stored row or an import
document is dropped when it is read.

Location tree node, as `location/tree` returns it:
```json
{
  "id": "uuid-v4",
  "name": "string",
  "parent_id": "uuid-v4|null",
  "area_id": "string|null",
  "path": <LocationPath>,
  "direct_item_count": 0,
  "subtree_item_count": 0,
  "matching_direct_count": 0,
  "matching_subtree_count": 0,
  "children": [ <tree node>, ... ]
}
```

`direct_item_count` counts the items located exactly at the node, `subtree_item_count` the
items at the node or any descendant. The two `matching_*` counts are present **only** when
the request carried a `filter`, and count the same populations over the items the filter
keeps.

### Filters and sorting

`ItemFilter`:

- `q?: string`: case- and accent-insensitive substring match, mid-word included. Every word
  of the query must appear in one of name, description, category, tags, custom field values,
  the location display path, the name of the item's effective area or the notes of its
  check-outs, inspections and reminders. A `#` in front of a word is ignored. The fold works in every script: only combining marks are dropped, so `é`
  matches `e` and `й` matches `и`, while Cyrillic, Greek, Arabic, Hebrew and CJK text is
  matched on its own letters. The Latin letters that carry no separable mark are folded by
  name: `ø`→`o`, `ł`→`l`, `đ`/`ð`→`d`, `ħ`→`h`, `ı`→`i`, `þ`→`th`, `æ`→`ae`, `œ`→`oe`,
  `ß`→`ss`.
- `tags_any?: string[]`, `tags_all?: string[]`
- `category?: string`, `categories?: string[]` (one selection; see the multi-select rule)
- `status?: <status slug>` (exact match; an undefined slug is `validation_error`)
- `checked_out?: boolean`: items with any check-out, or with none
- `low_stock_only?: boolean`
- `orphaned_only?: boolean`: items not placed, with no location, area or container
- `overdue_only?: boolean`: `due_date` strictly before today
- `checked_out_due_only?: boolean`: `due_date` on or before today
- `inspection_overdue_only?: boolean`: `inspection_date` strictly before today
- `inspection_due_only?: boolean`: `inspection_date` on or before today
- `reminder_due_only?: boolean`: `reminder_date` on or before today
- `location_id?: uuid-v4|null`, `location_ids?: uuid-v4[]` (one selection; see the
  multi-select rule)
- `area_id?: string|null` (`null`, like an omitted key, is no area filter)
- `container_id?: uuid-v4|null`: the items directly inside that item (`null` is no filter)
- `related_to?: uuid-v4|null`: the items linked to that item (`null` is no filter)
- `include_subtree?: boolean`: governs the whole location selection; default `false` here
  and `true` on a subscription
- `low_stock_first?: boolean`: not a filter; sorts the low-stock items first
- `updated_after?`, `created_after?`: `ISO8601Z`, strictly greater-than
- `updated_before?`, `created_before?`: `ISO8601Z`, strictly less-than

The date filters read the flat fields, so the soonest entry decides.

Throughout, *overdue* excludes today and *due* includes it, and "today" is the day Home
Assistant is configured for, read once per query.

**The multi-select rule.** `category`/`categories` and `location_id`/`location_ids` are
each *one* selection: the scalar and the list are unioned, and an item matches if it carries
any value in the union. They are never intersected, because an item has one category and
one location. Either key may be sent alone; the card sends only the plural. An empty list
does not narrow. Entries are trimmed and de-duplicated, categories case-insensitively. A
`location_ids` entry that is not a UUID v4 matches nothing. With `include_subtree`, an item
matches when it sits in or under any selected location.

**Collections are checked on type.** `tags_any`, `tags_all`, `categories` and `location_ids`
must each be a list of strings; anything else is `validation_error` naming the key.

**Unknown keys are refused**, in a filter and in a sort alike, with `validation_error`
naming the key. A dropped key would be worse: a filter that lost its only predicate returns
the whole inventory, and nothing in the reply says so. The accepted filter keys are read off
the `ItemFilter` type itself, so declaring a key there is what makes it accepted.

**`area_id` is checked on its value.** Anything other than `null` or a string with
non-whitespace in it is `validation_error` ("area_id must be a non-empty string or null"),
on `item/list` and `haventory/subscribe` alike; surrounding whitespace is trimmed. A
well-formed id that no location resolves to is an empty answer, not a refusal.

`Sort`: `{ field: "updated_at"|"created_at"|"name"|"quantity"|"due_date"|"inspection_date"|"reminder_date"|"location", order: "asc"|"desc" }`

- Without a sort, `item/list` orders by `updated_at` descending.
- `due_date`, `inspection_date` and `reminder_date` put items without the date last in both
  orders; ties break by id ascending. Each orders on the item's soonest entry, and
  `reminder_date` on its next occurrence, not on the anchor.
- `name` and `location` order on the same fold `q` uses, compared by code point, so
  scripts group together and Latin sorts ahead of the others. `location` reads the item's
  `location_path.sort_key`, which is derived from `display_path` and rebuilt whenever the
  store is loaded. An item inside another sorts after its outermost container's other
  items, by the names of its containers. **Items with no location sort last in both orders.** An item's area comes from its tree's root, so a list sorted by path
  groups by root and therefore by area.
- There is **no area sort**. An area's name lives in Home Assistant's registry, which the
  repository cannot reach, and sorting on `area_id` would keep a renamed area under its old
  name, since Home Assistant derives the id from the name at creation and never changes it.

### Pagination

- `cursor` is an opaque base64url-encoded JSON holding the last row's sort tuple and the
  sort it was minted under. Pass it back unchanged.
- A cursor addresses a position in one ordering, so changing the sort or
  `filter.low_stock_first` means dropping it; sending it anyway is `validation_error`. The
  full refusal list is under `item/list` in the contract.

### Stats

`<Counts>`, the result of `haventory/stats`, the `counts` of `haventory/health`, the payload
of a `stats/counts` event and the `totals` of an import summary:
```json
{
  "items_total": 0,
  "low_stock_count": 0,
  "checked_out_count": 0,
  "overdue_count": 0,
  "checked_out_due_count": 0,
  "inspection_overdue_count": 0,
  "inspection_due_count": 0,
  "reminder_due_count": 0,
  "status_counts": { "ok": 0, "missing": 0, "needs_repair": 0 },
  "locations_total": 0,
  "no_location_count": 0
}
```

Each count is the population of the filter of the same name:

| Count | Items | Filter |
|---|---|---|
| `low_stock_count` | at or below their threshold | `low_stock_only` |
| `checked_out_count` | with any check-out, counted once however many | `checked_out` |
| `overdue_count` | checked out, `due_date` before today | `overdue_only` |
| `checked_out_due_count` | checked out, `due_date` on or before today | `checked_out_due_only` |
| `inspection_overdue_count` | `inspection_date` before today, whole inventory | `inspection_overdue_only` |
| `inspection_due_count` | `inspection_date` on or before today | `inspection_due_only` |
| `reminder_due_count` | `reminder_date` on or before today | `reminder_due_only` |
| `status_counts[slug]` | stored `status` is that slug | `status` |
| `no_location_count` | no location, area or container | `orphaned_only` |

`status_counts` holds one figure for **every** defined slug, `ok` included. The five date-derived counts move with the calendar; the rest change only on
a mutation.

### Distinct values

The result of `haventory/item/distinct_values`, which feeds category and tag autocomplete, the
browser views and custom-field key suggestions:
```json
{
  "categories": [ { "value": "Books", "count": 1, "matching_count": 0 }, { "value": "Tools", "count": 2, "matching_count": 1 } ],
  "tags": [ { "value": "blue", "count": 2, "matching_count": 1 }, { "value": "red", "count": 2, "matching_count": 0 } ],
  "statuses": [ { "value": "missing", "count": 1, "matching_count": 1 }, { "value": "ok", "count": 2, "matching_count": 0 } ],
  "custom_field_keys": [ "serial", "Voltage", "warranty_until" ]
}
```

- `DistinctValue`: `{ value: string, count: number, matching_count?: number }`. `count` is
  the number of items carrying the value, over the whole inventory.
- `matching_count` is how many of those the request's filter keeps. It is on every entry
  when the request carried a `filter` and on none when it did not, so its absence means
  "not priced", never "nothing matches". No entry is dropped for matching nothing. A
  `statuses` entry is counted against the filter with its `status` key left out.
- Categories are grouped case-insensitively; `value` is the most frequent original casing,
  ties broken alphabetically. Tags are stored casefolded, so `value` is the tag itself.
- `statuses` has one entry per slug at least one item carries, `ok` included; `value` is the
  slug, and a defined status on no item has no entry. Its `count` is the slug's
  `status_counts` figure in "Stats". An older backend omits the key.
- All three lists are sorted case-insensitively by `value`.
- `custom_field_keys` is the distinct set of keys across all items' `custom_fields`: keys
  are case-sensitive and sorted case-insensitively. It is never filtered.

### Import / export

`ExportDocument`, produced by `haventory/export` and accepted by `import/preview` and
`import/execute`, inline as `document` or uploaded and named by `file_id`:
```json
{
  "haventory_export_version": 1,
  "schema_version": 6,
  "exported_at": "YYYY-MM-DDTHH:MM:SSZ",
  "integration_version": "X.Y.Z",
  "items": [ <Item>, ... ],
  "locations": [ <Location>, ... ],
  "statuses": [ <StatusDefinition>, ... ]
}
```

- `haventory_export_version` versions the envelope; `schema_version` is the storage schema
  of the install that wrote the document. Import takes any stamp up to its own and refuses
  a newer one. Schema 2 stopped saving each item's path in the store, not in the document.
  Schema 3 added the item's `area_id`; a row without
  one reads as `null`, so older documents import unchanged, and there is no data step between
  the two. The stamp exists so a build that knows only schema 2 refuses the store instead of
  loading it, dropping every `area_id` and saving that back. Schema 4 added `container_id`
  and `related_ids`, on the same terms: an older row reads as in no container and linked to
  nothing. Schema 5 added `checkout_note`, `inspection_note` and `reminder_note`, likewise: an
  older row reads as carrying no note. Schema 6 replaced the flat check-out, inspection and
  reminder fields with `checkouts`, `inspections` and `reminders`. A row without one of the
  lists is read from its flat fields, as a stored row is; a row with a list ignores the flat
  fields of that function.
- A container must be an item of the import's result, and its chain must neither loop nor
  run more than five deep; either is an error. A link to an item the result does not hold
  is dropped, and a link either side names is kept on both. On `merge`, a document that
  names any of `location_id`, `area_id` or `container_id` sets the whole placement, and
  `related_ids` are unioned with the stored ones. A list the document names replaces the
  stored one whole. Flat fields do too, and an item with exactly one stored entry keeps its
  `id` and whatever the document does not name.
- `items` and `locations` are the `<Item>` and `<Location>` shapes above without the
  fields the API adds, every key and the paths included, so a document stays readable on
  its own and a round trip reproduces the data. A `merge` import overlays only the keys a
  document carries, so a document that left a default out would keep a later edit to it
  instead of restoring it. Paths are recomputed on import, so a hand-edited document need
  not keep them right.
- `statuses` carries the slug-to-label mapping, because items store only the slug.
- Attachments travel as **metadata only**. Importing onto an install without the files
  keeps the references, and `import/preview` counts the missing ones.

`ImportPreview`, the result of `haventory/import/preview`:
```json
{
  "valid": true,
  "errors": [ { "path": "items[2].id", "message": "items[2].id must be a UUID v4 string",
                "translation_domain": "haventory", "translation_key": "invalid_uuid",
                "translation_placeholders": { "field": "items[2].id" } } ],
  "warnings": [ <ImportWarning>, ... ],
  "policy": "merge",
  "document": {
    "haventory_export_version": 1, "schema_version": 6,
    "exported_at": "…", "integration_version": "…"
  },
  "items":     { "add": ["uuid"], "update": [], "conflict": [], "unchanged": [] },
  "locations": { "add": [], "update": [], "conflict": [], "unchanged": [] },
  "counts": {
    "items":     { "total": 1, "add": 1, "update": 0, "conflict": 0, "unchanged": 0 },
    "locations": { "total": 0, "add": 0, "update": 0, "conflict": 0, "unchanged": 0 }
  },
  "attachments": { "referenced": 0, "missing": 0 }
}
```

- Each incoming entity lands in exactly one bucket: `add` (id absent), `unchanged` (present
  and identical), `update` (present, differs, and `merge`/`replace` will change it) or
  `conflict` (present, differs, and `skip` leaves it). Under `merge`/`replace` `conflict` is
  empty; under `skip` `update` is empty. Under `merge` a row is also `unchanged` when merging
  it leaves the stored content as it is (a backup taken before a link or a tag was added),
  whatever its `created_at`, `updated_at` and `version`; the stored item is kept as it is.
  An item a merge does change keeps its stored `created_at`, takes the import's time as
  `updated_at`, and moves its stored `version` one forward, like any other write.
- When `valid` is `false`, `errors` (each `{path, message}`) says why, `counts` is empty and
  `attachments` is absent. Envelope problems (a missing or unsupported version, malformed
  `items`/`locations`), invalid entities, duplicate ids and broken references (an item's
  `location_id` naming no location) all land here.
- A document is held to what the store's own load accepts, not to the write path's input
  caps: the 120-character name limit, UUID v4 ids, canonical timestamps, real calendar
  dates, check-out quantities of at least 1, a date on every inspection and reminder, a flat
  `due_date` only on a checked-out item, notes held to the rule of "Notes" (the only
  free-text field checked against its cap, because no store holds a note that rule refuses), the
  `reminder_interval` shape (a misspelled
  unit is a refused row, not a silent loss) and its need for a date, and statuses the
  document can name. The free-text and collection caps and the rule that no more is checked
  out than is owned are not applied, because an export of a store holding such data must
  import back.
- `warnings` is present on every preview, empty or not, valid or not.

`ImportWarning`, a non-blocking finding about an otherwise usable document:
```json
{
  "code": "name_collision",
  "path": "locations[3]",
  "message": "\"Garage / Shelf A\" would be added while \"Cellar / Shelf A\" is already here, under a different id.",
  "name": "Shelf A",
  "existing_ids": [ "uuid-v4", ... ]
}
```

- A warning **never** affects `valid` and never reaches `import/execute`. The preview tells;
  the id still decides.
- `code` discriminates the kind; `name_collision` is the only one. It is raised for an
  incoming entity in the `add` bucket whose name matches a stored entity **of the same kind
  under a different id**, compared case-insensitively, accent-folded and
  whitespace-collapsed. `update` and `unchanged` are the same entity by id, so a clean round
  trip produces no warnings under any policy.
- `existing_ids` lists **every** stored entity of that name, because location trees repeat
  leaf names ("Shelf A", "Drawer 1").
- `message` is one self-contained sentence. It names the incoming entity by its
  `display_path` where it has one, then quotes up to three colliding stored locations' paths
  and counts the rest (items, which have no path of their own, are counted).

`ImportSummary`, the result of a successful `haventory/import/execute`:
```json
{
  "applied": true,
  "policy": "merge",
  "items":     { "total": 2, "add": 2, "update": 0, "conflict": 0, "unchanged": 0 },
  "locations": { "total": 1, "add": 1, "update": 0, "conflict": 0, "unchanged": 0 },
  "totals": <Counts>
}
```

`items` and `locations` are the preview's `counts`; `totals` is the full counts object after
the import.

### Events

WebSocket event payloads, inside Home Assistant's event wrapper. Which actions exist and
when each is sent is the contract's "Events".
```json
{ "domain": "haventory", "topic": "items|locations|stats|statuses", "action": "...", "ts": "ISO-8601", ... }
```

- `items`: `{item: <Item>}`, or no `item` at all on a refetch signal.
- `locations`: `{location: <Location>}`, or none on `reloaded`.
- `statuses`: `{status: <StatusDefinition>}`, or `{statuses: <StatusDefinition[]>}` on
  `reordered`.
- `stats`: `{counts: <Counts>}`.
- `unavailable`: the common fields only.

### Home Assistant bus events

Fired after the durable write, from WebSocket commands and `haventory.*` services alike.
When they fire is the contract's "Home Assistant bus events".

`haventory_item_changed`:
```json
{
  "action": "created|updated|moved|quantity_changed|checked_out|checked_in|deleted",
  "item_id": "uuid-v4",
  "name": "string",
  "quantity": 0,
  "checked_out_quantity": 0,
  "location_id": "uuid-v4|null",
  "location_path": "Garage / Shelf A",
  "effective_area_id": "string|null",
  "version": 1,
  "ts": "YYYY-MM-DDTHH:MM:SSZ"
}
```

`haventory_low_stock`:
```json
{
  "action": "entered|cleared",
  "item_id": "uuid-v4",
  "name": "string|null",
  "quantity": 0,
  "low_stock_threshold": 0,
  "ts": "YYYY-MM-DDTHH:MM:SSZ"
}
```

- `checked_out_quantity` is the sum of the item's check-outs. `checked_out` and `checked_in`
  name the command that ran, so after a `checked_in` some units can still be out.
- `location_path` is the **display path string**, not the object an `<Item>` carries,
  because a trigger template wants one readable value.
- The payloads omit `description`, `tags`, `custom_fields` and the rest; an automation that
  needs them calls `haventory/item/get`.
- On a `cleared` fired by a delete, `name`, `quantity` and `low_stock_threshold` come from
  the body the delete removed. `name` is `null` only when the item can no longer be read.

### Service responses

Every `haventory.*` service that writes declares `SupportsResponse.OPTIONAL` and answers with
the WebSocket shapes:

```yaml
- action: haventory.item_create
  data: { name: Torch }
  response_variable: created
- action: haventory.item_move
  data:
    item_id: "{{ created.item.id }}"
    location_id: "{{ shed_id }}"
    expected_version: "{{ created.item.version }}"
```

- The eight `item_*` services that write and `reminder_bump` return `{"item": <Item>}`; the three
  `location_*` ones return `{"location": <Location>}`.
- A service takes the field names the WebSocket command doing the same thing takes, so
  `item_move` names `location_id`, `area_id` and `container_id`, and `location_update`
  names `parent_id`.
- `item_check_out` takes `quantity`, `due_date` and `checkout_note`, `item_check_in` takes
  `checkout_id`, and `reminder_bump` takes `reminder_id`, each as its command does.
- Reminders need no other services: `item_create` and `item_update` carry `reminders`, or
  `reminder_date`, `reminder_interval` and `reminder_note` for an item with at most one, and
  `reminder_bump` answers the item as the bump left it, so a script can read the new date
  from the response. `checkouts` and `inspections` are written the same way. The bump rule is
  `Repository.bump_reminder`, which the WebSocket command reaches through the same `ops.py`
  entry.
- `item_delete` and `location_delete` return the entity as it last stood. Deleting an unknown
  id is `not_found`. `item_delete` frees the item's attachment files after the write, as
  `item/delete` does.
- The response is produced **after** the durable write, so an answer means the mutation is
  persisted.
- `OPTIONAL`, not `ONLY`: a caller that omits `response_variable` is unaffected.

`item_find` is the one service that reads, so it declares `SupportsResponse.ONLY`, and it has a
shape of its own: only what a sentence about an item needs, since a language model may read it.

```json
{
  "total": 1,
  "items": [
    {
      "item_id": "uuid",
      "name": "Cordless drill",
      "quantity": 2,
      "checked_out_quantity": 1,
      "location_path": "Garage / Shelf B",
      "container_path": "Toolbox",
      "area": "Garage"
    }
  ]
}
```

- `query` is the `q` of an item filter, and must not be blank. `limit` is 1 to 50, 5 by default.
- `total` counts every match, `items` holds at most `limit`: those with the whole `query` in
  their name first, then the rest, each by name.
- `location_path` is one line of text, as in the bus events. `container_path` names the items it
  sits in, outermost first. `area` is the effective area's name. Each is `null` when there is none.

### Refusal translations

A refusal a person can meet names a key under `exceptions` in `strings.json`, with its
placeholders as strings. The WebSocket error envelope, a refused `item/bulk` row and an
`ImportPreview.errors` row carry them as `translation_domain`, `translation_key` and
`translation_placeholders`; a service raises them on the exception, where Home Assistant's
frontend reads them. `message` beside them stays English.

A service refusal the caller can fix (`validation_error`, `not_found`, `conflict`, and the
"no entry is loaded" `storage_error`) is a `ServiceValidationError`, so Home Assistant logs
no traceback for it. A storage fault is a plain `HomeAssistantError`.

Keyed: the refusals a card user or an automation author can meet with values they would
write. That is a missing item, location, status, attachment, check-out or reminder, a version conflict, a
location that still has sub-locations or items, a move under itself or its own subtree, a
status that exists or is in use, a stale reorder, the attachment caps and types, an upload
that is gone, an invalid import, no entry loaded, a save that failed, and the field rules a service's schema
cannot check (names, caps, dates, quantities, reminder rules, area and id values). The
check-out, inspection and reminder refusals are `checkout_none_left` (`out`),
`checkout_no_stock`, `checkout_over_stock` (`wanted`, `left`, `quantity`), `checkouts_over_stock` (`out`, `quantity`),
`quantity_below_checked_out` (`out`), `quantity_below_zero` (`wanted`, `quantity`), `checkout_quantity_too_small`, `checkouts_too_many`,
`inspections_too_many` and `reminders_too_many` (`max`), `checkout_not_found`,
`reminder_not_found`, `entry_date_required` (`field`) and `function_has_several` (`field`).
An
import row that breaks an item's chain of containers carries the key a write would refuse
the same placement with: merging an unedited backup can nest an item too deep, when the
store has since put more items inside one the backup places in a box.

Not keyed, and English only: what only a client ignoring this contract can send (the
`item/bulk` envelope, subscription topics and ids, list cursors and limits, filter and sort
shapes, a slug change, a malformed list entry), storage and setup faults, and the import
rules only a hand-edited
document breaks (status slug, colour, icon and order, attachment metadata, the location
chain). An import row for one of those carries its `path` and English `message` alone.

### Validation notes

- UUIDs must be version 4.
- Dates are `YYYY-MM-DD` and must be real calendar dates, on every write path and on import.
  The calendar re-derives occurrences on every read; a stored date it cannot parse (only a
  hand-edited store has one) costs that item its occurrences and is logged once.
- `name` is trimmed; see the caps below.
- `custom_fields` keys are non-empty strings and values are scalars.
- Every collection a caller writes whole is checked on type and refused, naming the key the
  caller sent, when it is not a list (or, for `custom_fields`, `custom_fields_set` and
  `set`, an object): `checkouts`, `inspections`, `reminders`, `tags`, `custom_fields`,
  `custom_fields_set`, `custom_fields_unset`,
  `update_custom_fields`'s `set` and `unset`, `attachment_ids` and `slugs`. A bare string
  would otherwise iterate as its characters. `null` clears `tags`.
- `attachment_ids` and `slugs` name a whole set as a permutation, so nothing is trimmed or
  de-duplicated: a list naming one member twice is a client bug and is refused.

#### Input caps

Every free-text and collection field is bounded, because the store is one JSON document
rewritten in full on every mutation. Over a cap is `validation_error`; at a cap is accepted.

| Field | Cap |
|---|---|
| `name` (item and location) | 120 characters |
| status `label` | 120 characters |
| attachment `title` | 200 characters |
| each entry's `note`, and `checkout_note`, `inspection_note`, `reminder_note` | 200 characters, one line |
| `checkouts` | 20 entries |
| `inspections` | 10 entries |
| `reminders` | 10 entries |
| `description` | 4000 characters |
| `category` | 120 characters |
| each entry of `tags` | 64 characters |
| `tags` | 50 entries, counted after normalization |
| `custom_fields` | 50 keys |
| `related_ids` | 50 entries, on each side of a link |
| containers around one item | 5 |
| each `custom_fields` key | 64 characters |
| each string `custom_fields` value | 1000 characters |

The caps refuse *growth*, not every edit. An item already over a cap can still be edited and
saved, including by an edit that trims part of the excess. What an edit cannot do is make an
over-cap value larger, add to a collection already over its cap, or introduce a *new* value
over a cap. The card's editor applies the same rule, so an over-cap item is never trapped
behind its own data.

`import/preview` and `import/execute` apply none of these caps (see `ImportPreview` above).
The 120-character name limit is the one exception: no store can legally carry a longer
name.
