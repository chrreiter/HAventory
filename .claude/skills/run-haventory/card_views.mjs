// Where the HAventory card lives on the target instance, plus the credentials every harness needs.
//
// Walks `lovelace/dashboards/list` and keeps the views holding a `custom:haventory-card`. Two shapes matter,
// because the card picks its layout from its own width:
//
//   wide    a `type: panel` view, the only place the desktop branch appears.
//   column  anything else (sections, masonry), where the card gets the narrow branch.
//
// Best-effort: when discovery finds nothing it falls back to the constants below and says so.
//
// Run directly to list an instance's views:
//   node card_views.mjs

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const skillDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(skillDir, "..", "..", "..");

/** The dev dashboard from SKILL.md, used only when discovery finds no card. */
export const FALLBACK_PATHS = { wide: "/dashboard-dev/wide", column: "/dashboard-dev/0" };

const CARD_TYPE = "custom:haventory-card";
const WS_TIMEOUT_MS = 10000;

// --- credentials ----------------------------------------------------------

let cachedConfig = null;

const IGNORE_FLAG = "HAVENTORY_IGNORE_ENV_FILE";
const DEFAULT_BASE = "http://localhost:8123";

/**
 * Which instance a harness resolved and what to report: the pure half of `haConfig`. `envText` is the `.env`
 * contents, or null.
 */
export function resolveTarget({ envText, env, envFile }) {
  const ignored = !["", "0", "false", "no"].includes(
    (env[IGNORE_FLAG] ?? "").trim().toLowerCase(),
  );
  const values = {};
  const overrode = [];

  if (envText != null && !ignored) {
    for (const line of envText.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const [, key, value] = m;
      // Name only the displaced base URL; another displaced value is the token.
      if (key in env && env[key] !== value) {
        overrode.push(key === "HA_BASE_URL" ? `${key}=${env[key]}` : key);
      }
      values[key] = value;
    }
  }

  let source;
  if (envText == null) source = "the environment; no .env beside the checkout";
  else if (ignored) source = `the environment; ${envFile} ignored via ${IGNORE_FLAG}`;
  else source = envFile;

  const merged = { ...env, ...values };
  return {
    base: (merged.HA_BASE_URL || DEFAULT_BASE).replace(/\/$/, ""),
    token: merged.HA_TOKEN,
    source,
    overrode,
    values,
  };
}

/**
 * HA base URL and long-lived token, with the target printed to stderr.
 *
 * Same rule as `scripts/dev_env.py`: the checkout's `.env` wins over an inherited export, and
 * `HAVENTORY_IGNORE_ENV_FILE=1` reverses that for one run.
 */
export function haConfig() {
  if (cachedConfig) return cachedConfig;
  const envFile = path.join(repoRoot, ".env");
  let envText = null;
  try {
    envText = readFileSync(envFile, "utf8");
  } catch {
    /* no .env — rely on real env vars */
  }

  const target = resolveTarget({ envText, env: process.env, envFile });
  Object.assign(process.env, target.values);
  cachedConfig = { base: target.base, token: target.token };

  console.error(`[target] HA_BASE_URL=${target.base} (from ${target.source})`);
  if (target.overrode.length) {
    console.error(`[target] the .env overrode the environment's ${target.overrode.join(", ")}`);
  }
  return cachedConfig;
}

// --- reading a dashboard config ------------------------------------------

/**
 * Whether a `custom:haventory-card` sits anywhere in this slice of a Lovelace config (walks every value, so any
 * nesting counts).
 */
export function holdsCard(node) {
  if (Array.isArray(node)) return node.some(holdsCard);
  if (node === null || typeof node !== "object") return false;
  if (node.type === CARD_TYPE) return true;
  return Object.values(node).some(holdsCard);
}

/**
 * The views of one dashboard config that hold the card, in view order.
 *
 * A view without a `path` is addressed by index, as HA does. Strategy dashboards have no `views` and contribute
 * nothing.
 */
