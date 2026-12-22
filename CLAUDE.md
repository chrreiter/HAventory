# CLAUDE.md

Guidance for Claude Code when working in the HAventory repository. It carries no version
numbers: the project's, the platform floors' and the toolchain pins' are each declared in one
file that CI or a test defends, and are named here instead of copied.

## What this is

A Home Assistant **custom integration** (domain `haventory`) for household inventory tracking,
plus a Lovelace **card**. Local-push, single-instance, HA `Store`-backed, no external services.
The released version lives in `custom_components/haventory/manifest.json` and
`cards/haventory-card/package.json`. release-please cuts it, and
`scripts/check_version_consistency.py` plus `tests/test_release_version_consistency.py` hold
the two together. Never hand-edit either.

**Platform floors** are declared once each: Home Assistant in `hacs.json` (what is enforced
at install; `requirements-integration.txt` pins the tests to the newest release the harness
covers, up to that floor), Python as
`requires-python` in `pyproject.toml`, Node as `engines` in the card's `package.json`.
`tests/test_min_ha_version.py` and `tests/test_toolchain_pins.py` enumerate every copy, fail
when one drifts, and sweep the tree so a copy in a file they do not list fails too. **Add a
new copy to the test or don't write it.** The source uses PEP 758 unparenthesized
`except A, B:`, so an older interpreter cannot import the integration at all. Raising the HA
floor is a judgment call with a security half: `CONTRIBUTING.md` → "Development setup".

## Architecture & key files

### Backend: `custom_components/haventory/`
Each module documents its own traps. This is the map to which file to open.

- `__init__.py`: setup and teardown, and the runtime wiring between them.
- `frontend_registration.py`: the card bundle's static path, the two loaders that receive
  one versioned URL (the extra module URL and the Lovelace resource), and the sidebar panel
  (`panel_custom` at `/haventory`).
- `repair_issues.py`: the setup refusals as Repairs issues, and the one-boot lossy-load
  opt-in the corrupt-store fix sets.
- `runtime.py`: `HAventoryRuntime`, plus the two lookups whose difference decides whether
  teardown works at all, `loaded_runtime` against `find_runtime`.
- `models.py`: the persisted shapes (`Item`, `Location`, statuses, attachments)
  and the readers that refuse a stored row no write could have written. Free of I/O.
- `validation.py`: the field checks and caps every surface refuses through, so one value is
  refused for one reason everywhere. Knows no entity shape, so it imports nothing from
  `models.py`.
- `item_functions.py`: an item's lists of check-outs, inspections and reminders: the records,
  the parsers for a client's write and the readers for a stored row. Free of I/O.
- `item_writes.py`: `ItemCreate` / `ItemUpdate` and the one rule table a create and an
  update both walk.
- `query.py`: `ItemFilter` / `Sort`, their validation, and the filter and sort engines.
  `SORT_FIELDS` is read off `Sort`.
- `text.py`: the case and accent fold search and sort share. `timestamps.py`: canonical UTC
  timestamps and the household's local day. `location_paths.py`: the location path,
  derived from the location tree and never saved on an item.
- `serialization.py`: one serializer per entity, shared by the WebSocket API and the
  services so the two surfaces cannot answer with different shapes.
- `repository.py`: the in-memory indexed source of truth. `pagination.py` holds its
  cursors, and `load_report.py` what a load could not read.
- `storage.py`: HA `Store`, schema versioning, serialized writes, the persist helpers, and
  the refusal to read a store a newer schema wrote. `migrations.py` is forward-only and **idempotent**.
- `ws.py`: the primary API surface: CRUD, the four subscription topics, and `ws_guard`.
- `subscriptions.py`: the subscription registry and the fan-out that writes events on the
  wire. `events.py` holds one announce function per topic and is the only module that calls
  the broadcaster.
- `ops.py`: one function per write, shared by `ws.py` and `services.py`, and `commit` /
  `commit_batch`, the only path from a surface to the repository, the store and the event
  doors: run the op, persist, free orphaned files, announce. A surface answers after it.
- `services.py` / `services.yaml`: `haventory.*`. Read the registration comment before
  changing how a handler is bound.
- `sensor.py`: the promoted counts as entities on one HAventory device. Push only: a
  mutation's dispatcher signal and the instance's local midnight are what move a state.
