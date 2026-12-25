#!/usr/bin/env bash
# The release test's own Home Assistant. It never touches the dev container.
#
#   instance.sh up                      a blank instance with the working tree, a demo household and a dashboard
#   instance.sh deploy                  copy the working tree in again and restart
#   instance.sh node <script> [args]    run a script here on the host (server.mjs, coverage.mjs)
#   instance.sh browser <script> [args] run a script in the Playwright image; BROWSER=chromium|firefox|webkit
#                                       one engine at a time
#   instance.sh python <file> [args]    run one of the repository's Python helpers against it
#   instance.sh apps                    check in the phone apps' source that they still save an export by its name
#   instance.sh all                     the whole release test on a fresh `up`, one thing at a time; about 25 minutes
#   instance.sh down                    remove the container, its volume and the token
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
NAME=haventory-release-test
PORT=${PORT:-8130}
OUT=$HERE/out
ENV_FILE=$OUT/instance.env
URL=http://localhost:$PORT

copy_in() {
  npm --prefix "$ROOT/cards/haventory-card" run -s build >/dev/null
  tar -C "$ROOT/custom_components" --exclude=__pycache__ -cf - haventory |
    docker exec -i "$NAME" sh -c \
      'mkdir -p /config/custom_components && cd /config/custom_components && rm -rf haventory && tar -xf -'
}

wait_up() { # <path that answers once it is ready>
  for _ in $(seq 120); do
    if curl -sf -o /dev/null "$URL/$1"; then return; fi
    sleep 1
  done
  echo "Home Assistant did not come up; see: docker logs $NAME" >&2
  exit 1
}

# It answers before it is up, and arms no automation until then.
wait_running() {
  for _ in $(seq 120); do
    if curl -sf -H "Authorization: Bearer $HA_TOKEN" "$URL/api/config" | grep -q '"state": *"RUNNING"'; then return; fi
    sleep 1
  done
  echo "Home Assistant is still starting; see: docker logs $NAME" >&2
  exit 1
}

use_env() {
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
}

case ${1:-} in
up)
  mkdir -p "$OUT"
  tag=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["homeassistant"])' "$ROOT/hacs.json")
  docker run -d --name "$NAME" --memory 1500m --memory-swap 1500m -e TZ=UTC -p "127.0.0.1:$PORT:8123" -v "$NAME:/config" \
    "ghcr.io/home-assistant/home-assistant:$tag" >/dev/null
  copy_in
  docker restart "$NAME" >/dev/null
  wait_up manifest.json
  token=$(cd "$ROOT" && uv run python scripts/ci_provision_ha.py --base-url "$URL")
  (umask 077 && printf 'HA_BASE_URL=%s\nHA_TOKEN=%s\nHA_CONTAINER=%s\nHAVENTORY_IGNORE_ENV_FILE=1\n' \
    "$URL" "$token" "$NAME" >"$ENV_FILE")
  use_env
  wait_running
  cd "$ROOT"
  uv run python scripts/ws_init_haventory.py
  uv run --with pillow python .claude/skills/run-haventory/demo_inventory.py
  uv run python .claude/skills/run-haventory/driver.py send '{"type":"lovelace/config/save",
    "url_path":"haventory-smoke","config":{"views":[
    {"title":"Column","path":"column","type":"sections","sections":[{"type":"grid","cards":[{"type":"custom:haventory-card"}]}]},
    {"title":"Wide","path":"wide","type":"panel","cards":[{"type":"custom:haventory-card"}]}]}}' >/dev/null
  ;;
deploy)
  copy_in
  docker restart "$NAME" >/dev/null
  wait_up haventory_static/haventory-card.js
  use_env
  wait_running
  ;;
node)
  use_env
  shift
  exec node "$HERE/$1" "${@:2}"
  ;;
browser)
  use_env
  shift
  # The fixed name refuses a second run: two browsers and two Home Assistants are more than a small machine
  # holds. No swap either, so a run that grows too large ends itself and not the machine.
  exec docker run --rm --init --name "$NAME-browser" --network host --ipc=host \
    --memory 2000m --memory-swap 2000m --user "$(id -u):$(id -g)" \
    -e HOME=/tmp -e HA_BASE_URL -e HA_TOKEN -e BROWSER -e HAVENTORY_IGNORE_ENV_FILE \
    -v "$ROOT:/w:ro" -v "$OUT:/w/.claude/skills/release-test/out" -w /w/.claude/skills/release-test \
    "mcr.microsoft.com/playwright:v$(node -p "require('$ROOT/.claude/skills/run-haventory/node_modules/playwright/package.json').version")-noble" \
    node "$@"
  ;;
apps)
  exec "$ROOT/scripts/check_companion_apps.sh"
  ;;
python)
  use_env
  shift
  cd "$ROOT" && exec uv run --with pillow python "$@"
  ;;
all)
  RUN=.claude/skills/run-haventory
  STRESS=.claude/skills/test-haventory/stress.py
  failed=0
  step() {
    local log
    log=$OUT/$(tr -cs 'a-zA-Z0-9' - <<<"${BROWSER:-} $*").log
    if "$0" "$@" >"$log" 2>&1 && ! grep -qw FAIL "$log"; then
      echo "ok    ${BROWSER:-} $*"
    else
      failed=1
      echo "FAIL  ${BROWSER:-} $*"
      { grep -w FAIL "$log" || tail -5 "$log"; } | cut -c1-300
    fi
  }
  rm -f "$OUT"/used-*.json
  step apps
  step node server.mjs
  for BROWSER in chromium firefox webkit; do
    export BROWSER
    step browser actions.mjs
    step browser misuse.mjs
    step browser misuse.mjs restart
  done
  unset BROWSER
  step node coverage.mjs
  shots=/w/.claude/skills/release-test/out
  step browser "../run-haventory/visual_pass.mjs" --out $shots/visual
  step browser "../run-haventory/reload_probe.mjs" --out $shots/reload
  step browser "../run-haventory/import_policies.mjs" --out $shots/policies
  for layer in fuzz bulkfuzz subteardown statsprobe races "bulk 500" restart; do
    # shellcheck disable=SC2086
    step python $STRESS $layer
  done
  step python $RUN/lifecycle_probe.py all --yes
  # Last: it deletes what the others count on.
  for BROWSER in chromium firefox webkit; do
    export BROWSER
    step browser monkey.mjs
  done
  unset BROWSER
  step python $RUN/log_sweep.py --all
  exit $failed
  ;;
down)
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm "$NAME" >/dev/null 2>&1 || true
  rm -f "$ENV_FILE"
  ;;
*)
  sed -n '2,13p' "$0"
  exit 2
  ;;
esac
