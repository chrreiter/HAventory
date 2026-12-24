// What people do wrong, and what goes wrong around them: bad input, double presses, leaving too early, a lost
// connection, somebody else editing at the same time, wrong files, tiny screens.
//
//   instance.sh browser misuse.mjs [words of a check's name]      BROWSER=chromium|firefox|webkit
//   instance.sh browser misuse.mjs restart                        a form open on every surface while Home Assistant restarts
import { base, connect, engine, launch, must, runChecks, sleep, suite, until, visit } from "./lib.mjs";

const ALL = ["page", "card", "phone", "column"];
const ONE_OF_EACH = ["page", "column"];

/** What Home Assistant does to a page when the connection drops, and when a phone sleeps for five minutes. */
const HAPPENS = {
  drop: () =>
    new Promise((done) => {
      const { connection } = document.querySelector("home-assistant").hass;
      let back;
      connection.suspendReconnectUntil(new Promise((resolve) => (back = resolve)));
      connection.suspend();
      setTimeout(back, 1500);
      setTimeout(done, 3500);
    }),
  sleep: () =>
    new Promise((done) => {
      const main = document.querySelector("home-assistant").shadowRoot.querySelector("home-assistant-main");
      const holder = main.shadowRoot.querySelector("partial-panel-resolver");
      const { connection } = document.querySelector("home-assistant").hass;
      const page = holder.lastChild;
      let back;
      connection.suspendReconnectUntil(new Promise((resolve) => (back = resolve)));
      page.remove();
      connection.suspend();
      setTimeout(() => {
        holder.appendChild(page);
        back();
      }, 3000);
      setTimeout(done, 5500);
    }),
};

const stillTyping = async (ui, id, text) =>
  must((await ui.at(id).first().inputValue({ timeout: 2000 }).catch(() => null)) === text, `"${text}" is gone from ${id}`);

if (process.argv[2] === "restart") {
  await restart();
  process.exit();
}

const { api, check, run } = await suite("misuse");
const named = async (name) => (await api.items(name)).filter((item) => item.name === name);
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// --- typing --------------------------------------------------------------------
check("no name, or only blanks", ONE_OF_EACH, async (ui, N) => {
  await ui.add();
  await ui.fill("editor-description", `${N} text`);
  for (const name of ["", "   "]) {
    await ui.fill("editor-name", name);
    await ui.click("editor-save");
    await ui.see("editor-name-error");
  }
  await stillTyping(ui, "editor-description", `${N} text`);
  must(!(await api.items(`${N} text`)).length, "an item without a name was stored");
  await ui.fill("editor-name", `  ${N} ok  `);
  await ui.save();
  must((await named(`${N} ok`)).length === 1, "not stored once it had a name");
});

