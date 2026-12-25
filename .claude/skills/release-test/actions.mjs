// Everything a person can do in the card and on the sidebar page, through the real controls. Each step is
// checked against the server, not against the screen alone.
//
//   instance.sh browser actions.mjs [words of a check's name]      BROWSER=chromium|firefox|webkit
import { readFileSync } from "node:fs";
import { inTurn, must, sleep, suite, until } from "./lib.mjs";

const { api, check, run } = await suite("actions");
const WIDE = ["page", "card"];
const TOUCH = ["phone", "column"];

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC",
  "base64",
);
const png = (name) => ({ name, mimeType: "image/png", buffer: PNG });
const pdf = (name) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") });
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const only = async (name) => (await api.items(name)).find((item) => item.name === name);
const areaId = async (name) => (await api.send("haventory/area/list")).find((area) => area.name === name)?.id;
const locations = () => api.send("haventory/location/list");

// --- the form ----------------------------------------------------------------
check("add an item with every field", [...WIDE, ...TOUCH], async (ui, N) => {
  const friend = await api.create(`${N} friend`);
  await ui.add();
  await ui.fill("editor-name", `${N} drill`);
  await ui.fill("editor-quantity", 4);
  await ui.fill("editor-low-stock", 2);
  await ui.fill("editor-description", "Line 1\nLine 2 äöü 🔧");
  await ui.click("editor-category-toggle");
  await ui.click("editor-category-option", { text: "Tools" });
  await ui.field("editor-tags").fill("one, two ;three");
  await ui.page.keyboard.press("Enter");
  await ui.click("chip-remove", { within: ui.at("editor-tags").first() });
  await ui.choose("editor-status", { data: { value: "needs_repair" } });
  await ui.click("editor-location");
  await ui.click("tree-area-twisty", { within: ui.at("editor-location-tree").first() });
  await ui.click("tree-area-twisty", { within: ui.at("editor-location-tree").first() });
  await ui.click("tree-row", { text: "Workbench", within: ui.at("editor-location-tree").first() });
  // One custom field of each kind, and one taken out again.
  for (const [key, type, value] of [["serial", "string", "SN-1"], ["watts", "number", "750"], ["bought", "date", "2026-01-31"], ["lent", "boolean", null], ["oops", "string", "x"]]) {
    await ui.click("editor-cf-add");
    const row = ui.at("editor-cf-row").last();
    await ui.at("editor-cf-key", { within: row }).fill(key);
    await ui.choose("editor-cf-type", { data: { value: type } }, { within: row });
    if (value === null) await ui.at("editor-cf-value", { within: row }).click();
    else await ui.at("editor-cf-value", { within: row }).fill(value);
  }
  await ui.at("editor-cf-remove").last().click();
  // Two of the four go out, with a date and a note.
  await ui.click("editor-checked-out");
  await ui.click("checkout-more");
  await ui.click("checkout-offset");
  await ui.fill("checkout-note", "for Sam");
  await ui.click("checkout-confirm");
  await ui.fill("editor-due-date", day(3));
  await ui.click("editor-add-inspection");
  await ui.click("editor-inspection-offset");
  await ui.click("editor-inspection-offset-custom");
  await ui.field("editor-inspection-custom").fill("45");
  await ui.fill("editor-inspection-note", "by the electrician");
  await ui.click("editor-add-reminder");
  await ui.fill("editor-reminder-date", "2027-01-31");
  await ui.fill("editor-reminder-count", 2);
  await ui.choose("editor-reminder-unit", { data: { value: "weeks" } });
  await ui.fill("editor-reminder-note", "oil it");
  await ui.click("editor-related-open");
  await ui.fill("item-search-input", `${N} friend`, { within: ui.at("editor-related-search").first() });
  await ui.click("item-search-result", { text: `${N} friend` });
  await ui.click("chip-suggestion", { within: ui.at("editor-tags").first() });
  await ui.at("chip-remove", { within: ui.at("editor-tags").first() }).last().click();
  await ui.at("editor-name").first().focus();
  await ui.page.keyboard.press("Control+Enter");
  await ui.gone("editor-save");

  const item = await until(() => only(`${N} drill`), "not stored");
  must(item.quantity === 4 && item.low_stock_threshold === 2 && item.status === "needs_repair", item);
  must(item.category === "Tools" && item.tags.slice().sort().join() === "three,two", [item.category, item.tags]);
  must(item.description === "Line 1\nLine 2 äöü 🔧", item.description);
  must(item.location_path.display_path.endsWith("Workbench"), item.location_path);
  const { serial, watts, bought, lent, oops } = item.custom_fields;
  must(serial === "SN-1" && watts === 750 && bought === "2026-01-31" && lent === true && oops === undefined, item.custom_fields);
  const [out] = item.checkouts;
  must(out.quantity === 2 && out.due_date === day(3) && out.note === "for Sam", item.checkouts);
  must(item.inspections[0].date === day(45) && item.inspections[0].note === "by the electrician", item.inspections);
  const [reminder] = item.reminders;
  must(reminder.date === "2027-01-31" && reminder.interval.count === 2 && reminder.interval.unit === "weeks", reminder);
  must(item.related_ids[0] === friend.id, item.related_ids);
});

check("change what is out, and an inspection, in the form", ["page", "column"], async (ui, N) => {
  const { id } = await api.create(`${N} drill`, { quantity: 4, checkouts: [{ quantity: 1, note: "Sam" }], inspections: [{ date: day(9) }] });
  await ui.edit(`${N} drill`);
  await ui.fill("editor-checkout-quantity", 3);
  await ui.fill("editor-checkout-note", "Kim");
  await ui.fill("editor-inspection-date", "2027-05-05");
  await ui.save();
  const item = await until(async () => {
    const now = await api.get(id);
    return now.version > 1 && now;
  });
  must(item.checkouts[0].quantity === 3 && item.checkouts[0].note === "Kim" && item.inspections[0].date === "2027-05-05", item);
});

check("make a category in the form", [...WIDE, ...TOUCH], async (ui, N) => {
  await ui.add();
  await ui.fill("editor-name", `${N} tent`);
  await ui.click("editor-category-toggle");
  await ui.click("editor-category-hint");
  await ui.fill("editor-category", `${N} Camping`);
  await ui.click("editor-category-new");
  await ui.save();
  const item = await until(() => only(`${N} tent`), "not stored");
  must(item.category === `${N} Camping`, item.category);
  // The next item is offered it, and in another spelling it is not new.
  await ui.add();
  await ui.fill("editor-category", `${N} camping`);
  await ui.at("editor-category-option").first().waitFor();
  must(!(await ui.shown("editor-category-new")), "an existing category was offered as new");
  await ui.click("editor-cancel");
  await ui.click("confirm-accept");
});

check("walk a long category list with the arrow keys", ["page", "column"], async (ui) => {
  await ui.add();
  const field = ui.at("editor-category").first();
  await field.focus();
  await ui.see("editor-category-option");
  const seen = new Set();
  // Other checks add categories meanwhile, so follow the cursor and do not count rows.
  for (let k = 0; k < 12; k++) {
    await field.press("ArrowDown");
    const { id, inView } = await field.evaluate((el) => {
      const row = el.getRootNode().getElementById(el.getAttribute("aria-activedescendant"));
      const [own, list] = [row.getBoundingClientRect(), row.parentElement.getBoundingClientRect()];
      return { id: row.id, inView: own.top >= list.top - 1 && own.bottom <= list.bottom + 1 };
    });
    must(inView, `${id} is out of view`);
    seen.add(id);
  }
  must(seen.size > 6, `only ${seen.size} categories, which need no scrolling`);
});

