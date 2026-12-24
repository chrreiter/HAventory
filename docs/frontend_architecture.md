# Frontend architecture

The card in `cards/haventory-card/`: what the pieces are, and the rules a change has to keep.
Paths below are relative to that folder. The versions of Lit, TypeScript, Vite and Vitest are
the ones `package.json` pins, and the API the card talks to is
[`backend_api_contract.md`](backend_api_contract.md).

## The elements Home Assistant creates

| Element | File | What it is |
|---|---|---|
| `haventory-card` | `src/index.ts` | The dashboard card. Renders `hv-card-shell`. |
| `haventory-panel` | `src/haventory-panel.ts` | The sidebar page. Renders `<hv-full-view embedded open>`. |
| `haventory-card-editor` | `src/haventory-card-editor.ts` | The visual editor. One `title` field; every other key passes through untouched. |

The card and the panel extend `StoreHostElement` (`src/store-host.ts`), which sets the
language, creates the `Store` from the first `hass`, keeps its subscription, waits for the
runtime and publishes the theme as `color-scheme`. Home Assistant assigns a new `hass` on every
state change anywhere, so the setter compares the parts it needs by identity.

Both also hold a `HostSurfaces` (`src/host-surfaces.ts`): the five dialogs, the export download
and the ⋮ menu. `hv-card-shell` and `hv-full-view` each hold an `ItemWorkspace`
(`src/item-workspace.ts`): everything the two do to one item, which is the open form, its save,
the read sheet and the check-out step. What differs between hosts goes in as constructor hooks.

- **The card is as tall as its frame, never its content.** It fills a sections cell; in a
  masonry column it takes the ten rows `getCardSize` reports. The list scrolls inside.
- **The panel registration is replaced only when it changed.** Home Assistant sends whoever is
  on `/haventory` to the default dashboard while the panel is gone (`frontend_registration.py`).

## Build output and loading

| File in `custom_components/haventory/www/` | Holds |
|---|---|
| `haventory-card.js` | The entry, a few kB that every page loads. Its name is fixed; the loaders add `?v=<version>`. |
| `chunks/core-<hash>.js` | Lit, the two hosts, their placeholders, and whatever else the entry imports statically. |
| `chunks/runtime-<hash>.js` | `src/runtime.ts` and everything below it: the store, the catalogs, every `hv-*` element. |
| `chunks/manifest.json` | The names of this build's chunks. |

The runtime downloads when the first card, panel or editor connects. Until then a host draws a
placeholder in the shape of what replaces it, and when the download fails, a message with a
reload button. A later connect tries again.

- **Nothing in the entry's static graph imports a value from `src/runtime.ts` or below.** Type
  imports are free.
- **No chunk imports the entry.** It would load it without `?v=`, as a second module, and the
  second `customElements.define` throws. `scripts/check_release_zip.py` fails such a build.
- **The placeholder's words come from the `hv.loader.*` keys**, which the build copies into the
  core, because the catalogs are in the chunk that may have failed.
- **Every `.js` has a `.br` and a `.gz` beside it**, since Home Assistant compresses no static
  file itself. aiohttp does not check that the copies match, so setup deletes the ones that do
  not, along with chunks the manifest does not name (`stale_files.py`).
- `minify-templates.ts` shrinks `css` and `html` templates, which the bundler leaves alone. A
  `css` comment with an expression in it fails the build.

## The Home Assistant contact surface

`src/ha-contract.ts` names everything the card asks of Home Assistant: the `HassLike` shape,
the WebSocket wrappers, the card-picker entry and the theme variables. It is the file to open
when a Home Assistant upgrade breaks something, and `src/ha-contract.test.ts` fails on any
contact made outside it.

**The card renders no `ha-*` element.** Home Assistant loads those lazily, does not publish
them for cards and does not version them, and jsdom has none, so one would break after a user's
upgrade and not in CI. The icons are inlined in `ui/icons` for the same reason.

## Component map

