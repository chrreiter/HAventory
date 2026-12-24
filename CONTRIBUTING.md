# Contributing to HAventory

Thanks for your interest in HAventory. The project is a Home Assistant custom integration
(domain `haventory`) plus a Lit + TypeScript Lovelace card. Bug reports, feature requests,
docs and code are all welcome. Taking part means following the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to contribute

- **Report a bug** or **request a feature** through the
  [issue tracker](https://github.com/chrreiter/HAventory/issues). The forms ask for the
  details we need. New features wait until after `1.0.0` (see "Releases").
- **Ask a question or discuss an idea** in
  [Discussions](https://github.com/chrreiter/HAventory/discussions) or the
  [Home Assistant community](https://community.home-assistant.io/).
- **Send a pull request** (see below).

Found a security problem? Do not open an issue. [SECURITY.md](SECURITY.md) has the private
reporting route and says what to expect from a one-maintainer project.

## Development setup

[`docs/developing.md`](docs/developing.md#setup-linuxbash) has the bootstrap. The toolchain is
**Linux/bash only**; on Windows, work inside WSL2. That includes building the card: a build on a
native Windows host passes its tests and still writes a broken bundle. (This is about
developing. HAventory itself runs wherever Home Assistant does.)

Each platform floor is declared in one file, and tests hold every copy to it. Add a new copy to
the test or don't write it.

| Floor | Declared in | Checked by |
|---|---|---|
| Home Assistant | `hacs.json`, which the Marketplace enforces at install | `tests/test_min_ha_version.py` |
| Python | `pyproject.toml` (`requires-python`) | `tests/test_toolchain_pins.py` |
| Node | `cards/haventory-card/package.json` (`engines`) | `tests/test_toolchain_pins.py` |

**Raising the Home Assistant floor** depends on the APIs the integration uses, the Python those
releases need, and security: the floor must not be a release with an unpatched high or critical
advisory. Lower severities do not move it.

**The tests run on the floor**, which `requirements-integration.txt` pins; raising it moves both.
Newer releases are covered by two weekly workflows: `ha-latest` runs the integration tests and
`card-smoke` the card in a browser, each on the current release and on the beta. Start them by
hand when a pull request changes how HAventory talks to Home Assistant.

**A test fails when Home Assistant reports an outdated API.** For a custom integration it only
logs "Detected that custom integration 'haventory' …" with the release that removes the API, so
the tests turn that line into a failure. Move to the new API; the report names it.

## The gate

Run it before every commit. Both halves must be green.

```bash
# Backend
scripts/test.sh                # every backend test, on a real Home Assistant core
uv run ruff check .
uv run ruff format --check .
uv run pre-commit run --all-files   # adds spelling, YAML, whitespace and the workflow files
scripts/typecheck.sh           # mypy against that same Home Assistant

# Frontend (in cards/haventory-card)
npm audit --audit-level=moderate
npx prettier --check .       # `npm run format` writes the fix
npx eslint .
npm run typecheck
npx vitest run
npm run build
```

`scripts/ci_local.sh` runs all of it, with coverage. Both scripts pass their arguments on, so
`scripts/test.sh tests/test_media.py -x` works, and `-n 4` uses four workers. The audit is there
because Dependabot's alerts leave out development packages. Fix what the type check finds; a
`type: ignore` carries its reason on the same line.

## Conventions

- **Conventional Commits** for commit messages and pull request titles.
- **An API change** updates `ws.py`, `docs/backend_api_contract.md` and `docs/data_shapes.md`
  together.
- **Three invariants.** Search ignores case. `location_path` is derived from the location tree
  and never saved, so renaming a location leaves an item's `version` alone. Writes are checked
  against the item's `version`.
- **The card renders no `ha-*` element**
  ([why](docs/frontend_architecture.md#the-home-assistant-contact-surface)).
- **Deleting or renaming a file inside `custom_components/haventory/`?** Add its old path to
  `RETIRED_PATHS` in `stale_files.py`. A manual install copies over the old files and removes
  none, so setup has to.
- **User-facing text is never a literal.** The card reads it through `t()` and `tn()`, the
  integration through `strings.json` and `translations/`. See "Adding a language".
- **Logging** goes through `logs.context_logger(__name__)`, with context in `extra=`. Home
  Assistant's formatter would drop it, so the logger folds it into the message. Use `item_name`,
  not the reserved `name`, and no `domain`.
- **`docs/` is for users and contributors, `dev/` for the process.** Work is tracked in GitHub
  issues only. A plan in `dev/` is deleted by the pull request that ships it.
- Update `README.md` when behaviour changes, and list findings outside the pull request's scope
  under "Follow-ups" instead of fixing them there.

### Tests earn their place

Every feature or fix ships with tests: the normal case, plus the error a user could run into. A
test must be able to fail for a reason a user would notice: a wrong answer, a lost write, a
screen that does not update. An edge case that can lose data always gets one.

- Extend a table before adding a function, and a function before a file.
- Cover a fix once, where its behaviour shows, not in every layer it crosses.
- No tests of housekeeping (badges, artwork, CI wiring) unless a release breaks without it.
- Deleting a test that no longer earns its place is welcome. The pull request says which and why.

[`docs/developing.md`](docs/developing.md#testing) says where a test goes and which helpers to
use.

### Comments explain constraints, not history

A comment says what the code cannot: a browser quirk, an API contract, a required order. One
line or two, in the present tense. A docstring is one summary line, plus a short paragraph only
where a constraint needs it.

- No development history, no restating the code, and nothing a reader of this repository cannot
  open. Longer reasoning belongs in the pull request.
- A wrong comment is worse than none: the names in it must still exist.
- No `TODO` or `FIXME`. File an issue.
- Plain words, in issues, pull requests and docs too. No stock AI-review vocabulary such as
  "load-bearing" or "blast radius"; name what would break.

## Adding a language

HAventory ships English and German. A new language is two files and one line.

**The card.** Copy `cards/haventory-card/src/i18n/de.ts` to `<tag>.ts` (a lower-case BCP-47 tag
such as `fr` or `pt-br`), translate the values, and register it:

```ts
// cards/haventory-card/src/i18n/index.ts
import { fr } from './fr';
export const DICTIONARIES: Readonly<Record<string, Dictionary>> = { en, de, fr };
```

Type it `Dictionary` while it is incomplete, and missing keys show in English. Type it
`CompleteDictionary`, as `de.ts` is, once it is complete. For a counted string, write the plural
categories the language uses; `.other` covers the rest. `catalog.test.ts` checks the keys and
placeholders, and wants the language in its `ELLIPSIS_SPACED` table.

**The integration.** Copy `custom_components/haventory/translations/en.json` to `<tag>.json` and
translate the values, keeping every key and `{placeholder}`. Home Assistant finds it by name.

**Then** add the language to the README, run the gate, and read the config flow, the options, the
card and the sidebar page with your Home Assistant profile set to it. Where Home Assistant
already has a word for something, use its word. A test assertion the spell check trips over takes
a `// codespell:ignore` on the same line.

## Pull request process

1. Fork and branch from `main`.
2. Make focused commits and keep the PR scoped to one change.
3. Make sure both gate halves are green and add or adjust tests.
4. Open the PR: fill in the template, use a Conventional Commit title, and link any issues it
   closes (`Closes #123`). CODEOWNERS review is requested automatically.
5. A maintainer reviews. A ruleset protects `main`: merging needs a pull request and green
   CI, CodeQL, dependency-review and PR-title checks.

## Releases

[release-please](https://github.com/googleapis/release-please) does them. Nobody edits a version
by hand.

1. Commits land on `main`, and release-please keeps a `chore(main): release <version>` pull
   request up to date with the changelog and every version file.
2. Merging it tags the release and drafts it on GitHub. The same workflow run builds the card,
   zips the integration, checks the zip with `scripts/check_release_zip.py`, attaches it and
   publishes last, so a release never appears without its files. A published release is
   immutable: its tag and its files stay as they are, and a mistake is fixed by the next one.

| Commit | While `0.x` | From `1.0.0` |
|---|---|---|
| `fix:` | patch | patch |
| `feat:` | minor | minor |
| `feat!:` or `BREAKING CHANGE:` | minor | major |
| `chore:`, `docs:`, `test:`, `ci:`, `refactor:` | no release | no release |

**Features are frozen until `1.0.0`.** Until then a user-facing change is a fix to something that
came up in everyday use, and lands as `fix:`.

To choose the version yourself, put a `Release-As: 1.2.3` footer on a commit that changes a file.
Not the config's `release-as` key: it stays set for every later release.

`scripts/check_version_consistency.py` compares the seven files that carry the version. CI
checks them on the release pull request, because release-please only warns when it fails to
rewrite one.

**If the run fails after tagging**, the draft stays a draft, and running it again does not help.
Finish it by hand from a checkout of the tag:

```bash
(cd cards/haventory-card && npm ci && npm run build)
rm -f haventory.zip  # `zip -r` updates an existing archive; stale entries would ship
(cd custom_components/haventory && zip -r ../../haventory.zip . -x '*__pycache__*')
uv run python scripts/check_release_zip.py haventory.zip
gh release upload vX.Y.Z haventory.zip --clobber
gh release edit vX.Y.Z --draft=false
```
