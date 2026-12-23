---
name: test-haventory
description: Run every HAventory test surface: the commit gate (pytest/ruff/mypy on a real Home Assistant core, and the card's: eslint/vitest/tsc/build), the adversarial online stress regimen (fuzz/bulk/races/restart), and the live-update browser smoke. Use when asked to test HAventory, run the gate, lint/typecheck, or smoke / stress / load / fuzz / break-it test the running app.
---

HAventory has two kinds of checks here. The **commit gate** needs no running instance. The **online
checks** use the real Home Assistant in Docker (container `home-assistant`,
`http://localhost:8123`): the stress runs in `stress.py`, and a browser check of the live updates.
Every action and every known misuse in all browsers is the `release-test` skill.

Paths are relative to the repo root and commands are Linux/bash.

## The commit gate

[`CONTRIBUTING.md`](../../../CONTRIBUTING.md#the-gate) has both halves and `scripts/ci_local.sh` runs
them. Build the card first (`npm run build` in `cards/haventory-card`), or the tests that read the
bundle skip. Report the counts of each half and name every skipped test.

`docs/developing.md` → "Testing" says how the tests are laid out.

## Before an online check

These checks test **what the container runs**, not the working tree. Deploy first, as the
`run-haventory` skill describes; its prerequisites, the `.env` among them, are the same.

## Stress runs

```bash
RUN="uv run python .claude/skills/test-haventory/stress.py"
$RUN baseline
$RUN fuzz
$RUN cleanup
```

| Command | What it does |
|---|---|
| `baseline` | Prints the version and the counts. Run it first: it proves the deployed code loaded |
| `fuzz` | Sends malformed input; each is refused with a typed error and nothing changes |
| `bulkfuzz` | The same for batches: refused whole, refused per operation, a repeated `op_id` |
| `subteardown` | Both ways to unsubscribe end the subscription |
| `statsprobe` | Every write announces the new counts once |
| `races` | Several writers at once: versions, renames and amounts stay right |
| `bulk [N]` | Creates and deletes up to N items and prints how long a write takes; minutes on a large store |
| `hammer [SECS]` | Mixed writes in the background, to watch the card under load |
| `restart` | **Restarts the container** under load and compares the store on disk with the API. Last |
| `cleanup` | Deletes everything whose name starts with `stress_test_` |

Run one at a time. Each names the instance and its item count before it writes, and does not ask:

```
[target] HA_BASE_URL=http://localhost:8123 (from /repo/.env)
[target] store: items_total=1087 locations_total=89
```

A count you did not expect means the wrong instance. `HAVENTORY_IGNORE_ENV_FILE=1` makes the exported
`HA_BASE_URL` win over the `.env`, and `HA_CONTAINER` names another container for `restart`.

Two results look like faults and are none: `bulkfuzz` has a batch with one `op_id` three times refused
whole, and `bulk` gets slower as the store grows, because every write saves all of it
(`docs/developing.md` → "Testing" has the times to compare with).

**Finish with the log.** The tests can pass while the running instance throws:

```bash
uv run python .claude/skills/run-haventory/log_sweep.py --since 30m
```

## Live updates in the browser

`docs/developing.md` → "Live-update browser smoke" has the commands. It creates, renames and deletes an
item over a second connection and fails if the card misses one or logs an error. New checks look for the
item's name; the amount shows only while its column is on.

## When something fails to start

- `Cannot find module '@rolldown/binding-…'`: run `npm ci` in `cards/haventory-card`.
- The project's `.venv` is broken: `uv run --isolated …` builds a throwaway one.
- `cannot read the store at …`: wrong instance, or HAventory is not loaded there.
- The browser lands on `/auth/authorize`: `HA_TOKEN` is missing or expired.
- `pre-commit` is not found on commit: `uv tool install pre-commit`.