```
haventory-card
└── hv-card-shell                  header, search, filters, list, footer
    ├── hv-filter-chips            the active filters
    ├── hv-filter-panel            every filter; a panel, or a sheet on a phone
    ├── hv-list                    the visible rows, empty states, paging
    │   ├── hv-list-row
    │   └── hv-item-editor         the one edit form
    │       ├── hv-chip-input          tags
    │       ├── hv-editor-category     category combobox
    │       ├── hv-editor-location     place, or the item it is inside
    │       ├── hv-editor-related      links to other items
    │       ├── hv-item-relations      what a box holds
    │       ├── hv-editor-dates        check-outs, inspections, reminders
    │       └── hv-editor-attachments  photos and manuals
    ├── hv-detail-sheet            the phone's read view, which can turn into the form
    └── hv-full-view               the full view, and the whole sidebar page
        ├── hv-full-app-bar        search, pills, add; the selection bar while selecting
        ├── hv-full-sidebar        locations, statuses, categories, tags with counts
        ├── hv-data-table          sortable table with a pinned name column; on an
        │                          upright phone hv-list, the card's own, takes its place
        └── hv-full-bulk           a run over the selection: progress, failures, retry
            └── hv-bulk-bar

Dialogs, from HostSurfaces
├── hv-organize-dialog             one element per tab: hv-organize-locations,
│                                  hv-organize-values (categories, tags), hv-organize-statuses
├── hv-import-sheet                input, preview, summary
├── hv-column-picker, hv-diagnostics-panel, hv-confirm

Used in several places
└── hv-location-tree, hv-item-search, hv-choice, hv-bottom-sheet, hv-overflow-menu,
    hv-checkout-popover, hv-lightbox, hv-banner
```

**Containers** hold the store and call it: `hv-card-shell`, `hv-full-view` and its app bar,
sidebar and bulk element, and the organize tabs. They subscribe to it themselves, because the
`store` property never changes. Everything else takes properties and sends events.

### Rules for a component

- **Two questions, two answers.** How wide is the *card*? `ResponsiveController`, handed down as
  `mobile`, for what is drawn inside the card's box. How wide is the *window*? `NARROW_QUERY`,
  for everything `position: fixed`. A card in a narrow column on a wide monitor is a phone
  layout with desktop dialogs. The full view is as wide as the window, so the window also
  decides whether it lists or tables its items: `LIST_QUERY`, asked in one getter of
  `hv-full-view`. All are in `ui/responsive.ts`.
- **Turning a phone loses nothing.** What opened in a sheet stays in it, a filter panel that
  stages its edits goes on staging them, and the list and the table hand over the row at the
  top.
- **The parent keeps the model, a child keeps its own surface.** An editor field with state of
  its own is an element that sends a `change` with the part of the model it edited. Markup
  without state stays a render method.
- **A new item is a new form.** Hosts key the editor on the item id, so no typing carries over.
  The editor throws when its id changes under it.
- **Events are composed and cross every parent.** A parent stops a child event it answers and
  sends its own.
- **One place decides what Escape takes back.** A child that opens something exposes `open` and
  `close()`; the form walks them before it cancels.
- **Styles do not cross a shadow root.** Shared rules live in `src/ui/`, never in a copy.
- **A disclosure keeps its target in the tree.** `aria-controls` must name an element that
  exists, so closing empties the holder and hides it. A menu uses `aria-haspopup` instead.
- **A filter that is on says `aria-pressed`.** Exclusive choices are radios, and checkboxes are
  for selecting rows.
- **A long list is one tab stop**, walked with the arrow keys (`ui/roving-list.ts`).
- **Order changes with buttons, not by dragging**, since a drag has no keyboard equivalent.

### Areas

An area belongs to a location *tree*: only the root stores `area_id`. Items arrive with
`effective_area_id` resolved; for a location, `ui/area.ts` walks up to the root. Setting an area
on a nested location therefore changes the whole tree, which the organize dialog says under the
field (`areaChangePreview`).