- `media.py`: attachment bytes under `<config>/haventory/attachments/`, and the authenticated
  view that serves them. A file's kind is decided by its own leading bytes rather than by the
  type the browser declares, and every path is built from stored metadata and re-checked for
  containment before a read or an unlink. Pillow is optional; without it a thumbnail request
  serves the original.
- `todo_bridge.py`: the low-stock set mirrored onto an HA to-do list. Every trigger runs one
  converging pass against the persisted map of lines this integration wrote, so a restart, a
  dropped event and an import land on the same list. A list that refuses is a warning, never
  a rollback of the write that ran first.
- `repairs.py`: the fix flow behind the corrupt-store refusal. Home Assistant imports it when
  the user presses **Fix**, which is why nothing in the package imports it.
- `diagnostics.py`: the entry's downloadable dump. Aggregates only: no item or location
  bodies, and none of the household's own words.
- `stale_files.py`: `RETIRED_PATHS`, swept on setup because a manual install copies over the old files without deleting any.
- `logs.py`: `context_logger`, where every module's logger comes from.
- `import_export.py` (**identity is the id, never the name**), `calendar.py` /
  `calendar_projection.py`, `config_flow.py`, `const.py`, `exceptions.py`, and `brand/`
  (generated by `scripts/render_brand_assets.py`; never hand-edited). Areas come from HA's
  own registry, which `ws.py` reads directly.

### Frontend: `cards/haventory-card/`
Lit + TypeScript + Vite. `src/` holds the `haventory-card` container, the `hv-*` components
and `store/`. Builds into `custom_components/haventory/www/`, which is git-ignored and inside
the integration package, the only tree the Marketplace copies, and is served at `/haventory_static/`.
The build is three pieces: `haventory-card.js`, a small entry that every page loads and that
the two loaders reach on one identical versioned URL; `chunks/core-<hash>.js`, everything the
entry imports statically; and `chunks/runtime-<hash>.js`, the store, the catalogs and every
element, which downloads when the first card, panel or editor connects. No chunk may import
the entry, and setup deletes the chunks the build manifest does not name
(`stale_files.async_sweep_stale_chunks`). The same entry registers the icon set the backend's
`PANEL_ICON` names, which `tests/test_frontend_registration.py` pins across a language
boundary neither side can check alone. Details in `docs/frontend_architecture.md`.

### Blueprint: `blueprints/automation/haventory/`
The notifications blueprint users import from `main` by URL, so moving the file breaks their
re-import. `tests/integration/test_blueprint.py` runs it on Home Assistant's automation engine.

