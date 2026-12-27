# CLAUDE.md

HAventory is a Home Assistant custom integration (domain `haventory`) for household inventory,
with a Lovelace card. Everything is local: one instance, one Home Assistant `Store`, no external
services.

This file names no version numbers. Each is declared in one file that a test defends.

## Where to look

- [`docs/developing.md`](docs/developing.md): setup, tests, the path of a write, **the module map**
  and the helper scripts.
- [`docs/frontend_architecture.md`](docs/frontend_architecture.md): the card, its components and
  the rules they keep.
- [`docs/backend_api_contract.md`](docs/backend_api_contract.md) and
  [`docs/data_shapes.md`](docs/data_shapes.md): the API and the stored shapes.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): the gate, the conventions, languages and releases.
- [`README.md`](README.md) → "Design decisions": four decisions no pull request reverses.

Link to these instead of repeating them.

## Rules

- **Run the gate before every commit**, both halves
  ([`CONTRIBUTING.md`](CONTRIBUTING.md#the-gate)). Under WSL, check `command -v node npm` first: a
  path under `/mnt/c/` is the Windows Node, which writes a broken bundle.
- **Never edit a version by hand.** release-please does it.
- **A floor or a pin has one home.** Home Assistant is in `hacs.json`, Python in `pyproject.toml`,
  Node in the card's `package.json`. A copy goes into `tests/test_min_ha_version.py` or
  `tests/test_toolchain_pins.py`, or is not written. The source uses `except A, B:` without
  parentheses (PEP 758), which is correct for this Python.
- **An API change** moves `ws.py`, `backend_api_contract.md` and `data_shapes.md` together.
- **A new control, command or action** gets its step in the `release-test` skill, in the same pull
  request.
- **Every write goes through `ops.commit`** and is awaited there. No save is scheduled for later.
- **Deleting or renaming a file in `custom_components/haventory/`** adds its old path to
  `RETIRED_PATHS`.
- **`brand/` and `www/` are generated.** Never edit them.
- **The notifications blueprint** in `blueprints/automation/haventory/` stays where it is: users
  import it from `main` by URL.
- **Reuse the card's shared definitions.** Before writing CSS, markup or a helper, look at the role
  table above `base` in `cards/haventory-card/src/ui/tokens.ts` and at "Shared UI layer" in the
  architecture document. A component's own CSS only places things. If nothing fits, add a named
  variant to the shared definition.
- **User-facing text goes through the catalogs**, English and German together.
- **Loggers** come from `logs.context_logger(__name__)`, with context in `extra=`.
- **Comments and docs are short and in plain words.** They state constraints, not history. Say a
  thing once, in the document it belongs to.
- **Conventional Commits**, small and focused. Findings outside the task go under "Follow-ups".

## Issues and releases

Work is tracked in GitHub issues; milestones say which release an issue is for. The
Marketplace listing ([hacs/default#17380](https://github.com/hacs/default/pull/17380)) comes
first. Once it is confirmed, the first public release follows: `1.0.0`
([#278](https://github.com/chrreiter/HAventory/issues/278)). The owner cuts both.

**Features are frozen until then.** A user-facing change fixes something the household ran into,
uses the bug template and lands as `fix:`.

**A finding earns an issue only when it can matter in a normal home.** Anything rarer gets at most
a line under "Follow-ups". Closing an issue as not planned for that reason is a good outcome.