check("take every field out again", [...WIDE, ...TOUCH], async (ui, N) => {
  const friend = await api.create(`${N} friend`);
  const { id } = await api.create(`${N} saw`, {
    quantity: 2, low_stock_threshold: 1, category: "Tools", tags: ["a"], description: "x", related_ids: [friend.id],
    custom_fields: { serial: "1" }, checkouts: [{ quantity: 1, note: "n" }], inspections: [{ date: day(9) }], reminders: [{ date: day(9) }],
  });
  await ui.edit(`${N} saw`);
  await ui.fill("editor-low-stock", "");
  await ui.fill("editor-description", "");
  await ui.fill("editor-category", "");
  await ui.click("chip-remove", { within: ui.at("editor-tags").first() });
  await ui.click("editor-cf-remove");
  await ui.click("editor-check-in");
  await ui.click("editor-inspection-remove");
  await ui.click("editor-reminder-remove");
  await ui.click("editor-related-remove");
  await ui.save();
  const item = await until(async () => {
    const now = await api.get(id);
    return now.version > 1 && now;
  });
  must(item.low_stock_threshold === null && !item.description && item.category === null && !item.tags.length, item);
  must(!Object.keys(item.custom_fields).length && !item.checkouts.length && !item.checked_out, item);
  must(!item.inspections.length && !item.reminders.length && !item.related_ids.length, item);
});

// In turn: two pages that make locations in one tree move each other's rows under the pointer.
check("file an item: area, new location, inside a box, nowhere", ["page", "column"], (ui, N) => inTurn(async () => {
  const box = await api.create(`${N} box`);
  const { id } = await api.create(`${N} screws`);
  const tree = () => ui.at("editor-location-tree").first();
  const place = async (pick, arrived) => {
    await ui.edit(`${N} screws`);
    await ui.click("editor-location");
    await pick();
    await ui.save();
    const item = await until(async () => {
      const now = await api.get(id);
      return arrived(now) && now;
    }, async () => api.get(id));
    if (ui.touch) await ui.click("sheet-close");
    return item;
  };
  const garage = await areaId("Garage");
  await place(() => ui.click("tree-area-select", { data: { area: garage }, within: tree() }), (item) => item.area_id === garage);
  await place(async () => {
    const add = ui.at("tree-add", { within: tree() }).first();
    if (!ui.touch) await ui.at("tree-row", { within: tree() }).first().hover();
    await add.click();
    await ui.fill("tree-create-name", `${N} drawer`);
    await ui.click("tree-create-submit");
    // The list stays open at the new row, whose + shows without looking for it.
    const made = ui.at("tree-row", { text: `${N} drawer`, within: tree() });
    await ui.click("tree-add", { within: made });
    await ui.fill("tree-create-name", `${N} tray`);
    await ui.click("tree-create-submit");
    await ui.see("tree-row", { text: `${N} tray`, within: tree() });
  }, ({ location_path: { display_path } }) => display_path.includes(`${N} drawer`) && display_path.endsWith(`${N} tray`));
  await place(async () => {
    const add = ui.at("tree-area-add", { within: tree() }).first();
    if (!ui.touch) await ui.at("tree-area-head", { within: tree() }).first().hover();
    await add.click();
    await ui.fill("tree-create-name", `${N} rack`);
    await ui.page.keyboard.press("Enter");
    await ui.see("tree-row", { text: `${N} rack`, within: tree() });
  }, (item) => item.location_path.display_path === `${N} rack`);
  await place(async () => {
    await ui.click("tree-create");
    await ui.choose("tree-create-area", { text: "Bedroom" });
    await ui.click("tree-place-here");
  }, (item) => item.area_id !== null && item.area_id !== garage && item.location_id === null);
  await place(async () => {
    await ui.fill("item-search-input", `${N} box`, { within: ui.at("editor-location-inside").first() });
    await ui.click("item-search-result", { text: `${N} box` });
  }, (item) => item.container_id === box.id);
  await place(() => ui.click("tree-all", { within: tree() }), (item) => !item.location_id && !item.area_id && !item.container_id);
  const made = (await locations()).filter((location) => location.name.startsWith(N));
  // The inner one first: a location that holds another is not deleted.
  for (const location of made.sort((a, b) => b.path.id_path.length - a.path.id_path.length)) {
    await api.send("haventory/location/delete", { location_id: location.id });
  }
}));

check("leaving a form: Escape, Cancel and ✕, with and without typing", [...WIDE, ...TOUCH], async (ui, N) => {
  const ways = [
    () => ui.page.keyboard.press("Escape"),
    () => ui.click("editor-cancel"),
    () => ui.click(ui.touch ? "add-sheet-close" : "editor-close"),
  ];
  for (const leave of ways) {
    await ui.add();
    await ui.see("editor-name");
    await sleep(300);
    await leave();
    await ui.gone("editor-name");
    await ui.add();
    await ui.fill("editor-name", `${N} unsaved`);
    await leave();
    await ui.click("confirm-cancel");
    must((await ui.at("editor-name").first().inputValue()) === `${N} unsaved`, "the text was lost on staying");
    await leave();
    await ui.click("confirm-accept");
    await ui.gone("editor-name");
  }
  must(!(await only(`${N} unsaved`)), "stored although it was discarded");
});

check("copy the id, delete from the form", [...WIDE, ...TOUCH], async (ui, N) => {
  await api.create(`${N} gone`);
  await ui.edit(`${N} gone`);
  await ui.click("editor-copy-id");
  await until(async () => /copied/i.test(await ui.text("editor-copy-id")), "the button never said copied");
  await ui.click("editor-delete");
  await ui.click("confirm-cancel");
  must(await only(`${N} gone`), "deleted without a yes");
  await ui.click("editor-delete");
  await ui.click("confirm-accept");
  await until(async () => !(await only(`${N} gone`)), "still there");
});

// --- photos, documents ---------------------------------------------------------
check("photos and documents", ["page", "column"], async (ui, N) => {
  const { id } = await api.create(`${N} camera`);
  const files = async (kind) =>
    (await api.get(id)).attachments.filter((a) => a.kind === kind).sort((a, b) => a.order - b.order);
  await ui.edit(`${N} camera`);
  await ui.at("editor-photo-input").first().setInputFiles([png("a.png"), png("b.png")]);
  await until(async () => (await files("picture")).length === 2, "two photos expected");
  if (ui.touch) {
    await ui.at("editor-photo-camera-input").first().setInputFiles(png("c.png"));
  } else await ui.at("editor-photo-input").first().setInputFiles(png("c.png"));
  await until(async () => (await files("picture")).length === 3, "a third photo expected");
  const names = async () => (await files("picture")).map((a) => a.filename[0]).join("");
  await ui.at("editor-photo-make-cover").last().click();
  await until(async () => (await names()) === "cab", names);
  await ui.click("editor-photo-later");
  await until(async () => (await names()) === "acb", names);
  await ui.at("editor-photo-earlier").last().click();
  await until(async () => (await names()) === "abc", names);
  await ui.click("editor-photo-open");
  await ui.click("lightbox-next");
  await ui.click("lightbox-prev");
  must(/1.*3/.test(await ui.text("lightbox-counter")), await ui.text("lightbox-counter"));
  await ui.click("lightbox-close");
  await ui.click("editor-photo-remove");
  await ui.click("confirm-cancel");
  await ui.click("editor-photo-remove");
  await ui.click("confirm-accept");
  await until(async () => (await names()) === "bc", names);
  await ui.at("editor-manual-input").first().setInputFiles(pdf("manual.pdf"));
  await until(async () => (await files("manual")).length === 1, "no document");
  const link = await ui.at("editor-document-open").first().getAttribute("href");
  must((await ui.page.request.get(new URL(link, ui.page.url()).href)).ok(), "the document's link does not open");
  await ui.fill("editor-document-title", "How to use it");
  await ui.page.keyboard.press("Tab");
  await until(async () => (await files("manual"))[0].title === "How to use it", () => files("manual"));
  // A file that is no photo is refused by name, and the line can be dismissed.
  await ui.at("editor-photo-input").first().setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  must(/notes\.txt/.test(await ui.text("editor-upload")), await ui.text("editor-upload"));
  await ui.click("editor-upload-dismiss");
  await ui.gone("editor-upload");
  if (ui.touch) {
    await ui.click("editor-cancel");
    await ui.click("sheet-photo-open");
    await ui.click("lightbox-close");
    must(/How to use it/.test(await ui.text("sheet-document-title")), "the sheet lacks the document");
    must((await ui.at("sheet-document-open").first().getAttribute("href")).includes("authSig"), "no signed link");
    // Coverage looks at what is on screen a moment after the last press, and nothing else shows it this link.
    await sleep(400);
    await ui.click("sheet-edit-details");
  }
  await ui.click("editor-document-remove");
  await ui.click("confirm-accept");
  await until(async () => !(await files("manual")).length, "the document stayed");
});

