---
name: run-haventory
description: Run, deploy, drive, and screenshot HAventory against the local dev Home Assistant (Docker). Use when asked to start/run the integration, deploy the integration or card into HA, poke the WebSocket API, verify a change in the real running app, or take a screenshot of the Lovelace card or the sidebar panel.
---

Running HAventory means a real Home Assistant in Docker (container `home-assistant`,
`http://localhost:8123`) with the integration and the built card deployed into it. The scripts in
this folder drive it, the backend over the WebSocket API and the card in a real browser.

Paths are relative to the repo root and commands are Linux/bash. **Each script's header lists its
flags**; read it instead of guessing. This file says which script to use, and what they cannot
tell you.

## Prerequisites

- The container is running (`docker ps`). It was onboarded once by hand in a browser.
- `uv` (it brings Python 3.14) and a Node the card's `engines` allows.
- A `.env` in the checkout you are standing in, with `HA_BASE_URL` and `HA_TOKEN`. For a new token:
  user profile → Security → Long-lived access tokens. Every script prints the instance it talks to
  before it acts; `docs/developing.md` → "Which instance a helper talks to" has the rule.
- For the browser scripts, once:

  ```bash
  cd .claude/skills/run-haventory && npm install --no-audit --no-fund && npx playwright install chromium
  ```

## Deploy the working tree

```bash
bash scripts/reload_addon.sh --container home-assistant --sleep 30 --tail-logs
```

It builds the card, copies the integration, restarts Home Assistant (about 30 s) and creates the
config entry. Success ends with `{"ok": true, "version": {...}}`. It **replaces the container's
`configuration.yaml`** with `dev/ha_config_for_dev.yaml`, so use it only on a dev container.

Then open a fresh browser context or hard-reload (Ctrl+Shift+R): a rebuild of the same version is
not reliably picked up. To check that the server has the new bytes, compare these two:

```bash
sha256sum custom_components/haventory/www/haventory-card.js
curl -s --compressed "$HA_BASE_URL/haventory_static/haventory-card.js" | sha256sum
```

### Start over with an empty HAventory

Remove the config entry first, or the integration writes its store back on shutdown:

```bash
set -a; . ./.env; set +a
ENTRY=$(curl -s -H "Authorization: Bearer $HA_TOKEN" "$HA_BASE_URL/api/config/config_entries/entry" \
  | python3 -c 'import json,sys; print(next(e["entry_id"] for e in json.load(sys.stdin) if e["domain"]=="haventory"))')
curl -s -X DELETE -H "Authorization: Bearer $HA_TOKEN" "$HA_BASE_URL/api/config/config_entries/entry/$ENTRY"
docker exec home-assistant sh -lc \
  'rm -f /config/.storage/haventory_store*; rm -rf /config/custom_components/haventory'
```

Deploy again afterwards. Dashboards survive this.

## Talk to the backend

```bash
D=.claude/skills/run-haventory/driver.py
uv run python $D status                                    # version, health, counts
uv run python $D send '{"type":"haventory/stats"}'         # any commands, on one connection
uv run python $D watch items stats --timeout 60            # print events as they arrive
uv run python $D smoke                                     # create, search, conflict, delete; cleans up
```

`docs/backend_api_contract.md` has the commands. To fill an instance, send one
`haventory/import/execute` instead of a call per row.

## Look at the card

From `.claude/skills/run-haventory`:

```bash
node screenshot.mjs                                              # the card on its dashboard
node screenshot.mjs --search sponges --out search.png
node screenshot.mjs --mobile --dark                              # iPhone 15, dark theme
node screenshot.mjs --path /haventory --element haventory-panel  # the sidebar page
node screenshot.mjs --mobile --tap 'haventory-card [data-testid="add-item"]' --wait 800 \
  --swipe 'down@hv-item-editor'                                  # actions run in this order

node probe.mjs --eval 'deepQuery("hv-list").getBoundingClientRect().toJSON()'   # numbers, as JSON
node probe.mjs --viewport 900x800 --locale de-DE --eval 'deepQuery(".appbar").clientWidth'
```

- The sidebar page is a different element from the card, so it needs `--path` and `--element`
  together.
- `--swipe` names the finger's direction: `up` scrolls down. The list scrolls in `hv-list`.
- This is Chromium. Safe areas, momentum and iOS Safari need a real phone, which reaches the
  container at `http://<host LAN IP>:8123`.

### Where the card lives