### Docs: link here, don't duplicate
`docs/` is what a user or contributor of the shipped integration needs: `installing.md`,
`automations.md`, `developing.md`, `backend_api_contract.md`, `data_shapes.md`,
`frontend_architecture.md`, `assets/` (the social preview and the README's screenshots).
`dev/` is the process, not the product: `ha_config_for_dev.yaml`, and the current
milestone's implementation plan, which that milestone's last PR deletes.
Nothing in `dev/` decides what to build. The issue tracker does, and a `dev/` document that
disagrees with an issue is stale.

## Running tests / lint / build

Backend at the repo root, frontend in `cards/haventory-card`. The gate, both halves, green
before every commit, is written out once in [`CONTRIBUTING.md`](CONTRIBUTING.md) → "The
gate", audit level included; its backend tests run on a real Home Assistant core.
[`docs/developing.md`](docs/developing.md) carries the bootstrap, the test layout and its
traps, the helper scripts and the live-update browser smoke.

**Under WSL, check `command -v node npm` before the frontend gate.** WSL appends the Windows
PATH, so a distro without its own Node resolves `npm` to `/mnt/c/Program Files/nodejs/`,
and that is the native-Windows build `CONTRIBUTING.md` → "Development setup" warns writes a
broken bundle. Install a Linux Node in the distro (a user-local one in `~/.local/bin` needs no
sudo) rather than running the gate through the Windows one.

## Conventions

- **Tests**: what to test and how much is [`CONTRIBUTING.md`](CONTRIBUTING.md) → "Tests
  earn their place". Both gate halves green before each commit.
- **The WebSocket contract lives in `docs/`**: an API change moves `ws.py`,
  `backend_api_contract.md` and `data_shapes.md` together.
- **The core invariants**: case-insensitive search, `location_path` derived from the tree
  (carried on items and the API, never saved), optimistic concurrency via the item `version`. [`CONTRIBUTING.md`](CONTRIBUTING.md) →
  "Conventions" states them, the derived path included.
- **Persistence**: every write is awaited where it is made. WS and service handlers save
  immediately, errors propagating as `storage_error`; shutdown and unload flush immediately.
  There is one persist path and no scheduled one.
- **Deleting or renaming a file inside `custom_components/haventory/`** means appending its
  old path to `RETIRED_PATHS` in the same PR: [`CONTRIBUTING.md`](CONTRIBUTING.md) →
  "Conventions" says what an upgrade does otherwise.
- **Logging**: take the module logger from `logs.context_logger(__name__)`, never
  `logging.getLogger` (`tests/test_logs.py` sweeps for it), and keep attaching
  context through `extra=`. It is folded into the message text because HA's formatter drops
  everything else. `%`-args are safe beside it. No `domain` field (the logger name carries
  it), and no reserved `LogRecord` keys: `item_name`, not `name`.
- **The card reuses its shared definitions**: before writing CSS or markup for a button, field,
  select, picker, chip, list row, count or dialog, find the one that exists. The role table
  above `base` in `cards/haventory-card/src/ui/tokens.ts` names the class for each control, and
  [`docs/frontend_architecture.md`](docs/frontend_architecture.md) → "Shared UI layer" lists the
  modules beside it. A component's own `css` only places things (grid, gap, width); it does not
  restate a control's height, padding, font, border or colour. Where nothing fits, add a named
  variant to the shared definition, or move the rule into `src/ui/` once a second component
  needs it. A comment saying "same as" another component marks a copy that should be shared.
  Helpers follow the same rule: search `src/ui/` and `src/store/` before writing one.
- **User-facing text is never a literal**: [`CONTRIBUTING.md`](CONTRIBUTING.md) →
  "Conventions" and "Adding a language" carry the rule and the shape.
- **Comments encode constraints, not history, and stay short**: a docstring is one summary
  line plus a short paragraph only where a constraint needs it, a comment a line or two. No
  rationale essays, no restating the code, no listing what a test already names. Everything
  written for this repository uses plain words rather than stock AI-review vocabulary, issues
  and PR bodies included. `CONTRIBUTING.md` → "Comments explain constraints, not history" is
  the rule in full.
- **Conventional Commits**; small, focused commits. Update `README.md` when behavior changes,
  and report out-of-scope findings under a "Follow-ups" note rather than fixing them.
- Naming: package and domain `haventory`, services `haventory.*`, built assets served at
  `/haventory_static/`, calendar entity `calendar.haventory`, pinned by `CALENDAR_UNIQUE_ID`,
  which is what a household's automations name, so it does not move.

## Scope decisions that stay true

[`README.md`](README.md) → "Design decisions" has the four, each with its reason. None is
reversed in a pull request.

## Where work is tracked

**GitHub issues**, filed with the templates in `.github/ISSUE_TEMPLATE/`. Milestones say
which release an issue is staged for, and there is no second tracker. The release that
matters is the first public one (public repository, Marketplace custom repository, catalog
submission), and it is **`1.0.0`** ([#278](https://github.com/chrreiter/HAventory/issues/278)),
cut once the owner has run the `0.x` releases on the household's own inventory and is
satisfied with it. Until then each `0.x` patch carries what that use turns up, each finding
filed as its own issue. What is left before the tag is the checklist in #278, and what is
left for the store listing is the one in
[#196](https://github.com/chrreiter/HAventory/issues/196).

**Features are frozen until that release.** A user-facing change is a fix to something the
household ran into: it is filed with the bug template and lands as `fix:`, never `feat:`.
Feature requests are staged after `1.0.0`. There is no formal validation program either:
the gate, everyday use and the short list of key features in #278 are what must hold.

**A finding earns an issue only when it can matter in the real world.** Purely academic
findings, and edge cases a typical install would not hit once in a hundred years, do not get
filed. A sentence in a PR's "Follow-ups" note is their ceiling. Closing an existing issue as
not-planned because it clears no real-world bar is a good outcome, not a failure.