check("amounts nobody can have", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} screws`, { quantity: 7 });
  await ui.edit(`${N} screws`);
  for (const [field, stored] of [["editor-quantity", "quantity"], ["editor-low-stock", "low_stock_threshold"]]) {
    for (const typed of ["-1", "3.5", "1e5", "99999999999", "abc"]) {
      if (!(await ui.shown("editor-name"))) {
        if (await ui.shown("sheet-close")) await ui.closeSheet();
        await ui.edit(`${N} screws`);
      }
      await ui.at(field).first().fill("");
      await ui.at(field).first().pressSequentially(typed);
      await ui.click("editor-save");
      await sleep(500);
      const now = (await api.get(id))[stored];
      must(now === null || (Number.isInteger(now) && now >= 0), `${field} "${typed}" stored ${now}`);
      // Still open means refused, and then it says why.
      if (await ui.shown("editor-save")) {
        const words = await ui.at("editor-save").first().evaluate((el) => el.getRootNode().textContent);
        must(/whole number|too large|at least|cannot|must|number/i.test(words), `${field} "${typed}" was refused without a word`);
      }
      await api.send("haventory/item/update", { item_id: id, quantity: 7, low_stock_threshold: null });
      await sleep(300);
    }
  }
});

check("Save, and yes to Delete, pressed three times", ALL, async (ui, N) => {
  await ui.add();
  await ui.fill("editor-name", `${N} once`);
  await ui.at("editor-save").first().click({ clickCount: 3 });
  await until(async () => (await named(`${N} once`)).length, "not stored");
  await sleep(700);
  must((await named(`${N} once`)).length === 1, "stored more than once");
  await ui.gone("editor-save");
  await ui.edit(`${N} once`);
  await ui.click("editor-delete");
  await ui.at("confirm-accept").first().click({ clickCount: 3 });
  await until(async () => !(await named(`${N} once`)).length, "not deleted");
  must(!(await ui.shown("banner")), "an error after a delete that worked");
});

check("Save double-clicked: the row beneath stays as it is", ALL, async (ui, N) => {
  // The demo household; what the other checks make comes and goes meanwhile.
  const others = async () =>
    JSON.stringify((await api.send("haventory/export")).items.filter(({ name }) => !/^\w{2}m(page|phone|card|column)\d/.test(name)));
  const before = await others();
  for (const side of [0.15, 0.5, 0.85]) {
    await ui.add();
    await ui.fill("editor-name", `${N} ${side}`);
    const box = await ui.at("editor-save").first().boundingBox();
    await ui.page.mouse.move(box.x + box.width * side, box.y + box.height / 2);
    for (const clickCount of [1, 2]) {
      await ui.page.mouse.down({ clickCount });
      await ui.page.mouse.up({ clickCount });
      await sleep(150);
    }
    await until(async () => (await named(`${N} ${side}`)).length, "not stored");
    await ui.gone("editor-save");
  }
  must((await others()) === before, "the second click changed another item");
});

check("Add pressed again and again, menus opened over each other", ALL, async (ui) => {
  for (let k = 0; k < 4; k++) {
    await ui.add();
    await ui.page.keyboard.press("Escape");
  }
  for (const entry of ["import", "organize", "diagnostics"]) {
    await ui.menu(entry);
    await sleep(150);
    await ui.page.keyboard.press("Escape");
    await sleep(150);
  }
  await ui.add();
  await ui.see("editor-name");
});

check("text that looks like code, Arabic, emoji, one endless word", ALL, async (ui, N) => {
  const evil = `${N} <img src=x onerror=window.__pwn=1>`;
  const long = `${N}${"w".repeat(100)}`;
  const place = await api.send("haventory/location/create", { name: `${N}${"l".repeat(70)}<svg onload=window.__pwn=1>` });
  await api.create(evil, {
    description: "<script>window.__pwn=1</script> [x](javascript:alert(1))", category: `${N}<b onclick=x>`,
    tags: ["<svg/onload=window.__pwn=1>", "t".repeat(60)], custom_fields: { "<i>k</i>": "javascript:alert(1)" }, location_id: place.id,
  });
  await api.create(long, { category: "c".repeat(60), location_id: place.id, checkouts: [{ quantity: 1, note: "n".repeat(200) }] });
  await api.create(`${N} مرحبا بالعالم 🔨👩‍👩‍👧`);
  for (const name of [evil, long, `${N} مرحبا بالعالم 🔨👩‍👩‍👧`]) {
    await ui.search(N);
    await ui.row(name).waitFor();
    await fits(ui, "list");
    await ui.edit(name);
    await stillTyping(ui, "editor-name", name);
    await fits(ui, "form");
    await ui.cancel();
  }
  await ui.menu("organize");
  await sleep(500);
  await fits(ui, "organize");
  must(!(await ui.page.evaluate(() => window.__pwn)), "text ran as code");
});

/** Nothing of ours reaches past the window, and the page itself does not scroll sideways. */
async function fits(ui, where) {
  await sleep(200);
  const wide = await ui.page.evaluate(() => {
    const out = [];
    const walk = (root, scrolls) => {
      for (const el of root.children) {
        const style = getComputedStyle(el);
        // What sits in a box that scrolls or cuts off may be wider than the window.
        const inner = scrolls || /auto|scroll|hidden|clip/.test(style.overflowX);
        const box = el.getBoundingClientRect();
        if (!scrolls && box.width && box.right > innerWidth + 1) out.push(`${el.localName}.${el.className?.baseVal ?? el.className} ${Math.round(box.right)}`);
        walk(el, inner);
        if (el.shadowRoot) walk(el.shadowRoot, inner);
      }
    };
    const find = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (/^haventory-(panel|card)$/.test(el.localName)) return el;
        const found = el.shadowRoot && find(el.shadowRoot);
        if (found) return found;
      }
      return null;
    };
    walk(find(document).shadowRoot, false);
    if (document.scrollingElement.scrollWidth > innerWidth + 1) out.push("the page scrolls sideways");
    return out.slice(0, 3);
  });
  must(!wide.length, `${where} is wider than ${ui.page.viewportSize().width} px: ${wide.join(", ")}`);
}

check("a very small screen in German", ["phone", "column"], async (ui) => {
  await ui.page.setViewportSize({ width: 320, height: 480 });
  await fits(ui, "list");
  await ui.click(ui.onPage ? "full-filters-toggle" : "filter-toggle");
  await fits(ui, "filters");
  await ui.click(ui.onPage ? "full-panel-cancel" : "sheet-cancel");
  await ui.add();
  for (const id of ["editor-cf-add", "editor-add-inspection", "editor-add-reminder", "editor-checked-out"]) await ui.click(id);
  await fits(ui, "form");
  await ui.click("editor-cancel");
  if (await ui.shown("confirm-accept")) await ui.click("confirm-accept");
  for (const entry of ["organize", "import", "diagnostics"]) {
    await ui.menu(entry);
    await fits(ui, entry);
    await ui.page.keyboard.press("Escape");
    await sleep(300);
  }
}, { locale: "de-DE" });

// --- leaving, losing the connection --------------------------------------------------
check("leaving with unsaved text: the menu, Back, reload", ["page"], async (ui, N) => {
  const { page } = ui;
  const away = () => page.locator('ha-sidebar [href="/calendar"]').first().click();
  // Saved, or typed and erased again: nothing to ask about.
  await ui.add();
  await ui.fill("editor-name", "x");
  await ui.fill("editor-name", "");
  await away();
  await page.waitForURL(/calendar/);
  await ui.gone("editor-name");
  await ui.open();
  await ui.add();
  await ui.fill("editor-name", `${N} unsaved`);
  await away();
  await ui.click("confirm-cancel");
  await stillTyping(ui, "editor-name", `${N} unsaved`);
  // The browser's own question, answered with "stay".
  ui.leave = false;
  await page.reload({ timeout: 2500 }).catch(() => {});
  must(ui.dialogs.includes("beforeunload"), "a reload threw the text away without asking");
  await stillTyping(ui, "editor-name", `${N} unsaved`);
  ui.leave = true;
  await away();
  await ui.click("confirm-accept");
  // The address changes before the page does.
  await ui.gone("editor-name");
  await page.goBack();
  await ui.see("showing-count").catch(() => ui.see("full-footer"));
  must(!(await ui.shown("editor-name")), "the thrown-away form came back");
});

for (const [how, words] of [["drop", "the connection drops while typing"], ["sleep", "the phone sleeps while typing"]]) {
  check(words, ALL, async (ui, N) => {
    const { id } = await api.create(`${N} thing`);
    for (const form of ["new", "edit"]) {
      if (form === "edit") await ui.edit(`${N} thing`);
      else {
        await ui.search(N);
        await ui.add();
        await ui.fill("editor-name", `${N} fresh`);
      }
      await ui.fill("editor-description", `${form} ${how}`);
      await ui.page.evaluate(HAPPENS[how]);
      await stillTyping(ui, "editor-description", `${form} ${how}`);
      await ui.save();
      const stored = form === "edit" ? await api.get(id) : await until(async () => (await named(`${N} fresh`))[0], "not stored");
      must(stored.description === `${form} ${how}`, stored.description);
      if (await ui.shown("sheet-close")) await ui.closeSheet();
    }
    // The list is live again: a change made elsewhere arrives by itself.
    await ui.search(N);
    await api.send("haventory/item/update", { item_id: id, name: `${N} renamed` });
    await ui.row(`${N} renamed`).waitFor();
    await api.action("haventory.item_update", { item_id: id, name: `${N} by an action` });
    await ui.row(`${N} by an action`).waitFor();
  });
}

check("no connection: it says so, and the button brings it back", ONE_OF_EACH, async (ui, N) => {
  await ui.page.evaluate(() => {
    const { connection } = document.querySelector("home-assistant").hass;
    // A short gap is not worth a word; after about five seconds the card says so.
    connection.suspendReconnectUntil(new Promise((resolve) => setTimeout(resolve, 7000)));
    connection.suspend();
  });
  await ui.click("degraded-reconnect");
  await ui.gone("degraded-offline");
  // Asking while still offline leaves a line in Home Assistant's log, no more.
  ui.errors = ui.errors.filter((text) => !/unhandled promise|uncaught exception: Object|"log":/i.test(text));
  await api.create(`${N} later`);
  await ui.search(N);
  await ui.row(`${N} later`).waitFor();
});

check("part of the page does not load: it says so, and reload helps", ["phone"], async (ui) => {
  const { page } = ui;
  await page.route("**/haventory_static/chunks/runtime-*", (route) => route.abort());
  await page.reload();
  await ui.see("placeholder-reload");
  await ui.click("panel-placeholder-menu");
  await page.keyboard.press("Escape");
  await sleep(400);
  await page.unroute("**/haventory_static/chunks/runtime-*");
  await ui.click("placeholder-reload");
  await ui.see("full-footer");
  ui.errors = ui.errors.filter((text) => !/chunks\/|dynamically imported|Failed to load|Importing a module/i.test(text));
});

// --- two people at once ---------------------------------------------------------------
check("somebody else changes the item under the open form", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} bike`, { quantity: 1 });
  await ui.edit(`${N} bike`);
  await ui.fill("editor-description", "mine");
  await api.send("haventory/item/update", { item_id: id, quantity: 9 });
  await sleep(600);
  await stillTyping(ui, "editor-description", "mine");
  await ui.click("editor-save");
  // Either it was put together, or it asks; nothing is lost without a word.
  await until(async () => (await api.get(id)).description === "mine" || (await ui.shown("banner-entry")) || (await ui.shown("editor-error")), "neither saved nor said");
  if ((await api.get(id)).description !== "mine") await ui.click("banner-reapply");
  await until(async () => (await api.get(id)).description === "mine", () => api.get(id));
  must((await api.get(id)).quantity === 9, "the other person's change was undone");
});