export function cardViewsOf(config, dashPath, dashTitle = dashPath) {
  const views = Array.isArray(config?.views) ? config.views : [];
  const found = [];
  views.forEach((view, index) => {
    if (!holdsCard(view)) return;
    const viewType = view.type ?? "masonry";
    found.push({
      urlPath: `/${dashPath}/${view.path ?? index}`,
      shape: viewType === "panel" ? "wide" : "column",
      viewType,
      // Both names the dashboard answers to, as fields that `--dashboard` matches on.
      dashPath,
      dashTitle,
      label: `${dashTitle} › ${view.title ?? view.path ?? `view ${index}`}`,
    });
  });
  return found;
}

/** The discovered views of one dashboard, matched by URL path or title, case-insensitively. */
export function filterByDashboard(found, name) {
  const wanted = String(name).trim().toLowerCase();
  return found.filter(
    (v) => v.dashPath?.toLowerCase() === wanted || v.dashTitle?.toLowerCase() === wanted,
  );
}

/**
 * The view a pass of the given shape should open; a wrong-shape view is returned, with a warning, when it is
 * all there is.
 */
export function pickView(found, shape) {
  const exact = found.find((v) => v.shape === shape);
  if (exact) return { view: exact, exact: true };
  return { view: found[0] ?? null, exact: false };
}

// --- talking to the instance ----------------------------------------------

async function connect(base, token) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/api/websocket");
  const waiters = new Map();
  let nextId = 1;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no auth_ok from ${base} within ${WS_TIMEOUT_MS} ms`)), WS_TIMEOUT_MS);
    const fail = (message) => {
      clearTimeout(timer);
      reject(new Error(message));
    };
    ws.addEventListener("error", () => fail(`cannot reach ${base}`), { once: true });
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "auth_required") ws.send(JSON.stringify({ type: "auth", access_token: token }));
      else if (msg.type === "auth_ok") {
        clearTimeout(timer);
        resolve();
      } else if (msg.type === "auth_invalid") fail(`WS auth failed: ${msg.message}`);
      else if (msg.type === "result") {
        waiters.get(msg.id)?.(msg);
        waiters.delete(msg.id);
      }
    });
  });

  return {
    call(payload) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, ...payload }));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${payload.type}`)), WS_TIMEOUT_MS);
        waiters.set(id, (msg) => {
          clearTimeout(timer);
          if (msg.success) resolve(msg.result);
          else reject(new Error(msg.error?.code ?? "error"));
        });
      });
    },
    close: () => ws.close(),
  };
}

let discovery = null;

/** Every dashboard view that holds the card, memoized per process. */
export function discoverCardViews() {
  discovery ??= (async () => {
    const { base, token } = haConfig();
    const notes = [];
    if (!token) return { found: [], notes: ["no HA_TOKEN, so no discovery"] };

    let ws;
    try {
      ws = await connect(base, token);
    } catch (err) {
      return { found: [], notes: [`discovery skipped: ${err.message}`] };
    }
    try {
      // The default dashboard has no `url_path` and is not listed; `config_not_found` for a generated one is
      // normal.
      const targets = [{ urlPath: null, dashPath: "lovelace", title: "default" }];
      let list = [];
      try {
        list = await ws.call({ type: "lovelace/dashboards/list" });
      } catch (err) {
        // Listing dashboards is an admin command; a non-admin token gets this
        // far and no further, which is worth saying out loud.
        notes.push(`lovelace/dashboards/list failed (${err.message}) — only the default dashboard was searched`);
      }
      for (const d of list) {
        if (d?.url_path) targets.push({ urlPath: d.url_path, dashPath: d.url_path, title: d.title ?? d.url_path });
      }

      const found = [];
      for (const target of targets) {
        let config;
        try {
          config = await ws.call(
            target.urlPath === null
              ? { type: "lovelace/config" }
              : { type: "lovelace/config", url_path: target.urlPath },
          );
        } catch {
          continue; // no stored config: generated or strategy-only
        }
        found.push(...cardViewsOf(config, target.dashPath, target.title));
      }
      return { found, notes };
    } finally {
      ws.close();
    }
  })();
  return discovery;
}