An area is drawn as a chip with a home icon (`renderAreaChip`), so it never reads as a path
segment. `hv-location-tree` groups its roots under area headers. A header is not a location: it
sends `select-area`, and only where the host asked for that.

## Wording and languages

Every string comes from `src/i18n/`. `en.ts` defines the keys and `de.ts` must have all of them,
or the build fails to compile. [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-language) has the
recipe for a new language.

- **Copy cannot be a module constant.** The language arrives with the first `hass`, after the
  modules have run, so a constant would freeze English. Write a function.
- **Whole sentences**, never fragments joined at the call site: word order differs by language.
- `t(key, params)` fills placeholders and `tn(key, count)` picks the plural form. A missing
  translation shows the English text.
- The three built-in statuses are translated until the household renames them (`ui/status.ts`).
- Left untranslated on purpose: the card's product name, the card-picker entry (no `hass` yet),
  the diagnostics report, and the backend's own error messages.

## Shared UI layer

`src/ui/`. Look here before writing a control or a helper.

| Module | Use it for |
|---|---|
| `tokens.ts` | The `--hv-*` design tokens, bound to the theme, and `base`: buttons, fields, selects, chips |
| `host-tokens.ts` | The few tokens the placeholders share with `tokens.ts` |
| `icons.ts`, `brand-icon.ts` | Inlined icons; the HAventory mark, whose name the backend's `PANEL_ICON` matches |
| `chip.ts`, `browse-row.ts`, `row-chrome.ts` | Chips; rows in pickers and trees; item rows |
| `modal.ts`, `dialog-focus.ts`, `keyboard.ts` | Dialog frame, focus trap, Escape |
| `picker.ts`, `location-picker.ts`, `select.ts` | A trigger with a box under it; the same around the location tree; the arrow of the category combobox |
| `responsive.ts`, `roving-list.ts`, `row-window.ts` | Width checks, arrow-key lists, rendering only the visible rows and scrolling to one |
| `item-form.ts`, `editor-fields.ts`, `editor-error.ts`, `discard.ts`, `leave-guard.ts` | The form's model, styles, failed saves, and the question before typing is lost, on the page or by leaving it |
| `after-press.ts` | What waits for a mouse press to end: a field's `blur`, and the second click on a Save that closed its form |
| `day-clock.ts`, `day-offsets.ts`, `relative-time.ts`, `reminder.ts` | Midnight, "+7 days" chips, "2 h ago", a reminder in words |
| `area.ts`, `location-path.ts` | Finding an area; printing a location |
| `relations.ts` | What a form asks about other items: search, links, contents |
| `status.ts`, `field-label.ts`, `plural.ts`, `card-title.ts` | Status labels and colours, field names, counts, the default title |
| `media.ts`, `downscale.ts`, `attachments.ts` | Signed picture URLs, shrinking a photo before upload, photo and document markup |
| `filter-chrome.ts`, `quick-filters.ts`, `stat-badges.ts` | Search and filter rows, which pills a dashboard shows, the pills |
| `banners.ts`, `empty-state.ts`, `load-failure.ts` | Errors and connection state, empty lists, the failed download |
| `organize-tab.ts`, `value-rewrite.ts`, `fuzzy.ts` | The organize tabs, renaming a tag on many items, near-duplicate names |
| `slice-watch.ts`, `host-state.ts`, `single-flight.ts` | Re-render for some store slices, state that always renders, one save at a time |
| `theme.ts`, `clipboard.ts` | Light or dark, copying |

## Store

`src/store/`. `Store` is the one object components talk to. It is put together from parts that
do not know it, and callers use them directly (`store.list.createItem(…)`). What needs more than
one part is a method of `Store` itself:

| Part | Owns |
|---|---|
| `connection-health.ts` | `run()`, through which every call goes, and whether the connection is up |
| `live-subscriptions.ts` | The four topic subscriptions, their retries, and the area-registry watch |
| `item-list.ts` | The loaded page, filters, selection and optimistic writes |
| `facets.ts` | Category and tag counts |
| `reference-data.ts` | Counts, areas, locations, statuses, config |
| `error-queue.ts` | The failures the banners show |