check("a press right after typing reaches what it was aimed at", [...WIDE, ...TOUCH], async (ui) => {
  const press = async (id) => {
    const target = ui.at(id).first();
    let box;
    await until(async () => {
      await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await sleep(300);
      box = await target.boundingBox();
      return box.y + box.height < ui.page.viewportSize().height;
    }, "never scrolled into view");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (ui.touch) return ui.page.touchscreen.tap(x, y);
    await ui.page.mouse.move(x, y);
    // A person holds the button for about this long.
    await ui.page.mouse.down();
    await sleep(90);
    return ui.page.mouse.up();
  };
  const rows = (count) => until(async () => (await ui.at("editor-cf-row").count()) === count, `press ${count} was lost`);
  await ui.add();
  await ui.at("editor-category").first().focus();
  await press("editor-cf-add");
  await rows(1);
  await ui.fill("editor-category", "Tool");
  await press("editor-cf-add");
  await rows(2);
  await ui.field("editor-tags").fill("a rather long tag, and one more");
  await press("editor-cf-add");
  await rows(3);
  must((await ui.at("editor-tags").first().locator('[data-testid="chip"]').count()) === 2, "the typed tags were lost");
  await ui.click("editor-cancel");
  await ui.click("confirm-accept");
  await ui.click(ui.onPage ? "full-filters-toggle" : "filter-toggle");
  await ui.at("filter-tag-add").locator("input").fill("zzz");
  await press("filter-low-stock-only");
  await until(async () => (await ui.at("filter-low-stock-only").first().getAttribute("aria-pressed")) === "true", "the filter press was lost");
});

// --- rows, check-out, the sheet -------------------------------------------------
check("the amount buttons, also when tapped fast", [...WIDE, ...TOUCH], async (ui, N) => {
  const { id } = await api.create(`${N} nails`, { quantity: 3 });
  const button = (way) => (ui.touch ? `sheet-${way}` : ui.onPage ? `table-${way}` : `row-${way}`);
  if (ui.touch) await ui.openSheet(`${N} nails`);
  else await ui.find(`${N} nails`);
  for (let k = 0; k < 4; k++) await ui.click(button("increment"));
  await until(async () => (await api.get(id)).quantity === 7, () => api.get(id));
  for (let k = 0; k < 9; k++) await ui.at(button("decrement")).first().click({ timeout: 800 }).catch(() => {});
  await until(async () => (await api.get(id)).quantity === 0, () => api.get(id));
});

check("check out, change the date, check in", [...WIDE, ...TOUCH], async (ui, N) => {
  const { id } = await api.create(`${N} tent`, { quantity: 3 });
  const outs = async () => (await api.get(id)).checkouts;
  const open = async (entry) => {
    if (!ui.touch) return ui.rowMenu(`${N} tent`, entry);
    if (!(await ui.shown("sheet-name"))) await ui.openSheet(`${N} tent`);
    return ui.click(entry === "check-in" ? "sheet-check-in" : "sheet-check-out");
  };
  await open("check-out");
  await ui.click("checkout-cancel");
  await open("check-out");
  await ui.click("checkout-more");
  await ui.click("checkout-fewer");
  await ui.fill("checkout-quantity", 1);
  await ui.fill("checkout-date", day(20));
  await ui.click("checkout-offset-custom");
  await ui.field("checkout-custom").fill("10");
  await ui.fill("checkout-note", "Alex");
  await ui.click("checkout-confirm");
  await until(async () => (await outs())[0]?.due_date === day(10), outs);
  must((await outs())[0].note === "Alex" && (await outs())[0].quantity === 1, await outs());
  await open("check-out");
  await ui.click("checkout-all");
  await ui.click("checkout-no-date");
  await until(async () => (await outs()).length === 2 && (await outs())[1].quantity === 2, outs);
  // Two are out: one comes back on its own, then the other.
  if (ui.touch) await ui.click("sheet-check-in-one");
  else {
    await open("check-in");
    await ui.click("checkin-one");
  }
  await until(async () => (await outs()).length === 1, outs);
  if (ui.touch) await ui.click("sheet-check-in-one");
  else await open("check-in");
  await until(async () => !(await api.get(id)).checked_out, outs);
  // All of it out at once: the date can be changed and taken away.
  await api.send("haventory/item/check_out", { item_id: id, quantity: 3, due_date: day(5) });
  if (!ui.touch) {
    await open("set-due-date");
    await ui.click("checkout-offset");
    await ui.click("checkout-confirm");
    await until(async () => (await outs())[0].due_date !== day(5), outs);
    await open("set-due-date");
    await ui.click("checkout-no-date");
    await until(async () => (await outs())[0].due_date === null, outs);
  }
  await api.send("haventory/item/check_in", { item_id: id });
  for (let k = 0; k < 2; k++) await api.send("haventory/item/check_out", { item_id: id, quantity: k + 1 });
  if (ui.touch) await until(() => ui.shown("sheet-check-in"), "no check-in button with all out");
  await open("check-in");
  if (!ui.touch) await ui.click("checkin-all");
  await until(async () => !(await api.get(id)).checked_out, outs);
});

check("the row menu: edit and delete", WIDE, async (ui, N) => {
  await api.create(`${N} lamp`);
  await ui.rowMenu(`${N} lamp`, "edit");
  await ui.see("editor-name");
  await ui.cancel();
  await ui.rowMenu(`${N} lamp`, "delete");
  await ui.click("confirm-accept");
  await until(async () => !(await only(`${N} lamp`)), "still there");
});

check("the check-in button on a row", ["card", ...TOUCH], async (ui, N) => {
  const { id } = await api.create(`${N} ladder`);
  await api.send("haventory/item/check_out", { item_id: id });
  const row = await ui.find(`${N} ladder`);
  const button = row.locator('[data-testid="row-check-in"]');
  if (!(await button.count())) return must(ui.touch, "no check-in button on a wide row");
  await button.click();
  await until(async () => !(await api.get(id)).checked_out, "still out");
});

check("the sheet: done, undo, copy, swipe away, delete", TOUCH, async (ui, N) => {
  const { id } = await api.create(`${N} boiler`, {
    reminders: [{ date: "2027-01-31", interval: { unit: "months", count: 1 } }],
    inspections: [{ date: day(-2) }],
  });
  await ui.openSheet(`${N} boiler`);
  const due = async () => (await api.get(id)).reminders[0]?.date;
  const done = (kind) => ui.at("sheet-fact", { data: { key: kind } }).locator('[data-testid="sheet-mark-done"]').click();
  await done("reminder");
  await until(async () => (await due()) === "2027-02-28", due);
  await ui.click("done-undo");
  await until(async () => (await due()) === "2027-01-31", due);
  await done("inspection");
  await until(async () => !(await api.get(id)).inspections.length, "the inspection stayed");
  await ui.click("done-dismiss");
  await ui.click("sheet-copy-id");
  await until(async () => /copied/i.test(await ui.text("sheet-copy-id")), "never said copied");
  await ui.click("sheet-edit");
  await ui.click("sheet-back");
  await ui.click("sheet-close");
  await ui.gone("sheet-name");
  // Escape first leaves the form, then the sheet.
  await ui.openSheet(`${N} boiler`);
  await ui.click("sheet-edit");
  await ui.see("editor-name");
  await ui.page.keyboard.press("Escape");
  await ui.see("sheet-name");
  await ui.page.keyboard.press("Escape");
  await ui.gone("sheet-name");
  await ui.openSheet(`${N} boiler`);
  await ui.click("sheet-delete");
  await ui.click("confirm-accept");
  await until(async () => !(await only(`${N} boiler`)), "still there");
});

