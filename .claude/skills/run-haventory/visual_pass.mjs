// Walk HAventory's surfaces (card and sidebar panel, at desktop and phone widths), screenshot each and check it
// opened.
//
// Each surface is a click recipe against `data-testid`s and must find its root afterwards; the run exits
// non-zero on any failure.
//
// Usage (from the skill dir, .claude/skills/run-haventory/):
//   node visual_pass.mjs                       # every pass into ./visual/
//   node visual_pass.mjs --out before          # ./before/  (then --out after to compare)
//   node visual_pass.mjs --only desktop        # or mobile, panel, panel-mobile
//   node visual_pass.mjs --surfaces list,search,full-view
//   node visual_pass.mjs --dark                # HA dark theme + dark OS scheme
//   node visual_pass.mjs --engine webkit       # Safari's engine; or firefox (desktop passes only)
//   node visual_pass.mjs --list                # print the surface names and exit
//   node visual_pass.mjs --path desktop=/other/wide   # one pass onto another view
//   node visual_pass.mjs --dashboard household          # on an instance with two
//
// A bare `--path <url>` is accepted only with `--only`. Read-only apart from the search box.
// Reads HA_BASE_URL / HA_TOKEN from the environment or the repo-root .env.

import { chromium, devices, firefox, webkit } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { cardPath, haConfig, parsePathOverrides } from "./card_views.mjs";
import { LOGIN_REJECTED, atLoginPage, signIn } from "./login.mjs";
import {
  CARD,
  DESKTOP_SURFACES,
  MOBILE_SURFACES,
  PANEL,
  PANEL_MOBILE_SURFACES,
  PANEL_SURFACES,
} from "./surfaces.mjs";

const skillDir = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

if (args.includes("--list")) {
  console.log("desktop:     ", DESKTOP_SURFACES.map((s) => s.id).join(", "));
  console.log("mobile:      ", MOBILE_SURFACES.map((s) => s.id).join(", "));
  console.log("panel:       ", PANEL_SURFACES.map((s) => s.id).join(", "));
  console.log("panel-mobile:", PANEL_MOBILE_SURFACES.map((s) => s.id).join(", "));
  process.exit(0);
}

const { base, token } = haConfig();
if (!token) {
  console.error("Missing HA_TOKEN (env or repo-root .env)");
  process.exit(2);
}

const outDir = path.resolve(skillDir, flag("--out", "visual"));
const haDark = args.includes("--dark");
const only = flag("--only", null);
const engine = { chromium, webkit, firefox }[flag("--engine", "chromium")];
if (!engine) {
  console.error("--engine must be chromium, webkit or firefox");
  process.exit(2);
}
const dashboard = flag("--dashboard", null);
const wanted = flag("--surfaces", null)?.split(",").map((s) => s.trim());
mkdirSync(outDir, { recursive: true });

// The sidebar panel needs no dashboard and gets the whole content area.
const PANEL_ROUTE = "/haventory";