State lives in slices (`slice.ts`). `store.state` reads all of them; `store.watch([...], cb)`
notifies for the slices named. `StoreState` in `types.ts` documents each field, and `ws.ts` is
the typed wrapper over the commands the card sends.

**Data flow.** The first `hass` after the runtime loads creates the store, which lists items and
warms its caches in parallel, then subscribes. An edit is applied at once, sent, and replaced by
the server's copy or rolled back. A live event is merged into the page; under a filter the card
cannot tell whether an item still matches, so it reads the list again.

- **One subscription refused means no live updates.** The four are opened together and count as
  live only when all are accepted. `storage_error` and `unknown_command` mean the integration is
  still starting and are retried; after the last retry the banner offers Refresh.
- **A failure without a string code never reached a server**, and counts as a lost connection.
- **Events carry no sequence number**, so a missed one cannot be noticed. That is why Refresh is
  in the menu, and why everything is read again after a reconnect.
- **A save sends only what the edit changed**, so it cannot put back a field somebody else
  changed in the meantime. After a version conflict, *Re-apply* sends the same difference.
- **`include_subtree` is always sent**, because the server's default is `false`.
- **An `op_id` is never reused.** A retry of failed bulk rows builds new operations.
- Bulk work goes out in chunks of 25, so progress is real and cancel stops after the current one.

## Behaviour worth knowing

- **Typed edits are never dropped silently.** Cancel, Escape, another row, a swipe on a sheet
  and closing the view all go through `confirmDiscard`.
- **Home Assistant replaces the card and the page while the user stays on them**: every dashboard
  card when the connection returns, the sidebar page after five minutes in the background, both
  when it restarts. The new element takes over the store and the drawn view of the old one
  (`remains` in `store-host.ts`), so an open form, the search and the filters stay. Going to
  another address drops them.
- **A form stays in the surface it opened in** when a phone is turned, because moving it would
  build a new form.
- **An item deleted elsewhere closes what is open on it and says so.** A delete made here closes
  it silently.
- **Only the rows near the viewport are in the DOM** (`ui/row-window.ts`), in normal flow between
  spacers. A row placed with `transform` would become the containing block of its own
  `position: fixed` menu. The focused row and the open form stay rendered.
- **The table scrolls both ways on its host.** With a second scroll box inside, the sticky name
  column would pin to the wrong one.
- **Dates are drawn again at midnight** (`ui/day-clock.ts`), or a wall tablet would show
  yesterday's chips. The rows follow the browser's day and the counts the instance's.
- **An attachment whose file is gone is a state, not an error**: an export carries the references
  and not the files. Only a 404 counts as gone.
- **A linked item can open without being in the list.** The store keeps it beside the page
  (`peeked`), so the filtered list gains no row.
- **A phone sheet follows the visual viewport**, or Android's keyboard would cover its Save row.
- **Column choices** live in `localStorage` under `haventory:columns:v1`, in display order.

## Testing

Mount with `mountComponent`, or `mountHost` for a container, read by `data-testid` with `q` and
`all`, and `settle` before asserting. All of them come from `src/test.utils.ts`, as does
`makeMockHass()`, an in-memory backend that throws on a command it does not know.
`src/test.card-shell.ts` mounts the card shell for the `hv-card-shell.*.test.ts` files.

jsdom has no layout and no styles inside a shadow root. Assert the attribute a rule keys on,
read a stylesheet with `componentCss`, set a width with `stubElementWidth`, and give a
`RowWindow` test its own `scrollTop` and `clientHeight`.

`src/store/types.ts` is a hand-written copy of the backend's shapes. The backend tests write the
keys it really sends to `tests/fixtures/wire_shapes.json`, and `src/store/wire-shapes.test.ts`
fails when the two disagree.

## Known gaps

- Nothing moves by dragging, apart from dropping a file onto the editor.
- The backend cannot sort by status, category or tags, so those headers are not clickable.