check("a box: put things in, link things, walk between them, delete it", ["page", "column"], async (ui, N) => {
  const box = await api.create(`${N} box`);
  const rope = await api.create(`${N} rope`);
  const hook = await api.create(`${N} hook`);
  const inside = async () => (await api.items(N, { container_id: box.id })).map((item) => item.name.slice(N.length + 1)).sort().join();
  const pick = async (search, name) => {
    await ui.fill("item-search-input", name, { within: ui.at(search).first() });
    await ui.click("item-search-result", { text: name });
  };
  if (ui.touch) await ui.openSheet(box.name);
  else await ui.edit(box.name);
  await ui.click("relation-offer-inside");
  await ui.click("relation-add-existing");
  await pick("relation-put-search", rope.name);
  await until(async () => (await inside()) === "rope", inside);
  await ui.click("relation-add");
  await ui.click("relation-add-new");
  await ui.fill("editor-name", `${N} bolt`);
  await ui.click("editor-save");
  await until(async () => (await inside()) === "bolt,rope", inside);
  if (ui.touch) {
    await ui.openSheet(box.name);
    await ui.click("relation-offer-link");
    await pick("relation-link-search", hook.name);
    await until(async () => (await api.get(box.id)).related_ids.length === 1, "not linked");
    await ui.click("relation-link");
    await ui.see("relation-link-search");
    await ui.click("relation-content", { text: "rope" });
    await ui.see("sheet-name", { text: "rope" });
    await ui.click("sheet-container");
    await ui.see("sheet-name", { text: "box" });
    await ui.click("sheet-back-to");
    await ui.see("sheet-name", { text: "rope" });
    await ui.closeSheet();
    await ui.openSheet(box.name);
    await ui.click("relation-related", { text: "hook" });
    await ui.see("sheet-name", { text: "hook" });
    await ui.closeSheet();
    await ui.openSheet(box.name);
    await ui.click("sheet-delete");
  } else {
    await ui.edit(box.name);
    await ui.click("editor-related-open");
    await pick("editor-related-search", hook.name);
    await ui.save();
    await until(async () => (await api.get(box.id)).related_ids.length === 1, "not linked");
    await ui.edit(box.name);
    await ui.click("editor-related-name");
    await until(async () => (await ui.at("editor-name").first().inputValue()) === hook.name, "the link did not open");
    await ui.edit(box.name);
    await ui.click("relation-content", { text: "rope" });
    await until(async () => (await ui.at("editor-name").first().inputValue()) === rope.name, "the content did not open");
    await ui.edit(box.name);
    await ui.click("editor-delete");
  }
  await ui.at("confirm-choice").nth(1).check();
  await ui.click("confirm-accept");
  await until(async () => !(await only(rope.name)) && !(await only(box.name)), "the contents were to go with it");
  must(await only(hook.name), "a linked item went too");
});

// --- finding things --------------------------------------------------------------
check("search by name, #tag, field, area and umlaut", ["page", "column"], async (ui, N) => {
  const area = await areaId("Garage");
  await api.create(`${N} Säge`, { tags: [`${N}tag`], custom_fields: { serial: `${N}-SN-7` }, area_id: area });
  for (const q of [`${N} säge`, `${N} sage`, `#${N}tag`, `${N}-sn-7`, `garage ${N}`]) {
    await ui.search(q);
    await ui.row(`${N} Säge`).waitFor({ timeout: 4000 }).catch(() => must(false, `"${q}" did not find it`));
  }
  await ui.search(`${N} nothing like this`);
  await ui.see("empty-state");
  await ui.click("empty-action");
  await until(async () => !(await ui.shown("empty-state")), "the offer did not clear the search");
});

check("the filter chips and the count badges", [...WIDE, ...TOUCH], async (ui) => {
  const prefix = ui.onPage ? "full-badge" : "badge";
  const badges = ui.page.locator(`button[data-testid^="${prefix}-"]`);
  await badges.first().waitFor();
  const count = await badges.count();
  for (let k = 0; k < count; k++) {
    await badges.nth(k).click();
    await ui.see("filter-chip");
    await badges.nth(k).click();
    await ui.gone("filter-chip");
  }
  await badges.first().click();
  await ui.click("filter-chip");
  await ui.gone("filter-chip");
  await badges.first().click();
  await badges.nth(1).click();
  await ui.click("filter-chips-clear");
  await ui.gone("filter-chip");
});

check("every filter agrees with the server", [...WIDE, ...TOUCH], async (ui) => {
  const garage = await areaId("Garage");
  const shelf = (await locations()).find((location) => location.name === "Shelving unit");
  const total = async (filter) => (await api.send("haventory/item/list", { filter, limit: 1 })).total;
  const phone = ui.touch;
  const toggle = ui.onPage ? "full-filters-toggle" : "filter-toggle";
  const apply = ui.onPage ? "full-panel-apply" : "sheet-apply";
  const clear = phone ? (ui.onPage ? "full-panel-clear" : "sheet-clear-all") : "filter-clear-all";
  const reopen = async () => {
    if (!(await ui.shown("filter-panel"))) await ui.click(toggle);
    await ui.see("filter-panel");
  };
  const showing = async (filter) => {
    if (phone) await ui.click(apply);
    // Asked anew each time: the checks beside this one add and delete items.
    let want;
    const line = async () => {
      const id = ui.onPage ? "full-footer" : "showing-count";
      if (want === 0) return (await ui.shown("empty-state")) ? "0" : "";
      return ui.text(id);
    };
    await until(
      async () => {
        want = await total(filter);
        return new RegExp(`\\b${want}\\b`).test(await line());
      },
      async () => ({ filter, want, line: await line() }),
    );
    await reopen();
    await ui.click(clear);
    if (phone) {
      await ui.click(apply);
      await reopen();
    }
  };
  await reopen();
  await ui.click("filter-location");
  await ui.click("tree-row", { text: "Shelving unit", within: ui.at("filter-location-tree").first() });
  await ui.click("filter-location");
  await showing({ location_id: shelf.id });
  await ui.click("filter-area");
  await ui.click("filter-area-option", { data: { value: garage } });
  await showing({ area_id: garage });
  await ui.click("filter-category", { data: { value: "Tools" } });
  await showing({ categories: ["Tools"] });
  await ui.click("filter-status", { data: { value: "on_loan" } });
  await showing({ status: "on_loan" });
  for (const [id, filter] of [
    ["filter-low-stock-only", { low_stock_only: true }], ["filter-checked-out", { checked_out: true }],
    ["filter-overdue", { overdue_only: true }], ["filter-inspection-due", { inspection_due_only: true }],
    ["filter-reminder-due", { reminder_due_only: true }], ["filter-orphans", { orphaned_only: true }],
  ]) {
    await ui.click(id);
    await showing(filter);
  }
  await ui.at("filter-tag-add").locator("input").fill("coffee");
  await ui.page.keyboard.press("Enter");
  await ui.click("filter-tag", { data: { value: "baking" } });
  await ui.click("filter-tags-mode", { data: { mode: "all" } });
  await showing({ tags_all: ["coffee", "baking"] });
  await ui.click("filter-updated-direction");
  await ui.at("filter-updated-date").locator("input").fill("2020-01-01");
  await ui.page.keyboard.press("Tab");
  await showing({ updated_before: "2020-01-01T00:00:00Z" });
  await ui.click("filter-created-direction");
  await ui.click("filter-created-direction");
  await ui.at("filter-created-date").locator("input").fill("2020-01-01");
  await ui.page.keyboard.press("Tab");
  await showing({ created_after: "2020-01-01T00:00:00Z" });
  // Order: the first row follows the field, the direction and "low stock first".
  await ui.click("filter-include-subtree");
  await ui.click("filter-include-subtree");
  await ui.click("filter-sort-field");
  await ui.click("filter-sort-option", { data: { value: "name" } });
  await ui.click("filter-sort-order", { data: { order: "desc" } });
  await ui.click("filter-sort-order", { data: { order: "asc" } });
  await ui.click("filter-low-stock-first");
  if (phone) {
    await ui.click(ui.onPage ? "full-panel-cancel" : "sheet-cancel");
    await ui.gone("filter-panel");
  }
});

