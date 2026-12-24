// Shared by the release test's scripts: the API client, a page on each surface, and the record of what was used.
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const base = process.env.HA_BASE_URL;
export const token = process.env.HA_TOKEN;
export const engine = process.env.BROWSER || "chromium";
export const OUT = fileURLToPath(new URL("./out/", import.meta.url));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every place the inventory shows up. A panel view is the only one where the card draws its wide layout. */
export const SURFACES = {
  page: { path: "/haventory", root: "haventory-panel", size: [1300, 900] },
  phone: { path: "/haventory", root: "haventory-panel", size: [390, 780], touch: true },
  card: { path: "/haventory-smoke/wide", root: "haventory-card", size: [1300, 900] },
  column: { path: "/haventory-smoke/column", root: "haventory-card", size: [390, 780], touch: true },
};

// --- what was used, for coverage.mjs -----------------------------------------
const used = { controls: new Set(), seen: new Set(), commands: new Set(), services: new Set() };

export function saveUsage(name) {
  mkdirSync(OUT, { recursive: true });
  const lists = Object.fromEntries(Object.entries(used).map(([key, set]) => [key, [...set].sort()]));
  writeFileSync(`${OUT}used-${name}.json`, JSON.stringify(lists, null, 1));
}

/** Runs in the page: names each control touched, and each one on screen after a touch. */
function watchControls() {
  const CONTROL = "button, input, select, textarea, a[href], label, [role=switch]";
  const name = (el) => {
    const { testid, id, action, field } = el.dataset;
    if (!testid) return null;
    if (testid === "overflow-item") return `${testid}:${id}`;
    if (testid === "bulk-action") return `${testid}:${action}`;
    return testid === "table-sort" ? `${testid}:${field}` : testid;
  };
  const visible = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.matches(CONTROL) && el.dataset.testid && el.getClientRects().length) visible.push(name(el));
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  let timer;
  const look = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      visible.length = 0;
      walk(document);
      window.__seen([...new Set(visible)]);
    }, 250);
  };
  for (const type of ["click", "input", "change", "keydown"]) {
    addEventListener(
      type,
      (event) => {
        const el = event.composedPath().find((node) => node.dataset?.testid);
        if (el) window.__used(name(el));
        look();
      },
      { capture: true, passive: true },
    );
  }
}