The scripts look for the card on the instance's dashboards; `node card_views.mjs` prints what they
find. They tell two kinds of view apart, because the card picks its layout from its own width:

- `wide`: a panel view, the only place the desktop layout appears.
- `column`: any other view, where the card is laid out as on a phone.

`--dashboard <title or url>` picks one of several dashboards and `--path` names the view outright.

If it prints `0 view(s)`, put the card back, with the sections view first:

```bash
uv run python .claude/skills/run-haventory/driver.py send \
 '{"type":"lovelace/dashboards/create","url_path":"dashboard-dev","title":"Dev","mode":"storage","show_in_sidebar":true,"require_admin":false,"icon":"mdi:flask"}' \
 '{"type":"lovelace/config/save","url_path":"dashboard-dev","config":{"views":[
    {"title":"view 0","type":"sections","sections":[{"type":"grid","cards":[{"type":"custom:haventory-card"}]}]},
    {"title":"wide","path":"wide","type":"panel","cards":[{"type":"custom:haventory-card"}]}]}}'
```

If the URL is already in use, send only the second command.

## Check a change

Each of these passes or says why not. "Writes" means it changes the instance.

| Script | What it proves | Writes |
|---|---|---|
| `visual_pass.mjs --out before` | Every surface of the card and the sidebar page still opens, wide and narrow. Run it before and after a change and compare the folders. `--engine webkit` is the nearest thing to an iPhone here | no |
| `two_tab.mjs` | A change made elsewhere shows in every open tab. When it fails, add `--ws` to see whether only the service path is broken | one item, deleted again |
| `reload_probe.mjs` | The card, page and sidebar entry survive a reload and an options change | options and one item, put back |
| `import_policies.mjs` | The import sheet describes what the backend would do, for each conflict policy | no |
| `drive_import.mjs <file>` | The import sheet with a document of your own | only with `--apply`, which has no undo |
| `shot_options.mjs`, `shot_config_flow.mjs` | Pictures of the options and setup dialogs | `--submit` creates the entry |
| `log_sweep.py --since 30m` | The log holds no error it should not. **Run it after every online check**: the tests can pass while a running instance throws | no |
| `lifecycle_probe.py all --yes` | Restart, downgrade, and removing and adding the entry | **restarts the container and edits `.storage`**; disposable instance only |

`node --test` in this folder tests the scripts' own logic. The gate and the stress runs are the
`test-haventory` skill.

### Another language

The dialogs follow the Home Assistant profile. Set it, look, and put it back; `null` means nobody
chose one:

```bash
D=.claude/skills/run-haventory/driver.py
uv run python $D send '{"type":"frontend/set_user_data","key":"language","value":{"language":"de"}}'
uv run python $D send '{"type":"frontend/set_user_data","key":"language","value":null}'
```

`--locale` only decides while the profile has no language. The setup dialog opens only when no
entry exists. Removing the entry keeps the inventory but **drops the options**, so note them first.

### Retake the README screenshots

`demo_inventory.py` fills an **empty** HAventory with an invented household and refuses any other.
Use a throwaway container with the card on a panel view, never one with real items.

```bash
.venv-integration/bin/python .claude/skills/run-haventory/demo_inventory.py   # needs Pillow
cd .claude/skills/run-haventory && node readme_shots.mjs
```

## Gotchas

- **An unknown view path is not a 404.** Home Assistant shows the first view, so a wrong path
  photographs a healthy card in the other layout.
- **The service worker reloads a fresh page after 30 to 90 s**, which looks like a crash. The
  scripts block it; do the same in a new one.
- **A page where every selector times out is often the login page.** `login.mjs` signs in with the
  token and tells the two apart.
- **Playwright's selectors go through shadow roots, `innerText()` does not.** Read
  `el.shadowRoot.textContent`.
- **`fill()` takes minutes on a large document.** Set `value` and dispatch `input`.
- **`--full` draws a phone sheet wrongly** on a page that scrolls. Use a normal capture.
- **Dark mode has two switches**, Home Assistant's theme and the browser's colour scheme. Check all
  four combinations.
- **`.storage` files lag the running instance by about 15 s.** Ask the API instead.
- **Error code `conflict` means an old `expected_version`.** Read the item again and retry.

## Troubleshooting

- **Redirected to the login page:** the token in `.env` has expired.
- **Connection error:** Home Assistant is down or still starting. Wait 30 s, then read
  `docker logs home-assistant --since 2m`.
- **The card scripts time out but the sidebar page works:** the dashboard is gone; see "Where the
  card lives".