check("the sidebar: sections, places, facets, a new location", ["page"], async (ui, N) => {
  const chips = () => ui.at("filter-chip").count();
  for (const section of ["locations", "status", "categories", "tags"]) {
    await ui.click(`sidebar-toggle-${section}`);
    await ui.click(`sidebar-toggle-${section}`);
  }
  const tree = ui.at("sidebar-tree").first();
  await ui.click("tree-twisty", { within: tree });
  await ui.click("tree-twisty", { within: tree });
  for (const [id, options] of [
    ["tree-row", { within: tree, text: "Pantry" }], ["tree-area-select", { within: tree }],
    ["sidebar-status-row", { data: { value: "ok" } }], ["sidebar-categories-row", {}], ["sidebar-tags-row", {}],
  ]) {
    await ui.click(id, options);
    await until(async () => (await chips()) === 1, async () => [id, await chips()]);
    await ui.click("filter-chip");
    await ui.gone("filter-chip");
  }
  await ui.click("tree-orphans", { within: tree });
  await ui.click("tree-all", { within: tree });
  await ui.click("sidebar-tags-row");
  await ui.at("sidebar-tags-row").nth(1).click();
  await ui.click("sidebar-tags-mode", { data: { mode: "all" } });
  await ui.click("filter-chips-clear");
  await ui.click("sidebar-new-location");
  await ui.fill("sidebar-new-location-name", `${N} loft`);
  await ui.click("sidebar-new-location-save");
  const made = await until(async () => (await locations()).find((location) => location.name === `${N} loft`), "not made");
  await api.send("haventory/location/delete", { location_id: made.id });
  for (const [id, tab] of [["sidebar-new-status", "status-row"], ["sidebar-new-categories", "value-row"], ["sidebar-new-tags", "value-row"]]) {
    await ui.click(id);
    await ui.see(tab);
    await ui.click("organize-close");
  }
  await ui.click("full-organize");
  await ui.see("organize-tree");
});

check("columns: hide, reorder, reset, kept after a reload; sorting", ["page"], async (ui) => {
  const heads = async () => (await ui.page.locator('[role="columnheader"]').allTextContents()).map((text) => text.trim()).filter(Boolean);
  const before = await heads();
  await ui.click("columns-expanded");
  await ui.at("column-down").first().click();
  await ui.at("column-up").last().click();
  await ui.click("column-option", { text: "Category" });
  await ui.click("column-picker-done");
  await until(async () => !(await heads()).includes("Category"), heads);
  await ui.open();
  must(!(await heads()).includes("Category"), "the choice was forgotten");
  await ui.menu("columns");
  await ui.click("column-option", { text: "Category" });
  await ui.click("column-picker-reset-order");
  await ui.click("column-picker-done");
  await until(async () => (await heads()).join() === before.join(), async () => [before, await heads()]);
  const fields = await ui.at("table-sort").evaluateAll((all) => all.map((el) => el.dataset.field));
  const first = () => ui.text("table-name");
  for (const field of fields) {
    await ui.click("table-sort", { data: { field } });
    await sleep(350);
  }
  await ui.click("table-sort", { data: { field: "name" } });
  await sleep(500);
  const one = await first();
  await ui.click("table-sort", { data: { field: "name" } });
  await until(async () => (await first()) !== one, "the order did not turn");
});

// --- the list on an upright phone ----------------------------------------------------
check("the page's list: amounts and selecting", ["phone"], async (ui, N) => {
  const ids = [];
  for (const k of ["a", "b", "c"]) ids.push((await api.create(`${N} ${k}`, { quantity: 5 })).id);
  const amounts = async () => (await Promise.all(ids.map(api.get))).map((item) => item.quantity).join();
  const inRow = (k, id) => ui.row(`${N} ${k}`).locator(`[data-testid="${id}"]`);
  const checked = async () => (await Promise.all(["a", "b", "c"].map((k) => inRow(k, "row-select").getAttribute("aria-checked")))).join();
  const now = (want) => until(async () => (await checked()) === want, checked);
  await ui.search(N);
  await inRow("a", "row-increment").click();
  await until(async () => (await amounts()) === "6,5,5", amounts);
  await ui.menu("select-items");
  await now("false,false,false");
  must(!(await ui.shown("row-stepper")), "the amount buttons are still there");
  await inRow("b", "row-name").click();
  await inRow("c", "row-select").click();
  await now("false,true,true");
  must((await ui.at("list-select-all").first().getAttribute("aria-checked")) === "mixed", "select all is not half on");
  // By its words, which are part of the target; then by keyboard.
  await ui.page.getByText("Select all loaded rows").click();
  await now("true,true,true");
  await ui.row(`${N} a`).focus();
  await ui.page.keyboard.press("Enter");
  await now("false,true,true");
  must((await amounts()) === "6,5,5", await amounts());
  await ui.click("exit-selection");
  await ui.see("row-stepper");
});

check("turning the phone loses nothing", ["phone"], async (ui, N) => {
  const made = await Promise.all(Array.from({ length: 30 }, (_, k) => api.create(`${N} ${k + 10}`, { low_stock_threshold: 1 })));
  const both = async (body) => {
    for (const sideways of [true, false]) {
      await ui.turn(sideways);
      await body(sideways);
    }
  };
  await ui.search(N);
  const name = await ui.at("row-name").nth(12).textContent();
  const { id } = made.find((item) => item.name === name);

  await ui.at("list-row").nth(12).evaluate((el) => el.scrollIntoView({ block: "start" }));
  const inView = async () => {
    const box = (await ui.row(name).count()) && (await ui.row(name).boundingBox());
    return box && box.y > 56 && box.y + box.height < ui.page.viewportSize().height;
  };
  await both((sideways) => until(inView, `the ${sideways ? "table" : "list"} began somewhere else`));

  const focused = () =>
    ui.page.evaluate(() => {
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      return at?.dataset.itemId;
    });
  await ui.row(name).locator('[data-testid="row-name"]').click();
  await ui.see("sheet-name");
  await ui.turn(true);
  must((await ui.text("sheet-name")) === name, "the sheet closed");
  await ui.click("sheet-close");
  await until(async () => (await focused()) === id, "the row did not get the focus back");
  await ui.turn(false);

  await ui.edit(name);
  await ui.fill("editor-description", "half typed");
  await both(async () => must((await ui.at("editor-description").first().inputValue()) === "half typed", "the typing went"));
  await ui.save();
  must((await api.get(id)).description === "half typed", "nothing was saved");
  await ui.closeSheet();

  await ui.search(N);
  await ui.click("full-filters-toggle");
  await ui.click("filter-low-stock-only");
  await both(async () => must((await ui.at("filter-low-stock-only").first().getAttribute("aria-pressed")) === "true", "the filter went"));
  await ui.click("full-panel-apply");
  await ui.see("filter-chip");

  await ui.menu("select-items");
  for (const k of [0, 2]) await ui.at("row-select").nth(k).click();
  await both(async () => {
    const boxes = await ui.either("table-row-select", "row-select").evaluateAll((all) => all.slice(0, 3).map((el) => el.ariaChecked));
    must(boxes.join() === "true,false,true", `selected ${boxes}`);
  });
  await ui.click("bulk-action", { data: { action: "check-out" } });
  await ui.click("checkout-confirm");
  const out = async () => (await Promise.all(made.map((item) => api.get(item.id)))).filter((item) => item.checked_out).length;
  await until(async () => (await out()) === 2, out);
  await ui.click("bulk-result-dismiss");
  await ui.click("exit-selection");

  // Only a table has columns to choose.
  await both(async (sideways) => {
    await ui.at("full-overflow").first().locator("button").first().click();
    await ui.see("overflow-item", { data: { id: "select-items" } });
    must((await ui.shown("overflow-item", { data: { id: "columns" } })) === sideways, "Columns… in the wrong menu");
    await ui.page.keyboard.press("Escape");
    await ui.gone("overflow-item");
  });
});

