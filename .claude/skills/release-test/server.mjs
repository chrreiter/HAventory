// The integration without a browser: every command and every action used as meant, what other people may not do,
// hostile files, and the parts Home Assistant itself shows (sensors, calendar, shopping list, blueprint).
// Malformed frames, races and load are the job of ../test-haventory/stress.py.
//
//   instance.sh node server.mjs [words of a check's name]
import { readFileSync } from "node:fs";
import { base, connect, inTurn, must, runChecks, saveUsage, sleep, token, until } from "./lib.mjs";

const api = await connect();
const checks = [];
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

/** `N` is the check's own prefix for names; everything named with it is removed again. */
function check(name, body) {
  const N = `sv${checks.length}x`;
  checks.push({ name, run: () => body(N).finally(() => api.clean(N)) });
}

async function rest(method, path, { body, auth = token, headers = {}, raw = false } = {}) {
  const form = body instanceof FormData || body instanceof URLSearchParams;
  const response = await fetch(base + path, {
    method,
    redirect: "manual",
    headers: { ...(auth && { Authorization: `Bearer ${auth}` }), ...(body && !form && { "Content-Type": "application/json" }), ...headers },
    body: body && !form ? JSON.stringify(body) : body,
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (raw) return { status: response.status, headers: response.headers, bytes };
  const json = /json/.test(response.headers.get("content-type") ?? "");
  return { status: response.status, body: json ? JSON.parse(bytes.toString() || "null") : bytes.toString() };
}
const state = async (entity) => (await rest("GET", `/api/states/${entity}`)).body?.state;

/** The code a command is refused with; "accepted" when it was not refused. */
const code = async (type, fields) => (await api.refusal(type, fields))?.code ?? "accepted";

async function upload(name, bytes, type) {
  const body = new FormData();
  body.set("file", new Blob([bytes], { type }), name);
  return (await rest("POST", "/api/file_upload", { body })).body.file_id;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC",
  "base64",
);

// --- every command, used as meant ----------------------------------------------------
check("the read-only commands agree with each other", async () => {
  must((await api.send("haventory/ping", { echo: "hi" })).echo === "hi", "no echo");
  const manifest = JSON.parse(readFileSync(new URL("../../../custom_components/haventory/manifest.json", import.meta.url)));
  const version = await api.send("haventory/version");
  must(version.integration_version === manifest.version, version);
  must((await api.send("haventory/config")) !== null, "no config");
  const [stats, health, list, values, tree, counts] = await Promise.all([
    api.send("haventory/stats"), api.send("haventory/health"), api.send("haventory/item/list", { limit: 1 }),
    api.send("haventory/item/distinct_values", {}), api.send("haventory/location/tree", {}), api.send("haventory/area/item_counts", {}),
  ]);
  must(health.healthy && health.counts.items_total === stats.items_total, health);
  must(list.total >= 58 && values.categories.length && tree.length && counts, "one of them is empty");
});

check("an item's whole life, and what subscribers and automations hear of it", async (N) => {
  await api.send("haventory/subscribe", { topic: "items" });
  await api.send("subscribe_events", { event_type: "haventory_item_changed" });
  const other = await api.create(`${N} other`);
  let item = await api.create(`${N} lamp`, { quantity: 5, low_stock_threshold: 1 });
  const { id } = item;
  const heard = [];
  const act = async (type, fields, test, action) => {
    const before = item.version;
    item = await api.send(`haventory/${type}`, { item_id: id, expected_version: before, ...fields });
    must(item.version === before + 1 && test(item), [type, item]);
    heard.push(action);
    // The same change again, from the state before it.
    const late = await code(`haventory/${type}`, { item_id: id, expected_version: before, ...fields });
    must(late === "conflict", `${type} with an old version answered ${late}`);
  };
  await act("item/update", { description: "d", related_add: [other.id] }, (i) => i.related_ids[0] === other.id, "updated");
  await act("item/adjust_quantity", { delta: -2 }, (i) => i.quantity === 3, "quantity_changed");
  await act("item/set_quantity", { quantity: 4 }, (i) => i.quantity === 4, "quantity_changed");
  await act("item/check_out", { quantity: 1, due_date: day(2), checkout_note: "n" }, (i) => i.checkouts[0].note === "n", "checked_out");
  await act("item/check_in", {}, (i) => !i.checked_out, "checked_in");
  await act("reminder/set", { reminder_date: "2027-01-31", reminder_interval: { unit: "months", count: 1 } }, (i) => i.reminders.length === 1, "updated");
  await act("reminder/bump", {}, (i) => i.reminders[0].date === "2027-02-28", "updated");
  await act("reminder/clear", {}, (i) => !i.reminders.length, "updated");
  await act("item/add_tags", { tags: ["A", " b "] }, (i) => i.tags.join() === "a,b", "updated");
  await act("item/remove_tags", { tags: ["a"] }, (i) => i.tags.join() === "b", "updated");
  await act("item/update_custom_fields", { set: { k: 1, gone: true } }, (i) => i.custom_fields.k === 1, "updated");
  await act("item/update_custom_fields", { unset: ["gone"] }, (i) => i.custom_fields.gone === undefined, "updated");
  await act("item/set_low_stock_threshold", { low_stock_threshold: 9 }, (i) => i.low_stock_threshold === 9, "updated");
  await act("item/move", { container_id: other.id }, (i) => i.container_id === other.id, "moved");
  must((await code("haventory/item/move", { item_id: other.id, container_id: id })) === "validation_error", "a box went into its own contents");
  await api.send("haventory/item/delete", { item_id: id, expected_version: item.version });
  must((await code("haventory/item/get", { item_id: id })) === "not_found", "still there");
  heard.push("deleted");
  await sleep(400);
  const events = api.events.map((message) => message.event);
  const socket = events.filter((e) => e.topic === "items" && e.item?.id === id).map((e) => e.action);
  const bus = events.filter((e) => e.event_type === "haventory_item_changed" && e.data.item_id === id).map((e) => e.data.action);
  must(socket.join() === ["created", ...heard].join(), socket);
  must(bus.join() === ["created", ...heard].join(), bus);
});

check("locations: nest, move, no loops, nothing full is deleted", async (N) => {
  const make = (name, parent_id) => api.send("haventory/location/create", { name: `${N} ${name}`, ...(parent_id && { parent_id }) });
  const room = await make("room");
  const shelf = await make("shelf", room.id);
  const box = await make("box", shelf.id);
  must((await api.send("haventory/location/get", { location_id: box.id })).path.display_path.includes(`${N} shelf`), "wrong path");
  must((await code("haventory/location/move_subtree", { location_id: room.id, parent_id: box.id })) === "validation_error", "a loop was accepted");
  must((await code("haventory/location/delete", { location_id: room.id })) === "validation_error", "a full location was deleted");
  await api.send("haventory/location/move_subtree", { location_id: shelf.id, parent_id: null });
  await api.send("haventory/location/update", { location_id: shelf.id, name: `${N} rack` });
  const item = await api.create(`${N} thing`, { location_id: box.id });
  must(item.location_path.display_path === `${N} rack / ${N} box` || item.location_path.name_path.join() === `${N} rack,${N} box`, item.location_path);
});

check("statuses: a new one goes last, one in use needs a successor, the default stays", (N) =>
  inTurn(async () => {
    const slugs = async () => (await api.send("haventory/status/list")).map((status) => status.slug);
    const make = (slug) => api.send("haventory/status/create", { slug, label: `${N} ${slug}` });
    const [one, two, three] = ["zz_one", "zz_two", "aa_three"];
    try {
      await make(one);
      await make(two);
      await api.send("haventory/status/delete", { slug: one });
      await make(three);
      must((await slugs()).at(-1) === three, await slugs());
      const order = (await slugs()).reverse();
      await api.send("haventory/status/reorder", { slugs: order });
      must((await slugs()).join() === order.join(), "not reordered");
      must((await code("haventory/status/reorder", { slugs: order.slice(1) })) === "conflict", "a short list was accepted");
      await api.send("haventory/status/reorder", { slugs: order.reverse() });
      await api.send("haventory/status/update", { slug: two, label: `${N} new`, color: "#112233", icon: "home" }).catch((error) => must(/icon/i.test(error.message), error.message));
      const item = await api.create(`${N} thing`, { status: two });
      must((await code("haventory/status/delete", { slug: two })) !== "accepted", "a status in use was deleted");
      must((await code("haventory/status/delete", { slug: "ok", reassign_to: two })) !== "accepted", "the default was deleted");
      await api.send("haventory/status/delete", { slug: two, reassign_to: "missing" });
      must((await api.get(item.id)).status === "missing", "not reassigned");
    } finally {
      for (const slug of [one, two, three]) await api.send("haventory/status/delete", { slug, reassign_to: "ok" }).catch(() => {});
    }
  }),
);

check("bulk: good and bad rows in one batch", async (N) => {
  const [a, b] = [await api.create(`${N} a`), await api.create(`${N} b`)];
  const row = (op_id, kind, payload) => ({ op_id, kind, payload });
  const { results } = await api.send("haventory/item/bulk", { operations: [
    row("1", "item_set_quantity", { item_id: a.id, quantity: 7 }), row("2", "item_set_quantity", { item_id: b.id, quantity: -7 }),
    row("3", "item_delete", { item_id: "nobody" }), row("4", "item_add_tags", { item_id: b.id, tags: ["x"] }),
  ] });
  const fine = (id) => results[id]?.success ?? results.find?.((r) => r.op_id === id)?.success;
  must(fine("1") && !fine("2") && !fine("3") && fine("4"), results);
  must((await api.get(a.id)).quantity === 7 && (await api.get(b.id)).quantity === 1, "wrong amounts");
});

check("photos and documents: add, name, order, take away", async (N) => {
  const { id } = await api.create(`${N} camera`);
  for (const name of ["a.png", "b.png"]) await api.send("haventory/item/attachment/add", { item_id: id, kind: "picture", filename: name, file_id: await upload(name, PNG, "image/png") });
  await api.send("haventory/item/attachment/add", { item_id: id, kind: "manual", filename: "m.pdf", file_id: await upload("m.pdf", "%PDF-1.4\n%%EOF\n", "application/pdf") });
  const kind = async (which) => (await api.get(id)).attachments.filter((a) => a.kind === which).sort((x, y) => x.order - y.order);
  const [first, second] = await kind("picture");
  await api.send("haventory/item/attachment/reorder", { item_id: id, kind: "picture", attachment_ids: [second.id, first.id] });
  must((await kind("picture"))[0].id === second.id, "not reordered");
  const [manual] = await kind("manual");
  await api.send("haventory/item/attachment/update", { item_id: id, attachment_id: manual.id, title: "Guide" });
  must((await kind("manual"))[0].title === "Guide", "no title");
  const url = `/api/haventory/media/${id}/${first.id}`;
  must((await rest("GET", url, { raw: true })).bytes.equals(PNG), "other bytes than were sent");
  must((await rest("GET", `${url}?size=thumb`, { raw: true })).status === 200, "no thumbnail");
  await api.send("haventory/item/attachment/remove", { item_id: id, attachment_id: first.id });
  must((await rest("GET", url, { raw: true })).status === 404, "the file is still served");
});

// A backup carries every status, so it would bring back the ones another check is making and deleting.
check("export, wipe one item, import: skip, replace, merge", (N) => inTurn(async () => {
  const item = await api.create(`${N} radio`, { tags: ["old"], quantity: 2, custom_fields: { a: "1" }, reminders: [{ date: day(4) }] });
  const document = await api.send("haventory/export", { filter: { q: N } });
  const strip = ({ version, updated_at, ...rest }) => JSON.stringify(rest);
  await api.send("haventory/item/delete", { item_id: item.id });
  must((await api.send("haventory/import/preview", { document })).valid, "its own export is not valid");
  await api.send("haventory/import/execute", { document });
  must(strip(await api.get(item.id)) === strip(item), await api.get(item.id));
  await api.send("haventory/item/update", { item_id: item.id, quantity: 9, tags: ["new"] });
  await api.send("haventory/import/execute", { document, policy: "skip" });
  must((await api.get(item.id)).quantity === 9, "skip overwrote it");
  await api.send("haventory/import/execute", { document, policy: "merge" });
  let now = await api.get(item.id);
  must(now.quantity === 2 && now.tags.slice().sort().join() === "new,old", now);
  await api.send("haventory/import/execute", { document, policy: "replace" });
  now = await api.get(item.id);
  must(now.tags.join() === "old", now);
  const { file_id } = { file_id: await upload("b.json", JSON.stringify(document), "application/json") };
  must((await api.send("haventory/import/preview", { file_id })).valid, "not valid as a file");
}));

check("a subscription ends when it is ended", async (N) => {
  const own = await connect();
  await own.send("haventory/subscribe", { topic: "locations" });
  const id = 1;
  const { id: place } = await own.send("haventory/location/create", { name: `${N} a` });
  await until(() => own.events.some((m) => m.event.topic === "locations"), "no event");
  await own.send("haventory/unsubscribe", { subscription: id });
  await sleep(200);
  own.events.length = 0;
  await own.send("haventory/location/delete", { location_id: place });
  await sleep(400);
  must(!own.events.length, own.events);
  own.close();
});

// --- every action, as an automation writes it --------------------------------------------
check("every action", async (N) => {
  const act = (name, data) => api.action(`haventory.${name}`, data);
  await act("item_create", { name: `${N} milk`, quantity: 3.0, low_stock_threshold: 1, tags: ["a"], reminder_date: "2027-01-31", reminder_interval: { unit: "months", count: 1 } });
  const [{ id }] = await api.items(`${N} milk`);
  const now = () => api.get(id);
  await act("item_update", { item_id: id, description: "x", custom_fields_set: { k: "v" } });
  must((await now()).custom_fields.k === "v", await now());
  await act("item_adjust_quantity", { item_id: id, delta: -1.0 });
  must((await now()).quantity === 2, await now());
  await act("item_set_quantity", { item_id: id, quantity: 5.0 });
  await act("item_check_out", { item_id: id, quantity: 2, due_date: day(1) });
  must((await now()).checkouts[0].quantity === 2, await now());
  await act("item_check_in", { item_id: id });
  await act("reminder_bump", { item_id: id });
  must((await now()).reminders[0].date === "2027-02-28", await now());
  await act("location_create", { name: `${N} fridge` });
  const place = (await api.send("haventory/location/list")).find((location) => location.name === `${N} fridge`);
  await act("item_move", { item_id: id, location_id: place.id });
  must((await now()).location_id === place.id, await now());
  const { response: found } = await api.action("haventory.item_find", { query: `${N} MILK` }, { return_response: true });
  must(found.total === 1 && found.items[0].item_id === id && found.items[0].location_path === `${N} fridge`, found);
  await act("location_update", { location_id: place.id, name: `${N} freezer` });
  await act("item_delete", { item_id: id });
  await act("location_delete", { location_id: place.id });
  must(!(await api.items(`${N} milk`)).length, "still there");
});

check("actions with nonsense are refused, and say what is wrong", async (N) => {
  const { id } = await api.create(`${N} nails`, { quantity: 5 });
  const refused = (name, data) => api.action(`haventory.${name}`, data).then(() => null, (error) => error);
  for (const quantity of [3.5, "3", "abc", "", "NaN", null, true, [], {}, -1]) {
    const error = await refused("item_set_quantity", { item_id: id, quantity });
    must(error && !/unknown_error|unexpected/i.test(`${error.code} ${error.message}`), [quantity, error?.message]);
  }
  for (const data of [{}, { item_id: "" }, { item_id: null }, { item_id: "nope" }, { name: `${N} nails` }]) {
    const error = await refused("item_delete", data);
    must(error && !/unknown_error|unexpected/i.test(`${error.code} ${error.message}`), [data, error?.message]);
  }
  must((await api.get(id)).quantity === 5, "something was written");
});

// --- spelling ------------------------------------------------------------------------------
check("one spelling per category and tag", async (N) => {
  await api.create(`${N} one`, { category: `${N} Straße` });
  must((await api.create(`${N} two`, { category: `  ${N} STRAßE ` })).category === `${N} Straße`, "a second spelling of a category");
  must((await api.create(`${N} three`, { tags: ["Camping", "camping", " CAMPING "] })).tags.join() === "camping", "a tag twice");
});

check("search takes anything", async (N) => {
  await api.create(`${N} Säge 100%`, { tags: ["holz"], custom_fields: { serial: "SN_99-Ab" } });
  const total = async (q) => (await api.send("haventory/item/list", { filter: { q }, limit: 1 })).total;
  for (const q of [`${N} sage`, `${N} SÄGE`, `säge ${N}`, `${N} sn_99-ab`, `${N} 100%`, `#holz ${N}`]) must((await total(q)) === 1, `"${q}" did not find it`);
  for (const q of ["%", "_", "\\", "(", "'", "<b>", "\u0000", "a".repeat(5000), ".*", "#", "  "]) must(Number.isInteger(await total(q)), `"${q}" broke the search`);
});

// --- strangers and hostile files --------------------------------------------------------------
check("signed out, or with a made-up path, there is nothing to see", async (N) => {
  const { id } = await api.create(`${N} safe`);
  await api.send("haventory/item/attachment/add", { item_id: id, kind: "picture", file_id: await upload("a.png", PNG, "image/png") });
  const [file] = (await api.get(id)).attachments;
  const url = `/api/haventory/media/${id}/${file.id}`;
  for (const auth of [null, "made-up"]) must((await rest("GET", url, { auth, raw: true })).status === 401, "a photo without signing in");
  must((await connect("made-up").catch((error) => error.message)) === "the token was refused", "a made-up token got in");
  for (const path of [
    "/api/haventory/media/../../secrets.yaml", "/api/haventory/media/..%2f..%2f/secrets.yaml", `/api/haventory/media/${id}/..%2f..%2fsecrets.yaml`,
    `${url}%00`, `${url}?size=../../x`, "/haventory_static/..%2f..%2f..%2fconfiguration.yaml",
  ]) {
    const { status, bytes } = await rest("GET", path, { raw: true });
    must(status >= 400 && status < 500 && !/homeassistant|secret/i.test(bytes), [path, status]);
  }
});

check("files that pretend to be photos", async (N) => {
  const { id } = await api.create(`${N} frame`);
  for (const [name, bytes] of Object.entries({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', html: "<html><script>alert(1)</script>", empty: "", exe: "MZ\0\0", zip: "PK\x03\x04",
  })) {
    const answer = await code("haventory/item/attachment/add", { item_id: id, kind: "picture", filename: "x.png", file_id: await upload("x.png", bytes, "image/png") });
    must(answer === "validation_error", `${name}: ${answer}`);
  }
  await api.send("haventory/item/attachment/add", { item_id: id, kind: "picture", filename: '../../pass"wd\r\nX-Evil: 1.png', file_id: await upload("x.png", PNG, "image/png") });
  const [file] = (await api.get(id)).attachments;
  const { headers } = await rest("GET", `/api/haventory/media/${id}/${file.id}`, { raw: true });
  must(!headers.get("x-evil") && headers.get("x-content-type-options") === "nosniff", [...headers]);
});

check("a household member who is no administrator", async (N) => {
  const { user } = await api.send("config/auth/create", { name: N, group_ids: ["system-users"], local_only: false });
  try {
    await api.send("config/auth_provider/homeassistant/create", { user_id: user.id, username: N, password: "pw-for-a-test" });
    const client_id = `${base}/`;
    const flow = await rest("POST", "/auth/login_flow", { body: { client_id, handler: ["homeassistant", null], redirect_uri: client_id }, auth: null });
    const login = await rest("POST", `/auth/login_flow/${flow.body.flow_id}`, { body: { client_id, username: N, password: "pw-for-a-test" }, auth: null });
    const grant = await rest("POST", "/auth/token", { body: new URLSearchParams({ grant_type: "authorization_code", code: login.body.result, client_id }), auth: null });
    const member = await connect(grant.body.access_token);
    const { id } = await member.create(`${N} mine`);
    await member.send("haventory/item/check_out", { item_id: id });
    must((await member.send("haventory/stats")).items_total >= 58, "cannot read");
    member.close();
  } finally {
    await api.send("config/auth/delete", { user_id: user.id });
  }
});

// --- what Home Assistant shows ------------------------------------------------------------------
check("the sensors and the calendar follow", async (N) => {
  const ids = (await rest("GET", "/api/states")).body.map((s) => s.entity_id).filter((id) => id.startsWith("sensor.haventory"));
  must(ids.length >= 5, ids);
  const lowId = ids.find((id) => /low/.test(id));
  const stats = async () => (await api.send("haventory/stats")).low_stock_count;
  const { id } = await api.create(`${N}, "quoted"; \\ line`, { quantity: 0, low_stock_threshold: 1, reminders: [{ date: "2027-01-31", interval: { unit: "months", count: 1 } }] });
  await until(async () => Number(await state(lowId)) === (await stats()), async () => [await state(lowId), await stats()]);
  const { body } = await rest("GET", "/api/calendars/calendar.haventory?start=2027-01-01T00:00:00Z&end=2027-07-01T00:00:00Z");
  const mine = body.filter((event) => event.summary.includes(N)).map((event) => event.start.date);
  must(mine.join() === "2027-01-31,2027-02-28,2027-03-31,2027-04-30,2027-05-31,2027-06-30", mine);
  await api.send("haventory/item/delete", { item_id: id });
});

check("an area is renamed, then deleted, in Home Assistant", async (N) => {
  const area = await api.send("config/area_registry/create", { name: `${N} shed` });
  const { id } = await api.create(`${N} spade`, { area_id: area.area_id });
  const found = async (q) => (await api.items(q)).some((item) => item.id === id);
  must(await found(`${N} shed`), "the area's name does not find it");
  await api.send("config/area_registry/update", { area_id: area.area_id, name: `${N} barn` });
  await until(() => found(`${N} barn`), "the new name does not find it");
  await api.send("config/area_registry/delete", { area_id: area.area_id });
  await until(async () => !(await found(`${N} barn`)), "the deleted area still finds it");
  await api.send("haventory/item/update", { item_id: id, name: `${N} spade 2` });
});

check("the shopping list: low goes on, restocked comes off", async (N) => {
  const [entry] = await api.send("config_entries/get", { domain: "haventory" });
  let list = await rest("POST", "/api/config/config_entries/flow", { body: { handler: "local_todo" } });
  list = await rest("POST", `/api/config/config_entries/flow/${list.body.flow_id}`, { body: { todo_list_name: `${N} list` } });
  const entity = `todo.${N}_list`;
  await until(async () => (await state(entity)) !== undefined, "no list");
  /** Go through the options form as it stands, with another list. */
  const connectTo = async (todo_entity_id) => {
    const { body: form } = await rest("POST", "/api/config/config_entries/options/flow", { body: { handler: entry.entry_id } });
    const now = (fields) =>
      Object.fromEntries(fields.map((f) => [f.name, f.type === "expandable" ? now(f.schema) : (f.description?.suggested_value ?? f.default)]).filter(([, value]) => value !== undefined));
    const body = { ...now(form.data_schema), todo: todo_entity_id ? { todo_entity_id } : {} };
    const { body: answer } = await rest("POST", `/api/config/config_entries/options/flow/${form.flow_id}`, { body });
    must(answer.type === "create_entry", answer);
    await sleep(1500);
  };
  try {
    await connectTo(entity);
    const lines = async () => (await api.send("todo/item/list", { entity_id: entity })).items.filter((i) => i.status !== "completed" && i.summary.includes(N)).map((i) => i.summary);
    const { id } = await api.create(`${N} tape`, { quantity: 0, low_stock_threshold: 2 });
    await until(async () => (await lines()).length === 1, lines);
    await api.send("haventory/item/set_quantity", { item_id: id, quantity: 9 });
    await until(async () => (await lines()).length === 0, lines);
    await api.send("haventory/item/set_quantity", { item_id: id, quantity: 0 });
    await until(async () => (await lines()).length === 1, lines);
    await api.send("haventory/item/delete", { item_id: id });
    await until(async () => (await lines()).length === 0, lines);
  } finally {
    await connectTo(null);
    await rest("DELETE", `/api/config/config_entries/entry/${list.body.result.entry_id}`);
  }
});

check("the notifications blueprint: import, use, get told", async (N) => {
  const yaml = readFileSync(new URL("../../../blueprints/automation/haventory/notifications.yaml", import.meta.url), "utf8");
  const path = `${N}/notifications.yaml`;
  await api.send("blueprint/save", { domain: "automation", path, yaml });
  try {
    await rest("POST", `/api/config/automation/config/${N}`, { body: { alias: N, use_blueprint: { path, input: { checkouts: true } } } });
    await until(async () => (await state(`automation.${N}`)) === "on", "the automation did not load");
    const told = async () => (await api.send("persistent_notification/get")).map((n) => n.message).filter((message) => message.includes(N)).sort();
    const { id } = await api.create(`${N} soap`, { quantity: 3, low_stock_threshold: 1 });
    await api.send("haventory/item/set_quantity", { item_id: id, quantity: 1 });
    await api.send("haventory/item/check_out", { item_id: id });
    await api.send("haventory/item/check_in", { item_id: id });
    await until(async () => (await told()).length === 3, told);
    must((await told()).join("|") === `${N} soap is back|${N} soap is running low: 1 left, threshold 1|${N} soap was checked out`, await told());
    for (const note of await api.send("persistent_notification/get")) {
      if (note.message.includes(N)) await api.action("persistent_notification.dismiss", { notification_id: note.notification_id });
    }
  } finally {
    await rest("DELETE", `/api/config/automation/config/${N}`);
    await api.send("blueprint/delete", { domain: "automation", path });
  }
});

check("the notifications blueprint: each inspection and reminder, with its note", async (N) => {
  const yaml = readFileSync(new URL("../../../blueprints/automation/haventory/notifications.yaml", import.meta.url), "utf8");
  const path = `${N}/notifications.yaml`;
  // Home Assistant's clock and day, not this machine's.
  const template = "{{ now().date() }} {{ (now() + timedelta(seconds=20)).strftime('%H:%M:%S') }}";
  const [date, digest_time] = (await rest("POST", "/api/template", { body: { template } })).body.split(" ");
  await api.create(`${N} boiler`, { inspections: [{ date, note: "call Tom" }] });
  await api.create(`${N} filter`, { reminders: [{ date, note: "buy one" }] });
  await api.send("blueprint/save", { domain: "automation", path, yaml });
  try {
    const input = { low_stock: false, digest: false, inspections: true, reminders: true, digest_time };
    await rest("POST", `/api/config/automation/config/${N}`, { body: { alias: N, use_blueprint: { path, input } } });
    const told = async () => (await api.send("persistent_notification/get")).filter(({ message }) => message.includes(N));
    await until(async () => (await told()).length === 2, told, 40000);
    const messages = (await told()).map(({ message }) => message).sort().join("|");
    must(messages === `Due today: ${N} boiler inspection: call Tom|Due today: ${N} filter reminder: buy one`, messages);
    for (const { notification_id } of await told()) await api.action("persistent_notification.dismiss", { notification_id });
  } finally {
    await rest("DELETE", `/api/config/automation/config/${N}`);
    await api.send("blueprint/delete", { domain: "automation", path });
  }
});

check("the Assist blueprint: ask where something is", async (N) => {
  const yaml = readFileSync(new URL("../../../blueprints/automation/haventory/ask_assist.yaml", import.meta.url), "utf8");
  const path = `${N}/ask_assist.yaml`;
  const place = await api.send("haventory/location/create", { name: `${N} attic` });
  await api.create(`${N} lantern`, { quantity: 2, location_id: place.id });
  await api.send("blueprint/save", { domain: "automation", path, yaml });
  try {
    await rest("POST", `/api/config/automation/config/${N}`, { body: { alias: N, use_blueprint: { path } } });
    await until(async () => (await state(`automation.${N}`)) === "on", "the automation did not load");
    const ask = async (text, language) => (await api.send("conversation/process", { text, language })).response.speech.plain.speech;
    const english = await ask(`Where is the ${N} lantern?`, "en");
    must(english === `${N} lantern, quantity 2, ${N} attic.`, english);
    const german = await ask(`Wo liegt die ${N} lantern?`, "de");
    must(german === `${N} lantern, Anzahl 2, ${N} attic.`, german);
  } finally {
    await rest("DELETE", `/api/config/automation/config/${N}`);
    await api.send("blueprint/delete", { domain: "automation", path });
  }
});

check("the language-model blueprint: the script answers with what it found", async (N) => {
  const yaml = readFileSync(new URL("../../../blueprints/script/haventory/find_item.yaml", import.meta.url), "utf8");
  const path = `${N}/find_item.yaml`;
  const { id } = await api.create(`${N} compass`);
  await api.send("blueprint/save", { domain: "script", path, yaml });
  try {
    await rest("POST", `/api/config/script/config/${N}`, { body: { alias: N, use_blueprint: { path } } });
    await until(async () => (await state(`script.${N}`)) === "off", "the script did not load");
    const { response } = await api.action(`script.${N}`, { query: `${N} compass` }, { return_response: true });
    must(response.total === 1 && response.items[0].item_id === id, response);
  } finally {
    await rest("DELETE", `/api/config/script/config/${N}`);
    await api.send("blueprint/delete", { domain: "script", path });
  }
});

check("diagnostics carry no names of things", async (N) => {
  await api.create(`${N} secret thing`);
  const [entry] = await api.send("config_entries/get", { domain: "haventory" });
  const { status, body } = await rest("GET", `/api/diagnostics/config_entry/${entry.entry_id}`);
  const text = typeof body === "string" ? body : JSON.stringify(body);
  must(status === 200 && text.length > 100 && !text.includes("secret thing"), [status, text.slice(0, 200)]);
});

const words = process.argv.slice(2);
await runChecks("server", checks.filter((entry) => words.every((word) => entry.name.includes(word))), { parallel: 4 });
if (!words.length) saveUsage("server");
api.close();