// --- the API -----------------------------------------------------------------
/** One signed-in WebSocket connection. `send` answers with the result or throws the server's error. */
export async function connect(accessToken = token) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/api/websocket`);
  const waiting = new Map();
  const events = [];
  let id = 0;
  await new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error("no connection"));
    ws.onclose = () => {
      reject(new Error("closed"));
      for (const { reject: fail } of waiting.values()) fail(new Error("closed"));
    };
    ws.onmessage = ({ data }) => {
      for (const message of [JSON.parse(data)].flat()) {
        if (message.type === "auth_required") {
          ws.send(JSON.stringify({ type: "auth", access_token: accessToken }));
        } else if (message.type === "auth_ok") resolve();
        else if (message.type === "auth_invalid") reject(new Error("the token was refused"));
        else if (message.type === "result") {
          const call = waiting.get(message.id);
          waiting.delete(message.id);
          if (message.success) call?.resolve(message.result);
          else call?.reject(Object.assign(new Error(message.error.message), message.error));
        } else events.push(message);
      }
    };
  });
  const send = (type, fields = {}) =>
    new Promise((resolve, reject) => {
      if (type.startsWith("haventory/")) used.commands.add(type);
      waiting.set(++id, { resolve, reject });
      ws.send(JSON.stringify({ id, type, ...fields }));
    });
  return {
    events,
    send,
    /** A Home Assistant action, by its full name. */
    action(name, data = {}, extra = {}) {
      const [domain, service] = name.split(".");
      if (domain === "haventory") used.services.add(service);
      return send("call_service", { domain, service, service_data: data, ...extra });
    },
    /** The error a command is refused with, or null when it was accepted. */
    refusal: (type, fields) => send(type, fields).then(() => null, (error) => error),
    items: async (q, filter = {}) =>
      (await send("haventory/item/list", { filter: { q, ...filter }, limit: 100 })).items,
    create: (name, fields = {}) => send("haventory/item/create", { name, ...fields }),
    get: (item_id) => send("haventory/item/get", { item_id }),
    /** Take away every item, location and status whose name starts with `prefix`. */
    async clean(prefix) {
      const mine = (name) => name.toLowerCase().startsWith(prefix.toLowerCase());
      const quietly = (type, fields) => send(type, fields).catch(() => {});
      for (const item of await this.items(prefix)) {
        // A box that still holds something is refused without a word on its contents.
        if (mine(item.name)) await quietly("haventory/item/delete", { item_id: item.id, contents: "release" });
      }
      // Children were made after their parents.
      for (const location of (await send("haventory/location/list")).reverse()) {
        if (mine(location.name)) await quietly("haventory/location/delete", { location_id: location.id });
      }
      for (const { slug, label } of await send("haventory/status/list")) {
        if (mine(label)) await quietly("haventory/status/delete", { slug, reassign_to: "ok" });
      }
    },
    close: () => ws.close(),
  };
}

// --- a page ------------------------------------------------------------------
// Home Assistant's own noise, most of it from the blocked service worker.
const NOT_OURS =
  /serviceWorker|service-worker|ResizeObserver loop|favicon|brands\.home-assistant|_my_redirect|preload|operation is insecure|localStorage. property|corrupt or truncated|NETWORK_CHANGED|addEventListener|Failure writing unhandled promise|downloadable font|raw\.githubusercontent\.com\/home-assistant\/frontend/i;

export async function launch() {
  const { default: playwright } = await import("../run-haventory/node_modules/playwright/index.js");
  return playwright[engine].launch({ args: engine === "chromium" ? ["--touch-events=enabled"] : [] });
}

/** Open a surface signed in, and wrap it in the short helpers below. */
export async function visit(browser, surface, { accessToken = token, ...context } = {}) {
  const { signIn } = await import("../run-haventory/login.mjs");
  const { path, root, size, touch = false } = SURFACES[surface];
  const ctx = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    hasTouch: touch,
    ...(engine === "firefox" ? {} : { isMobile: touch }),
    locale: "en-GB",
    serviceWorkers: "block",
    reducedMotion: "reduce",
    acceptDownloads: true,
    ...context,
  });
  await ctx.exposeBinding("__used", (_source, name) => used.controls.add(name));
  await ctx.exposeBinding("__seen", (_source, names) => names.forEach((name) => used.seen.add(name)));
  await ctx.addInitScript(watchControls);
  await signIn(ctx, { base, token: accessToken });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const ui = new Ui(page, surface);
  await ui.open();
  return ui;
}

export class Ui {
  errors = [];
  dialogs = [];
  /** What to answer the browser's own "leave this page?" question. */
  leave = true;

  constructor(page, surface) {
    this.page = page;
    this.surface = surface;
    this.touch = SURFACES[surface].touch ?? false;
    this.onPage = SURFACES[surface].root === "haventory-panel";
    const note = (text) => NOT_OURS.test(text) || this.errors.push(text.slice(0, 400));
    page.on("pageerror", (error) => note(`pageerror ${error.stack || JSON.stringify(error)}`));
    page.on("console", (message) => {
      // Another check deleted an item whose photo was on its way.
      const gone = /404/.test(message.text()) && message.location().url.includes("/api/haventory/");
      if (message.type() === "error" && !gone) note(`console ${message.text()} ${message.location().url}`);
    });
    page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        for (const [, type] of String(payload).matchAll(/"type":"(haventory\/[^"]+)"/g)) used.commands.add(type);
      }),
    );
    page.on("dialog", (dialog) => {
      this.dialogs.push(dialog.type());
      (this.leave ? dialog.accept() : dialog.dismiss()).catch(() => {});
    });
  }

  async open() {
    const { path, root } = SURFACES[this.surface];
    await this.page.goto(base + path);
    await this.page.locator(root).first().waitFor({ timeout: 30000 });
    await this.at("showing-count").or(this.at("full-footer")).first().waitFor();
  }

  /** The elements with a test id; `data` matches further `data-*` attributes, `text` what they say. */
  at(id, { data = {}, text, within } = {}) {
    const extra = Object.entries(data).map(([key, value]) => `[data-${key}="${value}"]`);
    const found = (within ?? this.page).locator(`[data-testid="${id}"]${extra.join("")}`);
    return text === undefined ? found : found.filter({ hasText: text });
  }
  click = (id, options) => this.at(id, options).first().click();
  fill = (id, value, options) => this.at(id, options).first().fill(String(value));
  /** Open a field's list and pick from it, by `data: { value }` or `text`. The list belongs right below its field. */
  async choose(id, option, options) {
    await this.click(id, options);
    const field = this.at(id, options).first();
    const gap = await field.evaluate((el) => {
      const list = el.getRootNode().getElementById(el.getAttribute("aria-controls"));
      return list.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
    });
    must(gap >= 0 && gap < 16, `the list of ${id} opens ${Math.round(gap)}px below its field`);
    await this.click(`${id}-option`, option);
  }
  /** The text field inside a component with a test id. */
  field = (id) => this.at(id).locator("input").first();
  shown = (id, options) => this.at(id, options).first().isVisible();
  see = (id, options) => this.at(id, options).first().waitFor();
  gone = (id, options) => this.at(id, options).first().waitFor({ state: "hidden" });
  text = (id, options) => this.at(id, options).first().textContent().then((text) => text.replace(/\s+/g, " ").trim());

  async search(q) {
    const box = this.at(this.onPage ? "full-search" : "search-input").first();
    await box.fill(q);
    await this.page.waitForTimeout(700);
  }
  /** Whichever is drawn: the table and the list name the same control differently. */
  either = (...ids) => this.page.locator(ids.map((id) => `[data-testid="${id}"]`).join(", "));
  selectAll = () => this.either("table-select-all", "list-select-all").first().click();
  /** A row by the item's own name; its box or its location may carry the same words. */
  row(name) {
    const title = this.page.getByText(name, { exact: true }).and(this.either("table-name", "row-name"));
    return this.either("table-row", "list-row").filter({ has: title }).first();
  }
  /** Hold a phone sideways or upright; the page then shows the table or the list. */
  async turn(sideways) {
    const [width, height] = SURFACES[this.surface].size;
    await this.page.setViewportSize(sideways ? { width: height, height: width } : { width, height });
    // Not `see`: an open filter panel leaves the rows no height.
    await this.at(sideways ? "full-table" : "full-list").first().waitFor({ state: "attached" });
    await this.page.waitForTimeout(400);
  }
  /** Find an item by its name and return its row, with the hover actions showing on a wide screen. */
  async find(name) {
    await this.search(name);
    const row = this.row(name);
    await row.waitFor();
    if (!this.touch) await row.hover();
    return row;
  }
  async rowMenu(name, entry) {
    const row = await this.find(name);
    await row.locator('[data-testid="overflow-trigger"]').click();
    await this.click("overflow-item", { data: { id: entry } });
  }
  async menu(entry) {
    await this.at(this.onPage ? "full-overflow" : "card-overflow").first().locator("button").first().click();
    await this.click("overflow-item", { data: { id: entry } });
  }
  add = () => this.click(this.onPage ? "full-add-item" : "add-item");
  /** Open the read sheet, which only a phone has. */
  async openSheet(name) {
    await (await this.find(name)).locator('[data-testid="row-name"]').click();
    await this.see("sheet-name");
  }
  /** Close the sheet, from however many items deep. */
  async closeSheet() {
    while (await this.shown("sheet-back-to")) await this.click("sheet-back-to");
    await this.click("sheet-close");
    await this.gone("sheet-name");
  }
  /** Open the form on an item, the way each surface does it. */
  async edit(name) {
    if (this.touch) {
      await this.openSheet(name);
      await this.click("sheet-edit-details");
    } else {
      const row = await this.find(name);
      await row.locator('[data-testid="table-edit"], [data-testid="row-edit"]').click();
    }
    await this.see("editor-name");
  }
  /** Leave an unchanged form; on a phone that is back to the sheet, and then out of it. */
  async cancel() {
    await this.click("editor-cancel");
    await this.gone("editor-name");
    if (this.touch) await this.closeSheet();
  }
  async save() {
    await this.click("editor-save");
    await this.gone("editor-save");
  }
  close = () => this.page.context().close();
}

// --- checks ------------------------------------------------------------------
export function must(condition, detail) {
  if (!condition) throw new Error(typeof detail === "string" ? detail : `got ${JSON.stringify(detail)}`);
}

/** Wait until `read` answers something true; the server is a moment behind the click. */
export async function until(read, detail = "never became true", ms = 6000) {
  const end = Date.now() + ms;
  let value;
  do {
    value = await read();
    if (value) return value;
    await sleep(120);
  } while (Date.now() < end);
  throw new Error(typeof detail === "function" ? JSON.stringify(await detail()) : detail);
}

/**
 * For checks that change one shared list, such as the statuses: they take turns, in every engine's run at once.
 * Another one's change would move the rows under the pointer.
 */
export async function inTurn(body) {
  const lock = `${OUT}turn`;
  const taken = () => {
    try {
      mkdirSync(lock);
      return true;
    } catch {
      // Left behind by a run that was stopped.
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 90000) rmSync(lock, { recursive: true });
      return false;
    }
  };
  while (!taken()) await sleep(200);
  try {
    return await body();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/**
 * A browser and its checks. `check(name, surfaces, body)` runs `body(ui, N)` on a fresh page of each surface; `N`
 * is that check's own prefix for names, and everything named with it is removed again.
 */
export async function suite(title, { parallel = engine === "chromium" ? 5 : 3 } = {}) {
  const api = await connect();
  const browser = await launch();
  const checks = [];
  return {
    api,
    check(name, surfaces, body, options) {
      for (const surface of surfaces) {
        const N = `${engine.slice(0, 2)}${title[0]}${surface}${checks.length}x`;
        const run = async () => {
          const ui = await visit(browser, surface, options);
          try {
            await body(ui, N);
            must(!ui.errors.length, `page errors: ${ui.errors.slice(0, 2).join(" | ")}`);
          } catch (error) {
            await ui.page.screenshot({ path: `${OUT}fail-${N}.png` }).catch(() => {});
            throw error;
          } finally {
            await ui.close();
            await api.clean(N);
          }
        };
        checks.push({ name: `${engine} ${surface}: ${name}`, run });
      }
    },
    /** Words on the command line pick the checks whose name has them all. */
    async run() {
      const words = process.argv.slice(2);
      const wanted = checks.filter((entry) => words.every((word) => entry.name.includes(word)));
      await runChecks(`${title} ${engine}`, wanted, { parallel });
      if (!words.length) saveUsage(`${title}-${engine}`);
      await browser.close();
      api.close();
    },
  };
}

/** Run named checks, a few at a time. Each prints PASS or FAIL; the process exits 1 if one failed. */
export async function runChecks(title, checks, { parallel = 1 } = {}) {
  const queue = [...checks];
  const failed = [];
  const started = Date.now();
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      for (let check = queue.shift(); check; check = queue.shift()) {
        try {
          await check.run();
          console.log(`PASS ${check.name}`);
        } catch (error) {
          failed.push(check.name);
          console.log(`FAIL ${check.name} :: ${String(error.message).split("\n").slice(0, 4).join(" ").slice(0, 400)}`);
        }
      }
    }),
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${title}: ${checks.length - failed.length} passed, ${failed.length} failed, ${seconds} s`);
  if (failed.length) process.exitCode = 1;
}
