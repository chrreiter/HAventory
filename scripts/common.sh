#!/usr/bin/env bash
# Shared helpers for the dev scripts: source "$(dirname "$0")/common.sh"
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CARD_DIR="$REPO_ROOT/cards/haventory-card"

info() { printf '\033[36m[INFO]\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m[ OK ]\033[0m %s\n' "$*"; }
err()  { printf '\033[31m[ERR ]\033[0m %s\n' "$*" >&2; }

find_uv() {
  local c
  for c in uv "$HOME/.local/bin/uv" /root/.local/bin/uv; do
    if command -v "$c" >/dev/null 2>&1; then command -v "$c"; return 0; fi
  done
  return 1
}
UV="$(find_uv || true)"

# Prefer `uv run` (the locked dev environment), else the bare tool.
py()        { if [ -n "${UV:-}" ]; then "$UV" run python "$@"; else python3 "$@"; fi; }
ruff_run()  { if [ -n "${UV:-}" ]; then "$UV" run ruff "$@"; else ruff "$@"; fi; }
mypy_run()  { if [ -n "${UV:-}" ]; then "$UV" run mypy "$@"; else mypy "$@"; fi; }

# The environment the tests run in and mypy resolves imports from: the
# interpreter series Home Assistant runs on, and the real Home Assistant that
# requirements-integration.txt pins. Kept apart from
# the locked `.venv`, which holds the lint and hook tooling.
INT_VENV="$REPO_ROOT/.venv-integration"
INT_VENV_PYTHON="$INT_VENV/bin/python"

ensure_integration_venv() {
  local py_version="${HAVENTORY_INTEGRATION_PYTHON:-3.14}"
  if [ -z "${UV:-}" ]; then
    err 'uv not found — needed to provision Python 3.14 for the integration environment.'
    err 'Install uv: https://docs.astral.sh/uv/getting-started/installation/'
    return 1
  fi
  # Built anew when the file changes: pip keeps a package the file no longer names, and two
  # test harnesses in one environment break each other.
  local wanted="$REPO_ROOT/requirements-integration.txt" built="$INT_VENV/requirements-integration.txt"
  if [ -x "$INT_VENV_PYTHON" ] && cmp -s "$wanted" "$built"; then return; fi
  info "Provisioning Python ${py_version} (uv downloads it if missing)..."
  "$UV" python install "$py_version"
  info "Building the test environment (Home Assistant and its test package) in $INT_VENV..."
  "$UV" venv --clear --python "$py_version" "$INT_VENV"
  "$UV" pip install --python "$INT_VENV_PYTHON" -r "$wanted"
  cp "$wanted" "$built"
}