// `shape` is what the pass needs of a dashboard view (see card_views.mjs); the
// panel passes name a route instead, because theirs is not a dashboard.
const ALL_PASSES = [
  {
    key: "desktop",
    prefix: "d",
    root: CARD,
    surfaces: DESKTOP_SURFACES,
    shape: "wide",
    layout: "desktop",
    contextOptions: { viewport: { width: 1440, height: 900 } },
  },
  {
    key: "mobile",
    prefix: "m",
    root: CARD,
    surfaces: MOBILE_SURFACES,
    shape: "column",
    layout: "mobile",
    contextOptions: { ...devices["iPhone 15"], deviceScaleFactor: 2 },
  },
  {
    key: "panel",
    prefix: "p",
    root: PANEL,
    surfaces: PANEL_SURFACES,
    route: PANEL_ROUTE,
    contextOptions: { viewport: { width: 1440, height: 900 } },
  },
  {
    // 375px is below `hv-full-view`'s 700px breakpoint and narrow enough for HA to set `narrow`.
    key: "panel-mobile",
    prefix: "pm",
    root: PANEL,
    surfaces: PANEL_MOBILE_SURFACES,
    route: PANEL_ROUTE,
    contextOptions: {
      viewport: { width: 375, height: 812 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    },
  },
];

const PASS_KEYS = ALL_PASSES.map((p) => p.key);
// An unrecognised --only would otherwise select no pass at all and the run would
// report 0/0 captured and exit 0 — a typo that reads as a clean run.
if (only && !PASS_KEYS.includes(only)) {
  console.error(`--only ${only}: unknown pass (expected ${PASS_KEYS.join(", ")})`);
  process.exit(2);
}

const { overrides, error } = parsePathOverrides(args, PASS_KEYS, only);
if (error) {
  console.error(error);
  process.exit(2);
}

const PASSES = ALL_PASSES.filter((p) => !only || p.key === only);
try {
  for (const pass of PASSES) {
    const override = overrides[pass.key] ?? null;
    if (pass.route && !override) {
      pass.urlPath = pass.route;
      console.log(`view (${pass.key}): ${pass.route}  ← the integration's own panel route`);
    } else {
      pass.urlPath = await cardPath(pass.shape, { override, label: pass.key, dashboard });
    }
  }
} catch (err) {
  // A --dashboard that names nothing belongs with the other rejected flags
  // above, as one line — not as an uncaught rejection with a stack.
  console.error(err.message);
  process.exit(2);
}

const results = [];
const browser = await engine.launch(engine === chromium ? { args: ["--touch-events=enabled"] } : {});

for (const pass of PASSES) {
  console.log(`\n== ${pass.key} ==`);
  // HA's service worker reloads the page 30-90 s into a fresh context, which
  // would destroy the run mid-surface. A full pass is longer than that window.
  const context = await browser.newContext({
    ...pass.contextOptions,
    serviceWorkers: "block",
    colorScheme: haDark ? "dark" : "light",
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
  // Record 404 URLs to tell HA-bundle misses from missing card assets.
  const notFound = [];
  page.on("response", (res) => {
    if (res.status() === 404) notFound.push(res.url());
  });

  await signIn(page, { base, token, dark: haDark });

  const url = base + pass.urlPath;
  const loadRoot = async () => {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (atLoginPage(page)) {
      console.error(LOGIN_REJECTED);
      await browser.close();
      process.exit(1);
    }
    await page.waitForSelector(pass.root, { timeout: 30000 });
    await page.waitForTimeout(2500); // let the WS subscription deliver the first page
  };

  const touch = Boolean(pass.contextOptions.hasTouch);
  const step = async ([kind, target, value]) => {
    if (kind === "wait") return page.waitForTimeout(Number(target));
    if (kind === "key") return page.keyboard.press(target);
    const el = page.locator(target).first();
    // A hover target is revealed by the hover itself, so it is attached but not
    // yet visible — waiting for visibility would deadlock.
    await el.waitFor({ state: kind === "hover" ? "attached" : "visible", timeout: 10000 });
    if (kind === "fill") return el.fill(value);
    if (kind === "hover") return el.hover();
    if (touch) return el.tap();
    return el.click();
  };

  // Check the layout branch up front, since many testids exist on both.
  if (pass.layout) {
    const name = `${pass.prefix}-layout`;
    try {
      await loadRoot();
      const mobile = await page
        .locator(CARD)
        .first()
        .evaluate((el) => el.shadowRoot?.querySelector("hv-card-shell")?.hasAttribute("mobile") ?? null);
      if (mobile !== (pass.layout === "mobile")) {
        throw new Error(
          `card took its ${mobile ? "narrow" : "desktop"} branch on ${pass.urlPath}, but this pass needs the ${pass.layout} one`,
        );
      }
      console.log(`  PASS  ${name} (${pass.layout} branch on ${pass.urlPath})`);
      results.push({ name, ok: true });
    } catch (err) {
      console.log(`  FAIL  ${name}: ${err.message.split("\n")[0]}`);
      results.push({ name, ok: false, error: err.message.split("\n")[0] });
    }
  }

  for (const surface of pass.surfaces) {
    if (wanted && !wanted.some((w) => surface.id.includes(w))) continue;
    const name = `${pass.prefix}-${surface.id}`;
    const file = path.join(outDir, `${name}.png`);
    try {
      await loadRoot();
      for (const s of surface.open) await step(s);
      for (const sel of [surface.expect].flat()) {
        await page.waitForSelector(sel, { timeout: 10000 });
      }
      // A layout defined by what it drops needs the absence asserted too, or the
      // recipe passes on the branch it was written to rule out.
      if (surface.hidden) await page.waitForSelector(surface.hidden, { state: "hidden", timeout: 10000 });
      await page.waitForTimeout(500); // let transitions settle before the capture
      await page.screenshot({ path: file });
      // The table pans inside itself; a full view that pans as a whole has its app bar off the screen.
      const over = await page
        .locator("hv-full-view .shell")
        .evaluateAll((els) => Math.max(0, ...els.map((el) => el.scrollWidth - el.clientWidth)));
      if (over > 0) throw new Error(`the full view is ${over}px wider than the screen`);
      console.log(`  PASS  ${name}`);
      results.push({ name, ok: true });
    } catch (err) {
      // Capture the failure too: a screenshot of the wrong screen is the fastest
      // way to see why a recipe stopped matching.
      await page.screenshot({ path: file }).catch(() => {});
      console.log(`  FAIL  ${name}: ${err.message.split("\n")[0]}`);
      results.push({ name, ok: false, error: err.message.split("\n")[0] });
    }
  }

  // Known console noise from HA's own bundle, named rather than counted.
  const SW_BLOCK_NOISE = /serviceWorker|addEventListener/;
  const haBundle404 = notFound.filter((u) => /@babel\/runtime|\/unknown\//.test(u));
  const cardMissing = notFound.filter((u) => /haventory/.test(u));
  const resourceNoise = haBundle404.length && /Failed to load resource/;
  const real = consoleErrors.filter(
    (e) => !SW_BLOCK_NOISE.test(e) && !(resourceNoise && resourceNoise.test(e)),
  );
  if (haBundle404.length) console.log(`  (${haBundle404.length} HA-bundle 404s, e.g. ${haBundle404[0]})`);
  if (cardMissing.length) {
    console.log(`  MISSING card assets (${cardMissing.length}):`);
    for (const u of cardMissing.slice(0, 5)) console.log(`    ${u}`);
    results.push({ name: `${pass.key} assets`, ok: false, error: `${cardMissing.length} card 404s` });
  }
  if (real.length) {
    console.log(`  browser console errors (${real.length}):`);
    for (const e of real.slice(0, 10)) console.log(`    ${e}`);
    results.push({ name: `${pass.key} console`, ok: false, error: `${real.length} console errors` });
  }
  await context.close();
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} surfaces captured into ${outDir}`);
if (failed.length) {
  console.log("failed:");
  for (const f of failed) console.log(`  ${f.name}: ${f.error}`);
}
process.exit(failed.length ? 1 : 0);