let notesPrinted = false;

/**
 * The URL path to open for the given shape, printed with the reason.
 *
 * `dashboard` narrows discovery first; `override` (a `--path`) wins outright.
 *
 * @param {string} shape
 * @param {{ override?: string | null, label?: string, dashboard?: string | null }} [options]
 * @returns {Promise<string>}
 */
export async function cardPath(shape, { override = null, label = shape, dashboard = null } = {}) {
  if (override) {
    console.log(`view (${label}): ${override}  ← --path override`);
    return override;
  }
  const { found: all, notes } = await discoverCardViews();
  if (!notesPrinted) {
    notesPrinted = true;
    for (const note of notes) console.log(`  (${note})`);
  }
  const found = dashboard ? filterByDashboard(all, dashboard) : all;
  if (dashboard && found.length === 0) {
    // Falling back here would open some other dashboard's card, which is the
    // exact failure the flag exists to remove — so it stops the run instead.
    const offered = all.map((v) => `${v.dashPath} (${v.dashTitle})`);
    const seen = offered.length ? [...new Set(offered)].join(", ") : "nothing";
    throw new Error(
      `--dashboard ${dashboard}: no dashboard by that url path or title holds a ${CARD_TYPE}. ` +
        `Discovery found: ${seen}.${notes.length ? ` (${notes.join("; ")})` : ""}`,
    );
  }
  const { view, exact } = pickView(found, shape);
  if (!view) {
    const fallback = FALLBACK_PATHS[shape];
    console.log(`view (${label}): ${fallback}  ← nothing holds a ${CARD_TYPE}; using the documented default`);
    return fallback;
  }
  const why = exact
    ? `${view.label} (${view.viewType})`
    : `${view.label} (${view.viewType}) — WARNING: no ${shape === "wide" ? "type: panel" : "non-panel"} view holds the card, so this runs on the wrong layout`;
  console.log(`view (${label}): ${view.urlPath}  ← ${why}`);
  return view.urlPath;
}

// --- per-pass --path overrides -------------------------------------------

/**
 * Parse repeatable `--path` arguments: `--path <pass>=<url>` targets one pass, and a bare `--path <url>` is
 * accepted only when the run is narrowed to one pass. Returns `{ overrides, error }`.
 */
export function parsePathOverrides(args, passKeys, only) {
  const overrides = {};
  const specs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--path" && args[i + 1] !== undefined) specs.push(args[++i]);
  }
  for (const spec of specs) {
    const m = spec.match(/^([A-Za-z][\w-]*)=(.+)$/);
    if (!m) {
      if (!only) {
        return {
          overrides,
          error:
            `--path ${spec}: which pass? Name it — --path <pass>=<url> (${passKeys.join(", ")}) — ` +
            "or narrow the run with --only <pass> first.",
        };
      }
      overrides[only] = spec;
      continue;
    }
    if (!passKeys.includes(m[1])) {
      return { overrides, error: `--path ${spec}: unknown pass "${m[1]}" (expected ${passKeys.join(", ")})` };
    }
    overrides[m[1]] = m[2];
  }
  return { overrides, error: null };
}

// --- CLI ------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { found, notes } = await discoverCardViews();
  for (const note of notes) console.log(`(${note})`);
  console.log(`${found.length} view(s) hold ${CARD_TYPE}:`);
  for (const v of found) {
    console.log(`  ${v.shape.padEnd(7)} ${v.urlPath.padEnd(24)} ${v.viewType.padEnd(9)} ${v.label}`);
  }
  for (const shape of ["wide", "column"]) {
    const { view, exact } = pickView(found, shape);
    const chosen = view ? view.urlPath : `${FALLBACK_PATHS[shape]} (fallback)`;
    console.log(`${shape.padEnd(7)} -> ${chosen}${view && !exact ? "  (wrong shape — nothing better exists)" : ""}`);
  }
}
