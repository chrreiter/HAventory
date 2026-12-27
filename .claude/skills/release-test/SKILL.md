---
name: release-test
description: Test HAventory before a release. Runs every action and every known misuse on the sidebar page, two dashboard cards and a phone, in Chromium, Firefox and WebKit, against a throwaway Home Assistant in Docker. Use when asked for a release test, a systematic or full test, a test in all browsers, or whether a build is fit to release. Also use after adding or changing a control, a WebSocket command or an action, to add its step here.
---

A release test answers one question: can this build go into somebody's home? It drives the real card in
three browser engines and finds what unit tests cannot: presses that land on the wrong thing, forms that lose
their text, two people editing at once, a phone that sleeps.

The commit gate comes first (`CONTRIBUTING.md` → "The gate"). All commands below run from this folder.

## Run it

```bash
./instance.sh up      # a blank Home Assistant on port 8130 with the working tree and a demo household
./instance.sh all     # everything, in order; about 25 minutes, so run it in the background
./instance.sh down    # remove the container and its volume
```

It needs Docker, `uv` and Node, and the `run-haventory` skill's `npm install`. It never touches the
`home-assistant` dev container.

**One engine at a time, and no gate or other heavy job beside it.** Three browsers next to two Home Assistants
use more memory than a small WSL machine has. `instance.sh` refuses a second browser and caps its memory, so a run
that grows too large ends itself.

While working on one thing, run one part:

```bash
./instance.sh deploy                                       # the working tree again, after a change
./instance.sh node server.mjs                              # the API and Home Assistant's side
BROWSER=firefox ./instance.sh browser actions.mjs          # one engine
BROWSER=webkit ./instance.sh browser misuse.mjs two people # only the checks whose name has these words
BROWSER=chromium ./instance.sh browser monkey.mjs 50 1000  # much the same random presses: the seed of its `page` line
```

| File | What it does |
|---|---|
| `actions.mjs` | Every action through the real controls, and what the server stored afterwards |
| `misuse.mjs` | Bad input, double presses, leaving too early, lost connections, two people at once; `restart` keeps a form open while Home Assistant restarts |
| `server.mjs` | Every command and action, permissions, sensors, calendar, shopping list, blueprints |
| `monkey.mjs` | Random presses and typing. It renames and deletes things, so it runs last; `down` and `up` before the next run |
| `coverage.mjs` | Compares what the runs used with the controls, commands and actions in the source |
| `lib.mjs` | The page helpers, the API client and the check runner |

`all` also runs the sibling skills' harnesses: the visual pass, reload, import policies, stress, lifecycle
and the log sweep.

## Keep it complete

**A new control, command or action gets its step in the same pull request.** `coverage.mjs` fails and names what no
step used. A control that cannot be pressed in a browser goes into its `EXEMPT` list with the reason.

A bug that got past this test gets a check that fails without the fix.

Writing a check:

- `check(name, surfaces, async (ui, N) => …)` gets a fresh page per surface. Name everything you make with the prefix
  `N`; it is removed afterwards.
- Other checks run beside yours. What is shared by all (statuses, categories, a whole backup) goes inside `inTurn`.
- Ask the server what was stored. A toast or a closed form proves nothing.
- Press with the mouse at a human pace where timing matters. `element.click()` skips focus and blur, where the bugs are.

## Judge a failure

Repeat the check alone first, then in another engine. Most failures of a changed script are the script's own:
it pressed before the page had moved, or expected news that arrived sooner.

A real one earns a fix when it can matter in a normal home (`CLAUDE.md` → "Issues and releases"). Otherwise it is a line
in the report.

These look like findings and are not:

- Home Assistant changes the address before it changes the page. Going back at once shows the old form, which never left.
- Two people change the same field and both save: the later one wins if the first change had already arrived. The
  question only comes while the news is still on its way.
- "Reconnect" pressed while still offline leaves one line in Home Assistant's log.
- A quantity of more than 19 digits is refused with the message about storage.
- Importing a backup brings back a status that was deleted after the export.

## What it cannot see

- Look at the pictures in `out/visual`. The visual pass only checks that each surface opened.
- WebKit here is not an iPhone: the keyboard, the safe areas and momentum scrolling need a real one.
- The phone apps save a download themselves. A stub stands in for the Android app, and `./instance.sh apps` reads
  both apps' source. On a real phone, look at the name **Export backup** saves under.
- Installing through HACS, and updating from the last release with a real household.

## Report

Per engine: passed and failed. Each finding with what the person does, what happens and how likely it is at
home. What was fixed, with its pull request. What was not tested. Then a clear yes or no.