// --- many at once ------------------------------------------------------------------
check("bulk: every action on a selection", ["page", "phone"], async (ui, N) => {
  const made = [];
  for (const k of ["a", "b", "c"]) made.push((await api.create(`${N} ${k}`, { quantity: 5 })).id);
  const all = (test) => async () => (await Promise.all(made.map(api.get))).every(test);
  const garage = await areaId("Garage");
  await ui.search(N);
  await ui.menu("select-items");
  const act = async (action) => {
    if (!(await ui.shown("bulk-bar"))) await ui.selectAll();
    await ui.click("bulk-action", { data: { action } });
  };
  const done = async (test, detail) => {
    await until(all(test), detail);
    await ui.click("bulk-result-dismiss");
  };
  await ui.either("table-row-select", "row-select").first().click();
  await ui.click("selection-clear");
  await act("set-category");
  await ui.click("bulk-picker-cancel");
  await act("set-category");
  await ui.field("bulk-category").fill("Bulk");
  await ui.click("bulk-picker-apply");
  await done((item) => item.category === "Bulk", "category");
  await act("add-tags");
  await ui.field("bulk-tags").fill("x, y");
  await ui.page.keyboard.press("Enter");
  await ui.click("bulk-picker-apply");
  await done((item) => item.tags.join() === "x,y", "tags added");
  await act("remove-tags");
  await ui.field("bulk-tags").fill("x");
  await ui.page.keyboard.press("Enter");
  await ui.click("bulk-picker-apply");
  await done((item) => item.tags.join() === "y", "tag removed");
  await act("adjust-qty");
  await ui.fill("bulk-delta", "-2");
  await ui.click("bulk-picker-apply");
  await done((item) => item.quantity === 3, "quantity");
  await act("move");
  await ui.click("tree-area-select", { data: { area: garage }, within: ui.at("bulk-location-tree").first() });
  await done((item) => item.area_id === garage, "moved to an area");
  await act("move");
  await ui.click("tree-row", { text: "Workbench", within: ui.at("bulk-location-tree").first() });
  await done((item) => item.location_path.display_path === "Workbench", "moved to a location");
  await act("check-out");
  await ui.click("checkout-cancel");
  await act("check-out");
  await ui.fill("checkout-note", "trip");
  await ui.click("checkout-confirm");
  await done((item) => item.checked_out, "out");
  // Out already: refused by name, and the failed ones can be tried again.
  await act("check-out");
  await ui.click("checkout-confirm");
  await ui.see("bulk-failure");
  await ui.click("bulk-retry");
  await ui.see("bulk-failure");
  await ui.click("bulk-result-dismiss");
  await act("check-in");
  await done((item) => !item.checked_out, "in");
  await act("delete");
  await ui.click("confirm-cancel");
  await act("delete");
  await ui.click("confirm-accept");
  await until(async () => !(await api.items(N)).length, "still there");
  if (await ui.shown("bulk-result-dismiss")) await ui.click("bulk-result-dismiss");
  await ui.click("exit-selection");
  await ui.gone("bulk-bar");
});

check("many: load all, select all, stop half-way; long lists of tags", ["page", "phone"], async (ui, N) => {
  const items = Array.from({ length: 150 }, (_, k) => ({
    id: crypto.randomUUID(), name: `${N} ${k}`, category: `${N} c${k % 40}`, tags: [`${N}t${k % 40}`], quantity: 1,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", version: 1,
  }));
  const { schema_version, haventory_export_version } = await api.send("haventory/export", { filter: { q: "#baking" } });
  await inTurn(async () => {
    await api.send("haventory/import/execute", { document: { haventory_export_version, schema_version, items, locations: [], statuses: [] } });
    await ui.open();
    await ui.click("full-filters-toggle");
    await ui.click("filter-category-more");
    await ui.click("filter-tag-more");
    await ui.click(ui.touch ? "full-panel-cancel" : "full-filters-toggle");
    await ui.search(N);
    await ui.menu("select-items");
    await ui.selectAll();
    await ui.click("selection-load-all");
    await until(async () => /150/.test(await ui.text("full-footer")), () => ui.text("full-footer"));
    // Select what the button has just loaded as well.
    while (!/150 selected/.test(await ui.page.locator("hv-full-app-bar").evaluate((el) => el.shadowRoot.textContent.replace(/\s+/g, " ")))) await ui.selectAll();
    await ui.click("bulk-action", { data: { action: "delete" } });
    await ui.click("confirm-accept");
    // Not a click by hand: the bar redraws with every batch.
    await ui.at("bulk-cancel").dispatchEvent("click");
    await ui.see("bulk-result-dismiss");
    const { total } = await api.send("haventory/item/list", { filter: { q: N }, limit: 1 });
    must(total > 0 && total < 150 && total % 25 === 0, `${total} left after stopping`);
    while ((await api.items(N)).length) await api.clean(N);
  });
});

check("deleting every loaded row brings the next ones", ["page", "phone"], async (ui, N) => {
  await Promise.all(Array.from({ length: 60 }, (_, k) => api.create(`${N} ${k + 10}`)));
  await ui.search(N);
  // Until the search answers, the rows on screen are other checks' own.
  await until(async () => /of 60 matching/.test(await ui.text("full-footer")), () => ui.text("full-footer"));
  await ui.menu("select-items");
  await ui.selectAll();
  await ui.click("bulk-action", { data: { action: "delete" } });
  await ui.click("confirm-accept");
  await ui.click("bulk-result-dismiss");
  await until(async () => (await ui.either("table-row", "list-row").count()) === 10, () => ui.text("full-footer"));
  await ui.click("exit-selection");
});