check("somebody else deletes the item under the open form", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} chair`);
  await ui.edit(`${N} chair`);
  await ui.fill("editor-description", "typed for ten minutes");
  await api.send("haventory/item/delete", { item_id: id });
  await until(async () => (await ui.shown("deleted-notice")) || (await ui.shown("editor-name")), "the form vanished without a word");
  if (await ui.shown("editor-name")) {
    await ui.click("editor-save");
    await sleep(700);
    must((await ui.shown("editor-error")) || (await ui.shown("banner-entry")) || (await ui.shown("deleted-notice")), "saving a deleted item said nothing");
  }
  await ui.click("deleted-notice-dismiss");
  await ui.gone("deleted-notice");
});

check("somebody else deletes what is selected, filtered or open", ["page", "phone"], async (ui, N) => {
  const [a, b] = [await api.create(`${N} a`, { category: `${N} cat` }), await api.create(`${N} b`, { category: `${N} cat` })];
  await ui.search(N);
  await ui.menu("select-items");
  await ui.selectAll();
  await api.send("haventory/item/delete", { item_id: a.id });
  await ui.row(`${N} a`).waitFor({ state: "detached" });
  await ui.click("bulk-action", { data: { action: "check-out" } });
  await ui.click("checkout-confirm");
  await until(async () => (await api.get(b.id)).checked_out, "the remaining one was not checked out");
  await ui.click("exit-selection");
  await api.send("haventory/item/delete", { item_id: b.id });
  await ui.see("empty-state");
  await ui.click("empty-action");
  await ui.gone("empty-state");
});

check("two people write in the same field: look, insist, or let go", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} shed key`, { description: "first" });
  const text = async () => (await api.get(id)).description;
  // Only while the news of their change is still on its way is there anything to ask; so it comes late.
  let late = null;
  let deliver;
  const isNews = (message) => message.result?.items || message.event?.action === "updated";
  await ui.page.routeWebSocket(/api\/websocket/, (socket) => {
    deliver = (message) => socket.send(JSON.stringify(message));
    // One frame can carry several messages.
    socket.connectToServer().onMessage((data) => {
      for (const message of [JSON.parse(data)].flat()) late && isNews(message) ? late.push(message) : deliver(message);
    });
  });
  await ui.open();
  for (const way of ["banner-view-latest", "banner-reapply", "banner-dismiss"]) {
    await ui.edit(`${N} shed key`);
    await ui.fill("editor-description", `mine ${way}`);
    late = [];
    await api.send("haventory/item/update", { item_id: id, description: `theirs ${way}` });
    await ui.click("editor-save");
    await ui.see(way);
    late.forEach(deliver);
    late = null;
    await ui.click(way);
    if (way === "banner-reapply") await until(async () => (await text()) === `mine ${way}`, text);
    else {
      must((await text()) === `theirs ${way}`, "the other person's text was overwritten without a yes");
      if (way === "banner-dismiss") await stillTyping(ui, "editor-description", `mine ${way}`);
    }
    if (await ui.shown("editor-cancel")) {
      await ui.click("editor-cancel");
      await sleep(200);
      if (await ui.shown("confirm-accept")) await ui.click("confirm-accept");
    }
    if (await ui.shown("sheet-close")) await ui.closeSheet();
    await ui.gone("editor-name");
  }
});

