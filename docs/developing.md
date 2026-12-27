# Developing HAventory

How to set up, test and find your way around the code.
[CONTRIBUTING.md](../CONTRIBUTING.md) has the rules: the gate that runs before every commit, the
conventions, pull requests and releases.

## Setup (Linux/bash)

You need [uv](https://docs.astral.sh/uv/), git, and a Node inside the range `engines` names in
`cards/haventory-card/package.json`. uv fetches Python by itself. On Windows, work inside WSL2,
and check that `command -v node` does not answer with a Windows path.

```bash
# One-shot bootstrap: uv env + card deps + pre-commit hooks
scripts/setup.sh

# ...or by hand:
uv sync                                   # .venv from pyproject.toml + uv.lock
(cd cards/haventory-card && npm ci)       # card deps from the committed lockfile
uv run pre-commit install                 # optional: ruff, codespell and the card's checks on commit
```

There are two Python environments. `.venv` holds the tools (ruff, mypy, pre-commit), locked by
`uv.lock`; run them with `uv run`. `.venv-integration` holds the Home Assistant that
`requirements-integration.txt` pins; the test and type-check scripts build it on first use, which
needs network access.

## Testing

[The gate](../CONTRIBUTING.md#the-gate) has the commands. The backend tests run on a real Home
Assistant core, through Home Assistant's own
[`pytest-homeassistant`](https://github.com/home-assistant/core/tree/dev/packages/pytest-homeassistant).

- `tests/integration/` drives the integration through a real `hass`, one file per subject. The
  fixtures in its `conftest.py` are factories (`setup_entry`, `ws_connect`, `call_service`,
  `fail_next_save`, `add_areas`), so a test prepares storage first and then asks for the step.
- `tests/` holds what needs no `hass`. File names are unique across both folders, or pytest
  refuses to run. `tests/conftest.py` checks the indexes of every repository a test built, and
  that Home Assistant reported no outdated use of its API.
- Card tests are described in
  [`frontend_architecture.md`](frontend_architecture.md#testing).

**Build the card first** (`npm run build`), or `tests/integration/test_frontend.py` skips half its
cases. The tests need Linux, because Home Assistant does.

Coverage: `scripts/ci_local.sh` writes `htmlcov/index.html`, and `npx vitest run --coverage`
writes `cards/haventory-card/coverage/`.

**Speed** is measured on a running instance, with the `test-haventory` skill's `stress.py`. Every
write saves the whole store, so a create gets slower as the store grows: about 2.5 ms when empty,
9.5 ms at 1 000 items, 17 ms at 2 000 and 43 ms at 5 000. A batch or an import saves once.

### Browser smoke (opt-in)

`cards/haventory-card/e2e/live-updates.smoke.mjs` opens the real card in Chromium, changes an item
over a second connection and checks that the card shows it without listing again. Then it opens the
sidebar page and adds an item there. A mock cannot prove either. The card must be on a dashboard.

```bash
export RUN_ONLINE=1
export HA_BASE_URL=http://localhost:8123
export HA_TOKEN=<your-long-lived-token>
cd cards/haventory-card
npx playwright install chromium   # one-time; playwright itself is a dev dependency
npm run test:e2e                  # skips cleanly when RUN_ONLINE is unset
```

### Release test

The `release-test` skill starts a throwaway Home Assistant and runs every action and every known
misuse on it, in Chromium, Firefox and WebKit. Its `coverage.mjs` names each control, command and
action that no step uses.

## Backend architecture

**A write, end to end.** A WebSocket command (`ws.py`) or a service (`services.py`) checks its
frame and calls `ops.commit`. That runs the one function in `ops.py` for this write, and then
always in this order:

1. **Save.** Every write is awaited, one at a time. A failure undoes the change and reaches the
   client as `storage_error`. No save is ever scheduled for later.
2. **Announce.** `events.py` tells every listener: the WebSocket topics, the Home Assistant bus,
   the low-stock list, the sensors and the calendar. Nothing else broadcasts.
3. **Answer**, in the shape `serialization.py` gives both surfaces.

**The store** is one JSON document, written whole each time, which is why text and lists have caps
([`data_shapes.md`](data_shapes.md) → "Input caps"). A store from a newer version is refused and
left as it is, so a downgrade cannot damage it.

### Modules

In `custom_components/haventory/`. Each file's docstring states its own constraints.

| Module | What it does |
|---|---|
| `__init__.py`, `runtime.py` | Setup and teardown; the runtime object and its two lookups |
| `ws.py`, `services.py` | The two write surfaces. `ws.py` is the primary one, with four subscription topics |
| `ops.py` | One function per write, and `commit`, the only way from a surface to the repository |
| `events.py`, `subscriptions.py` | What is announced; who receives it |
| `serialization.py` | One serializer per entity, for both surfaces |
| `repository.py` | The inventory in memory: every write and what it refuses |
| `inventory_index.py`, `repository_reads.py`, `repository_load.py` | Its parts: the records and their indexes, the reads, reading a stored payload |
| `pagination.py`, `load_report.py` | Cursors; what a load could not read |
| `models.py`, `item_functions.py` | The stored shapes; check-outs, inspections and reminders. No I/O |
| `validation.py`, `item_writes.py`, `query.py` | Field checks and caps; create and update rules; filters and sorting |
| `text.py`, `timestamps.py`, `location_paths.py` | Case folding, dates, and the path derived from the tree |
| `storage.py`, `migrations.py` | Home Assistant's `Store` and the save path; migrations go forward only and can run twice |
| `media.py` | Attachment files and the view that serves them. The type comes from the file's own bytes |
| `import_export.py` | The backup document, and planning what an import would change. An item is recognised by its id, never its name |
| `import_validation.py`, `import_warnings.py` | Reading a document and collecting what is wrong with it; the same-name warnings |
| `sensor.py`, `calendar.py`, `calendar_projection.py` | Entities, redrawn on a write and at local midnight |
| `todo_bridge.py` | Low-stock items on a to-do list. It never undoes the write that ran first |
| `config_flow.py`, `repair_issues.py`, `repairs.py`, `diagnostics.py` | Setup and options, repair issues, their fix (which Home Assistant imports by name), the diagnostics file |
| `frontend_registration.py`, `stale_files.py` | The card's URL, resource and sidebar page; files an upgrade must delete |
| `const.py`, `exceptions.py`, `logs.py` | Constants, errors, the logger every module uses |
| `brand/`, `www/` | Generated: icons from `scripts/render_brand_assets.py`, the built card |

The calendar entity's `unique_id` never changes, since automations name the entity.

### Changing the WebSocket API

1. Add the command in `ws.py`: a write to the table `_WRITES`, with its op of the same name in
   `ops.py`; anything else as a handler under `@_command`. A service also needs `services.py`,
   `services.yaml`, `strings.json` and every `translations/<tag>.json`.
2. Update [`backend_api_contract.md`](backend_api_contract.md) and
   [`data_shapes.md`](data_shapes.md) in the same pull request. `tests/test_docs_contract.py`
   checks the lists that name code.
3. Test it in `tests/integration/` over `ws_connect`, the way the card sends it.
4. If the card calls it, add it to `WSClient` (`src/store/ws.ts`) and to `makeMockHass`
   (`src/test.utils.ts`).

Most schema fields are typed `object`, so that HAventory and not Home Assistant names the bad
field.

## Frontend

[`frontend_architecture.md`](frontend_architecture.md) explains the card. The build goes to
`custom_components/haventory/www/`, which git ignores and the Marketplace installs with the rest
of the package.

**After deploying your own build, hard-reload the page** (Ctrl+Shift+R). A release changes the
version in the card's URL and is always picked up; a rebuild of the same version is not. Browsers
get the `.br` copy beside each `.js`, so editing a deployed `.js` by hand changes nothing.

## CI and repository automation

- **`ci.yml`** runs the gate, actionlint, hassfest and the HACS checks on every pull request, and
  monthly because the last two follow upstream.
- **`ha-latest`** runs the integration tests on Home Assistant's `stable` and `beta`, and
  **`card-smoke`** runs the browser smoke on both and on the declared minimum. Both run weekly, so
  that one run falls into each beta week, and open or close one issue instead of blocking a pull
  request. `card-smoke` also checks that the phone apps' source still saves an export by its name.
  GitHub stops scheduled runs after 60 days without activity in the repository; the *Actions* tab
  turns them on again.
- **Actions from third parties are pinned to a commit**, because a tag can be moved.
- **Dependabot** opens one pull request a month per toolchain. ruff has one pin, in
  `pyproject.toml`, which the pre-commit hook runs too. It leaves Home Assistant and the
  frontend pinned with it alone; those are raised by hand.
- **`main` is protected** by `.github/rulesets/main.json`. Its check names must match the job
  names in the workflows.
- **The social preview** is `docs/assets/social-preview.png`, rendered from the `.html` beside it.
  It shows two of the README screenshots, so render it again when those are retaken. GitHub has no
  API for it; upload it under *Settings → General*.

## Helper scripts

| Script | What it does |
|---|---|
| `setup.sh` | the bootstrap; `--ci` skips the pre-commit hooks |
| `ci_local.sh`, `test.sh`, `typecheck.sh` | the whole gate, the backend tests, mypy |
| `reload_addon.sh` | deploys the working tree into a Home Assistant dev container, replacing its `configuration.yaml` |
| `ws_init_haventory.py` | creates the config entry on a running instance |
| `ci_provision_ha.py` | onboards a fresh Home Assistant; `card-smoke` uses it |
| `probe_attachments.py`, `probe_fixtures.py` | check photos and files on a live instance, reading the bytes on its disk; the header has the setup |
| `render_brand_assets.py`, `brand_wordmark.py` | draw the images in `brand/` |
| `check_companion_apps.sh` | reads the source of the Android and iOS apps: do they still save an export under its name? |
| `check_version_consistency.py`, `check_release_zip.py` | the release checks |

The `run-haventory` skill has the drivers for the WebSocket API and for the card in a real
browser.

### Which instance a helper talks to

Every Python helper reads `HA_BASE_URL` and `HA_TOKEN` from the `.env` in its own checkout, and
that file **wins over an exported variable**. `HAVENTORY_IGNORE_ENV_FILE=1` turns that off for one
run. Each helper first prints the address, where it came from, and how many items the store holds,
so a run against the wrong inventory shows in the first line.