// --- Organize ----------------------------------------------------------------------
// In turn: a location another check adds moves the rows under the pointer.
check("organize locations", ["page", "phone"], (ui, N) => inTurn(async () => {
  const named = async (name) => (await locations()).find((location) => location.name === name);
  const row = (name) => ui.at("tree-row", { text: name, within: ui.at("organize-tree").first() }).first();
  /** What a wide row's hover buttons do is in an action sheet on a phone. */
  const act = async (name, action) => {
    const button = (id) => row(name).locator(`[data-testid="${id}"]`).first();
    if (!ui.touch) {
      await row(name).hover();
      return button({ new: "tree-new-inside", edit: "tree-edit", merge: "tree-merge", delete: "tree-delete" }[action]).click();
    }
    await button("tree-more").click();
    return ui.click(`location-sheet-${action}`);
  };
  await ui.menu("organize");
  await ui.click("organize-new-location");
  await ui.click("location-cancel");
  await ui.click("organize-new-location");
  await ui.fill("location-name", `${N} cellar`);
  await ui.choose("location-area", { text: "Garage" });
  await ui.click("location-save");
  await until(() => named(`${N} cellar`), "not made");
  await ui.gone("location-save");
  await act(`${N} cellar`, "new");
  await ui.fill("location-name", `${N} crate`);
  await ui.click("location-save");
  const crate = await until(() => named(`${N} crate`), "nothing made inside the row");
  must(crate.parent_id === (await named(`${N} cellar`)).id, "not inside the row it was asked for");
  // In view without opening the row it is under.
  await row(`${N} crate`).waitFor();
  await ui.click("organize-new-location");
  await ui.fill("location-name", `${N} shelf`);
  await ui.click("location-parent");
  await ui.click("tree-row", { text: `${N} cellar`, within: ui.at("location-parent-tree").first() });
  await ui.click("location-save");
  const shelf = await until(() => named(`${N} shelf`), "no sub-location");
  must(shelf.parent_id === (await named(`${N} cellar`)).id, "wrong parent");
  await ui.fill("organize-filter", N);
  await act(`${N} shelf`, "edit");
  await ui.click("location-copy-id");
  await ui.fill("location-name", `${N} rack`);
  await ui.click("location-save");
  await until(() => named(`${N} rack`), "not renamed");
  // One that still holds something is not deleted, and says so.
  await api.create(`${N} jar`, { location_id: shelf.id });
  await sleep(500);
  await act(`${N} rack`, "delete");
  await ui.see("location-guard");
  await act(`${N} rack`, "merge");
  await ui.click("merge-cancel");
  await act(`${N} rack`, "merge");
  await ui.click("merge-target");
  await ui.click("tree-row", { text: `${N} cellar`, within: ui.at("merge-target-tree").first() });
  await ui.click("merge-apply");
  await until(async () => !(await named(`${N} rack`)), "still there after the merge");
  must((await only(`${N} jar`)).location_path.display_path === `${N} cellar`, "the item did not move");
  await ui.click("rewrite-dismiss");
  await act(`${N} cellar`, "merge");
  await ui.click("merge-target");
  await ui.click("tree-area-select", { within: ui.at("merge-target-tree").first() });
  await ui.click("merge-apply");
  await until(async () => !(await named(`${N} cellar`)), "still there after merging into an area");
  must((await only(`${N} jar`)).area_id, "the item is in no area");
  if (ui.touch) {
    await ui.fill("organize-filter", "Pantry");
    await act("Pantry", "show");
    await ui.see("filter-chip");
    await ui.menu("organize");
    await ui.fill("organize-filter", "Pantry");
    await act("Pantry", "add");
    await ui.see("editor-name");
    return;
  }
  await ui.click("organize-new-location");
  await ui.fill("location-name", `${N} spare`);
  await ui.page.keyboard.press("Enter");
  await until(() => named(`${N} spare`), "not made");
  await ui.fill("organize-filter", `${N} spare`);
  await act(`${N} spare`, "edit");
  await ui.click("location-delete");
  await until(async () => !(await named(`${N} spare`)), "not deleted");
  await ui.fill("organize-filter", "Pantry");
  await row("Pantry").click();
  await ui.see("filter-chip");
  await ui.menu("organize");
  await ui.click("tree-count", { within: ui.at("organize-tree").first() });
  await ui.see("filter-chip");
}));

check("the first item of a new category and tag", [...WIDE, ...TOUCH], (ui, N) => inTurn(async () => {
  for (const [tab, value] of [["Categories", `${N} Camping`], ["Tags", `${N.toLowerCase()}summer`]]) {
    await ui.menu("organize");
    await ui.click("organize-tab", { text: tab });
    await ui.click("organize-new-value");
    await ui.fill("new-value-name", value);
    await ui.click("new-value-create");
    await ui.click("value-add-item", { within: ui.at("value-row", { data: { value } }).first() });
    await ui.gone("organize-dialog");
    await ui.see("editor-name");
    // By keyboard: the form has the focus, not the button Organize was opened from.
    await ui.page.keyboard.type(`${N} ${tab}`);
    await ui.save();
    const item = await until(() => only(`${N} ${tab}`), "not stored");
    must((tab === "Tags" ? item.tags.join() : item.category) === value, [item.category, item.tags]);
    // A card opens its full view for this.
    if (!ui.onPage) await ui.click("expand-toggle", { within: ui.at("card-full-view").first() });
  }
}));

check("organize categories and tags", ["page", "phone"], (ui, N) => inTurn(async () => {
  const seed = (extra) => api.create(`${N} item${extra}`, { category: `${N} one`, tags: [`${N.toLowerCase()}one`] });
  await seed(1);
  await seed(2);
  for (const [kind, first] of [["categories", `${N} one`], ["tags", `${N.toLowerCase()}one`]]) {
    const of = (item) => (kind === "tags" ? item.tags.join() : item.category);
    const all = (value) => async () => (await api.items(`${N} item`)).every((item) => of(item) === value);
    const act = async (value, action) => {
      const row = ui.at("value-row", { data: { value } }).first();
      await row.scrollIntoViewIfNeeded();
      if (ui.touch) {
        await row.locator('[data-testid="value-more"]').click();
        return ui.click(`sheet-${action}`);
      }
      await row.hover();
      return row.locator(`[data-testid="value-${action}"]`).click();
    };
    await ui.menu("organize");
    await ui.click("organize-tab", { text: kind === "tags" ? "Tags" : "Categories" });
    await ui.click("organize-new-value");
    await ui.click("new-value-cancel");
    await ui.click("organize-new-value");
    await ui.fill("new-value-name", `${N.toLowerCase()}draft`);
    await ui.click("new-value-create");
    const draft = ui.at("value-row", { data: { value: `${N.toLowerCase()}draft` } }).first();
    if (!ui.touch) await draft.hover();
    await ui.click("value-discard", { within: draft });
    await draft.waitFor({ state: "detached" });
    if (ui.touch) {
      await act(first, "show");
      await ui.click("filter-chip");
      await ui.menu("organize");
      await ui.click("organize-tab", { text: kind === "tags" ? "Tags" : "Categories" });
    }
    await act(first, "rename");
    await ui.click("value-cancel");
    await act(first, "rename");
    await ui.fill("value-target", `${N.toLowerCase()}two`);
    await ui.click("value-apply");
    await until(all(`${N.toLowerCase()}two`), async () => (await api.items(`${N} item`)).map(of));
    await ui.click("rewrite-dismiss");
    await act(`${N.toLowerCase()}two`, "merge");
    await ui.click("value-target");
    await ui.fill("value-target-filter", kind === "tags" ? "coffee" : "Tools");
    await ui.click("value-target-option");
    await ui.click("value-apply");
    await until(all(kind === "tags" ? "coffee" : "Tools"), async () => (await api.items(`${N} item`)).map(of));
    // The last way out: removed from every item that has it.
    for (const item of await api.items(`${N} item`)) {
      await api.send("haventory/item/update", { item_id: item.id, ...(kind === "tags" ? { tags: [`${N.toLowerCase()}x`] } : { category: `${N.toLowerCase()}x` }) });
    }
    await ui.see("value-row", { data: { value: `${N.toLowerCase()}x` } });
    await act(`${N.toLowerCase()}x`, "remove");
    await ui.click("confirm-cancel");
    await act(`${N.toLowerCase()}x`, "remove");
    await ui.click("confirm-accept");
    await until(all(kind === "tags" ? "" : null), async () => (await api.items(`${N} item`)).map(of));
    await ui.click("value-count");
    await ui.see("filter-chip");
    await ui.click("filter-chip");
  }
  if (ui.touch) {
    await ui.menu("organize");
    await ui.click("organize-back");
    await ui.gone("organize-dialog");
  }
}));