// --- what cannot be --------------------------------------------------------------------
check("a second status of the same name", ONE_OF_EACH, async (ui) => {
  await ui.menu("organize");
  await ui.click("organize-tab", { text: "Statuses" });
  const before = (await api.send("haventory/status/list")).length;
  for (const label of ["ok", " OK  ", "needs repair", ""]) {
    await ui.click("organize-new-status");
    await ui.fill("status-label", label);
    must(await ui.at("status-save").first().isDisabled(), `"${label}" can be saved`);
    if (label) await ui.page.getByText(/already exists/).first().waitFor();
    await ui.click("status-cancel");
  }
  must((await api.send("haventory/status/list")).length === before, "it was made");
});

check("a box into itself, or into its own contents", ONE_OF_EACH, async (ui, N) => {
  const box = await api.create(`${N} box`);
  await api.create(`${N} tin`, { container_id: box.id });
  await ui.edit(`${N} box`);
  await ui.click("editor-location");
  await ui.fill("item-search-input", N, { within: ui.at("editor-location-inside").first() });
  await sleep(900);
  const offered = await ui.at("item-search-result", { within: ui.at("editor-location-inside").first() }).allTextContents();
  must(!offered.some((text) => text.includes(`${N} box`) || text.includes(`${N} tin`)), offered);
});