check("organize statuses", ["page", "phone"], (ui, N) => inTurn(async () => {
  const list = () => api.send("haventory/status/list");
  const mine = async () => (await list()).find((status) => status.label.startsWith(N));
  const row = (slug) => ui.at("status-row", { data: { value: slug } }).first();
  await ui.menu("organize");
  await ui.click("organize-tab", { text: "Statuses" });
  await ui.click("organize-new-status");
  await ui.click("status-cancel");
  await ui.click("organize-new-status");
  await ui.fill("status-label", `${N} borrowed`);
  await ui.at("status-color").nth(3).click();
  await ui.at("status-icon").nth(4).click();
  await ui.click("status-save");
  const { slug } = await until(mine, "not made");
  const item = await api.create(`${N} thing`, { status: slug });
  await row(slug).scrollIntoViewIfNeeded();
  await row(slug).hover();
  await row(slug).locator('[data-testid="status-edit"]').click();
  await ui.fill("status-label", `${N} lent out`);
  await ui.at("status-color-hex").first().fill("#336699");
  await ui.click("status-save");
  await until(async () => (await mine()).color === "#336699", mine);
  /** Where it stands once the screen and the server agree. */
  const place = async () => {
    const shown = await ui.at("status-row").evaluateAll((all) => all.map((el) => el.dataset.value));
    const stored = (await list()).findIndex((status) => status.slug === slug);
    return shown.indexOf(slug) === stored ? stored : null;
  };
  const was = await place();
  await row(slug).locator('[data-testid="status-up"]').click();
  await until(async () => (await place()) === was - 1, place);
  await row(slug).locator('[data-testid="status-down"]').click();
  await until(async () => (await place()) === was, place);
  await row(slug).hover();
  await row(slug).locator('[data-testid="status-remove"]').click();
  await ui.click("status-guard-cancel");
  await row(slug).hover();
  await row(slug).locator('[data-testid="status-remove"]').click();
  await ui.choose("status-reassign", { data: { value: "missing" } });
  await ui.click("status-guard-confirm");
  await until(async () => (await api.get(item.id)).status === "missing", () => api.get(item.id));
  must(!(await mine()), "the status stayed");
  await row("missing").locator('[data-testid="status-count"]').click();
  await ui.see("filter-chip");
}));

// --- the menu --------------------------------------------------------------------------
// A backup carries every status, so it would bring back the ones another check is making and deleting.
check("export, then import it back", ["page", "phone", "card"], (ui, N) => inTurn(async () => {
  const item = await api.create(`${N} radio`, { quantity: 3, tags: ["keep"] });
  const download = async (entry, kind) => {
    const [file] = await Promise.all([ui.page.waitForEvent("download"), ui.menu(entry)]);
    const name = file.suggestedFilename();
    must(new RegExp(`^HAventory-${kind}-\\d{4}-\\d\\d-\\d\\dT\\d{6}\\.json$`).test(name), name);
    const saved = readFileSync(await file.path(), "utf8");
    // An Android app without the bridge saves no file here: it fetches the address itself, after the click.
    const fetched = await ui.page.evaluate((url) => fetch(url).then((answer) => answer.text()), file.url());
    must(fetched === saved, "the export's address went stale");
    return JSON.parse(saved);
  };
  const everything = await download("export-all", "backup");
  must(everything.items.length >= 50, everything.items.length);
  await ui.search(`${N} radio`);
  const document = await download("export-view", "view");
  must(document.items.length === 1, document.items.length);
  await api.send("haventory/item/delete", { item_id: item.id });
  await ui.menu("import");
  await ui.click("import-source", { text: /paste/i });
  await ui.fill("import-text", JSON.stringify(document));
  for (const policy of ["skip", "replace", "merge"]) await ui.click("import-policy", { data: { policy } });
  await ui.click("import-preview");
  await ui.click("import-back");
  await ui.click("import-preview");
  await ui.click("import-execute");
  await ui.click("import-done");
  const back = await until(() => only(`${N} radio`), "not imported");
  must(back.id === item.id && back.quantity === 3 && back.tags.join() === "keep", back);
}));

check("export in the Android app", ["phone"], async (ui) => {
  // Set after Home Assistant has loaded, or it would sign in through the app.
  await ui.page.evaluate(() => {
    window.externalAppV2 = { postMessage: (message) => (window.__toApp = message) };
  });
  await ui.menu("export-all");
  const message = await until(() => ui.page.evaluate(() => window.__toApp), "the app got no message");
  const { type, payload } = JSON.parse(message);
  must(type === "externalBus" && payload.type === "handleBlob", [type, payload.type]);
  must(/^HAventory-backup-\d{4}-\d\d-\d\dT\d{6}\.json$/.test(payload.filename), payload.filename);
  const saved = JSON.parse(Buffer.from(payload.data.split(",")[1], "base64").toString("utf8"));
  must(saved.items.length >= 50, saved.items.length);
});

check("import: a wrong file, a broken document, giving up", ["page", "column"], async (ui) => {
  await ui.menu("import");
  await ui.click("import-source", { text: /file/i });
  await ui.at("import-file").first().setInputFiles(png("photo.png"));
  await ui.click("import-preview");
  await until(
    () => ui.page.locator("hv-import-sheet").first().evaluate((el) => /not valid JSON/i.test(el.shadowRoot.textContent)),
    "no word about the wrong file",
  );
  await ui.click("import-source", { text: /paste/i });
  await ui.fill("import-text", '{"haventory_export_version": 1, "schema_version": 6, "items": [{"id": "x", "name": ""}], "locations": []}');
  await ui.click("import-preview");
  await ui.see("import-errors");
  await ui.click("import-copy-errors");
  await ui.click("import-back");
  await ui.click("import-cancel");
  await ui.gone("import-text");
});

check("diagnostics and refresh", ["page", "column"], async (ui) => {
  await ui.menu("diagnostics");
  await ui.see("diagnostics-version");
  await ui.click("health-refresh");
  await ui.click("diagnostics-copy");
  await ui.click("diagnostics-close");
  await ui.gone("diagnostics-version");
  await ui.menu("refresh");
});

// --- the card's own ------------------------------------------------------------------------
check("the card's full view: open, use, close three ways", ["card", "column"], async (ui, N) => {
  await api.create(`${N} vase`);
  const [items, row] = ui.touch ? ["full-list", "list-row"] : ["full-table", "table-row"];
  await ui.click("expand-toggle");
  await ui.see(items);
  await ui.at("full-search").first().fill(N);
  await ui.at(row, { text: `${N} vase`, within: ui.at(items) }).first().waitFor();
  await ui.at("full-view").locator('[data-testid="expand-toggle"]').first().click();
  await ui.gone(items);
  if (!ui.touch) {
    await ui.click("open-full-view");
    await ui.see("full-table");
    await sleep(300);
    await ui.page.keyboard.press("Escape");
    await ui.gone("full-table");
  }
  await ui.menu("select-items");
  await ui.see(ui.touch ? "row-select" : "table-row-select");
  await ui.click("exit-selection");
});

check("the card in the dashboard editor", ["card"], async (ui) => {
  const { page } = ui;
  await page.goto(page.url().replace(/\/[^/]*$/, "/column?edit=1"));
  await page.locator("haventory-card").first().waitFor();
  await page.locator("hui-card-options, hui-card-edit-mode").first().hover();
  await page.locator('hui-card-edit-mode .control, hui-card-options [slot="primaryAction"], hui-card-edit-mode ha-icon-button').first().click({ force: true });
  const form = ui.at("card-editor-form").first();
  await form.waitFor();
  const title = form.locator("input").first();
  await title.fill("Our things");
  await until(async () => (await page.getByText("Our things").count()) > 0, "the preview kept the old title");
});

check("the page's button for Home Assistant's menu", ["phone"], async (ui) => {
  await ui.click("panel-menu");
  await until(() => ui.page.locator("ha-drawer").evaluate((drawer) => drawer.open), "the menu stayed shut");
});

await run();