check("checking out more than there is, and back to a day long past", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} tent`, { quantity: 2 });
  if (ui.touch) {
    await ui.openSheet(`${N} tent`);
    await ui.click("sheet-check-out");
  } else await ui.rowMenu(`${N} tent`, "check-out");
  const confirm = ui.at("checkout-confirm").first();
  /** It does nothing, and looks it. */
  const dead = async () => (await confirm.isDisabled()) && (await confirm.evaluate((el) => getComputedStyle(el).opacity)) < 0.8;
  await ui.fill("checkout-quantity", 99);
  await until(dead, "99 of 2 can be checked out, or the button looks as if");
  await ui.fill("checkout-quantity", 2);
  await ui.fill("checkout-date", "");
  await until(dead, "a cleared date can be confirmed, or the button looks as if");
  await ui.click("checkout-cancel");
  await api.send("haventory/item/check_out", { item_id: id, due_date: day(-400) });
  await ui.search(`${N} tent`);
  await ui.row(`${N} tent`).waitFor();
});

// --- files ---------------------------------------------------------------------------------
check("two quick taps on one item over a slow connection", ["phone", "column"], async (ui, N) => {
  const { id } = await api.create(`${N} chairs`, { quantity: 6 });
  for (const note of ["Alex", "Kim", "Sam"]) {
    await api.send("haventory/item/check_out", { item_id: id, quantity: 2, checkout_note: note });
  }
  await ui.openSheet(`${N} chairs`);
  await ui.page.evaluate(() => {
    const { connection } = document.querySelector("home-assistant").hass;
    const send = connection.sendMessagePromise.bind(connection);
    connection.sendMessagePromise = async (message) => {
      await new Promise((done) => setTimeout(done, 700));
      return send(message);
    };
  });
  // The second tap goes where its button was before the first: nothing may move under the finger.
  const second = ui.at("sheet-check-in-one").nth(1);
  await second.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await second.boundingBox();
  await ui.click("sheet-check-in-one");
  await ui.page.touchscreen.tap(x + width / 2, y + height / 2);
  const left = async () => (await api.get(id)).checkouts.map((checkout) => checkout.note);
  await until(async () => (await left()).join() === "Sam", left);
  await ui.click("sheet-check-in-one");
  await until(async () => (await left()).length === 0, left);
  must(!(await ui.page.locator("hv-banner:visible").count()), "a banner blames somebody else");
});

check("files that are no photos, broken, empty or too large", ONE_OF_EACH, async (ui, N) => {
  const { id } = await api.create(`${N} camera`);
  await ui.edit(`${N} camera`);
  const cases = {
    "empty.png": ["image/png", Buffer.alloc(0)],
    "page.png": ["image/png", Buffer.from("<html><script>alert(1)</script>")],
    "huge.jpg": ["image/jpeg", Buffer.alloc(9 * 1024 * 1024, 7)],
    "tool.exe": ["application/x-msdownload", Buffer.from("MZ")],
  };
  for (const [name, [mimeType, buffer]] of Object.entries(cases)) {
    await ui.at("editor-photo-input").first().setInputFiles({ name, mimeType, buffer });
    const line = ui.at("editor-upload", { text: name }).first();
    await until(async () => /not|could|over|empty|cannot/i.test((await line.textContent().catch(() => "")) ?? ""), `nothing said about ${name}`, 8000);
    if (await ui.shown("editor-upload-retry")) await ui.click("editor-upload-retry");
    while (await ui.shown("editor-upload-dismiss")) await ui.click("editor-upload-dismiss");
  }
  must(!(await api.get(id)).attachments.length, "one of them was stored");
});

check("importing an 8 MB file that is no backup", ["page"], async (ui) => {
  await ui.menu("import");
  await ui.click("import-source", { text: /file/i });
  const buffer = Buffer.from(JSON.stringify({ items: "x".repeat(8 * 1024 * 1024) }));
  const started = Date.now();
  await ui.at("import-file").first().setInputFiles({ name: "big.json", mimeType: "application/json", buffer });
  await ui.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await ui.click("import-preview");
  await until(async () => (await ui.shown("import-errors")) || (await ui.shown("import-parse-error")) || (await ui.shown("import-error")), "no answer to a wrong file", 15000);
  must(Date.now() - started < 15000, "the page was frozen");
});

// --- the keyboard alone -----------------------------------------------------------------------
check("add and find an item without a mouse", ["page", "card"], async (ui, N) => {
  const { keyboard } = ui.page;
  const focused = () =>
    ui.page.evaluate(() => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el?.dataset?.testid ?? el?.closest?.("[data-testid]")?.dataset.testid ?? el?.localName;
    });
  const box = ui.at(ui.onPage ? "full-search" : "search-input").first();
  await box.focus();
  const add = ui.onPage ? "full-add-item" : "add-item";
  let at = "";
  for (let k = 0; k < 40 && at !== add; k++) {
    await keyboard.press(ui.onPage ? "Tab" : "Shift+Tab");
    at = await focused();
  }
  must(at === add, `Tab never reached Add, last was ${at}`);
  await keyboard.press("Enter");
  await ui.see("editor-name");
  await until(async () => (await focused()) === "editor-name", focused);
  await keyboard.type(`${N} typed`);
  await keyboard.press("Control+Enter");
  await until(async () => (await named(`${N} typed`)).length === 1, "Ctrl+Enter did not save");
  await ui.gone("editor-name");
});

await run();

// --- Home Assistant restarts ---------------------------------------------------------------------
async function restart() {
  let server = await connect();
  const browser = await launch();
  const open = await Promise.all(
    ALL.map(async (surface) => {
      const ui = await visit(browser, surface);
      await ui.add();
      await ui.fill("editor-name", `restart ${surface}`);
      return { surface, ui };
    }),
  );
  await server.action("homeassistant.restart").catch(() => {});
  server.close();
  await sleep(8000);
  server = await until(async () => {
    const again = await connect().catch(() => null);
    return again && ((await again.refusal("haventory/stats")) ? null : again);
  }, "Home Assistant did not come back", 90000);
  await sleep(5000);
  await runChecks(
    `misuse restart ${engine}`,
    open.map(({ surface, ui }) => ({
      name: `${engine} ${surface}: a restart keeps the open form, and it saves`,
      async run() {
        const name = `restart ${surface}`;
        await stillTyping(ui, "editor-name", name);
        await ui.save();
        await until(async () => (await server.items(name)).length === 1, "not stored after the restart");
        await server.clean(name);
        await ui.search(name);
        await ui.see("empty-state");
      },
    })),
  );
  await browser.close();
  server.close();
}
