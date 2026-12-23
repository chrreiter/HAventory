// Presses and types at random, and looks for anything a person would call broken: an error on the page, a word
// like "undefined", a page that no longer answers. The connection drops and the page is swapped now and then.
// It deletes and changes things: run it last, on the throwaway instance only.
//
//   instance.sh browser monkey.mjs [seconds] [seed]      BROWSER=chromium|firefox|webkit
import { SURFACES, connect, engine, launch, sleep, visit } from "./lib.mjs";

const seconds = Number(process.argv[2] ?? 50);
const seed = Number(process.argv[3] ?? Date.now() % 1e6);
const TEXTS = [
  "", " ", "a", "Hammer", "#camping", "a, b ;c", "0", "-1", "3.5", "1e5", "99999999999", "x".repeat(300), "<img src=x onerror=window.__pwn=1>",
  "ßüöä 🔨👩‍👩‍👧", "مرحبا", "\u202egnp.exe", "null", "{{ 7*7 }}", "2027-02-30", "\t\n", "OK", "tOOls",
];
const DAYS = ["2027-03-01", "0026-01-01", "2020-01-01", "9999-12-31"];

/** In the page: every control of ours a finger could reach now, and all words on screen. */
function look(root) {
  const find = (node) => {
    for (const el of node.querySelectorAll("*")) {
      const found = el.localName === root ? el : el.shadowRoot && find(el.shadowRoot);
      if (found) return found;
    }
    return null;
  };
  const host = find(document);
  if (!host) return null;
  const words = [];
  const all = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) words.push(child.data);
      if (child.nodeType !== 1 || /^(STYLE|SCRIPT)$/i.test(child.tagName)) continue;
      for (const name of ["aria-label", "title", "placeholder"]) if (child.getAttribute(name)) words.push(child.getAttribute(name));
      if (child.matches("button, input, select, textarea, a[href], label, [role=option], [role=menuitem], [role=tab], [tabindex='0']")) all.push(child);
      if (child.shadowRoot) walk(child.shadowRoot);
      walk(child);
    }
  };
  walk(host.shadowRoot);
  window.__els = [];
  const controls = [];
  for (const el of all) {
    const box = el.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    if (box.width < 2 || box.height < 2 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    let top = document.elementFromPoint(x, y);
    while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
    let node = top;
    while (node && node !== el) node = node.parentNode ?? node.host;
    if (node) controls.push({ i: window.__els.push(el) - 1, x, y, tag: el.tagName, type: el.type ?? "", id: el.dataset.testid ?? el.textContent.trim().slice(0, 30) });
  }
  return { controls, words, pwned: Boolean(window.__pwn) };
}

const setValue = ([i, value]) => {
  const el = window.__els[i];
  if (el.tagName === "SELECT") el.selectedIndex = Math.floor(value * el.options.length);
  else {
    el.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
};

async function reconnect(away) {
  const main = document.querySelector("home-assistant").shadowRoot.querySelector("home-assistant-main");
  const holder = main.shadowRoot.querySelector("partial-panel-resolver");
  const page = holder.lastChild;
  if (away) page.remove();
  document.querySelector("home-assistant").hass.connection.reconnect(true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (away) holder.appendChild(page);
}

async function play(browser, surface, ownSeed) {
  let state = ownSeed;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const ui = await visit(browser, surface);
  const { page } = ui;
  const trail = [];
  const bad = new Set();
  const note = (text) => bad.add(`${text}\n      after ${trail.slice(-6).join(" | ")}`);
  const end = Date.now() + seconds * 1000;
  let steps = 0;
  let errors = 0;
  while (Date.now() < end) {
    steps++;
    ui.leave = random() < 0.5;
    const seen = await page.evaluate(look, SURFACES[surface].root).catch(() => null);
    if (!seen?.controls.length) {
      trail.push("lost the page");
      await ui.open().catch(() => {});
      continue;
    }
    if (seen.pwned) note("text ran as code");
    for (const text of seen.words) {
      if (/\bundefined\b|\bNaN\b|\[object |Invalid Date|unexpected error|^\{\w+\}$/.test(text) && !TEXTS.includes(text.trim())) note(`says "${text.trim().slice(0, 90)}"`);
    }
    if (ui.errors.length > errors) note(ui.errors[(errors = ui.errors.length) - 1]);
    const dice = random();
    const target = pick(seen.controls);
    const name = `${target.tag.toLowerCase()} ${target.id}`;
    try {
      if (dice < 0.04) {
        const away = random() < 0.4;
        trail.push(away ? "page swapped" : "connection dropped");
        await page.evaluate(reconnect, away);
      } else if (dice < 0.1) {
        const key = pick(["Escape", "Enter", "Tab", "Control+Enter", "ArrowDown", "Space", "Delete"]);
        trail.push(`key ${key}`);
        await page.keyboard.press(key);
      } else if (dice < 0.13) {
        trail.push("wheel");
        await page.mouse.move(200, 400);
        await page.mouse.wheel(0, pick([-600, 600, 3000]));
      } else if (target.type === "file") {
        continue;
      } else if (target.tag === "SELECT") {
        trail.push(`choose in ${name}`);
        await page.evaluate(setValue, [target.i, random()]);
      } else if (/INPUT|TEXTAREA/.test(target.tag) && !/checkbox|radio|color/.test(target.type)) {
        const value = target.type === "date" ? pick(DAYS) : pick(TEXTS);
        trail.push(`type "${value.slice(0, 20)}" in ${name}`);
        await page.mouse.click(target.x, target.y);
        await page.evaluate(setValue, [target.i, value]);
      } else {
        const times = random() < 0.1 ? 3 : 1;
        trail.push(`press ${name}${times > 1 ? " three times" : ""}`);
        await page.mouse.click(target.x, target.y, { clickCount: times });
      }
    } catch (error) {
      trail.push(`(${error.message.split("\n")[0].slice(0, 60)})`);
    }
    await sleep(pick([10, 40, 120]));
  }
  // It still has to work after all that.
  ui.leave = true;
  await ui.open().catch((error) => note(`the page no longer opens: ${error.message.split("\n")[0]}`));
  await ui.close();
  console.log(`${bad.size ? "FAIL" : "PASS"} ${engine} ${surface}: ${steps} steps, seed ${ownSeed}`);
  for (const line of [...bad].slice(0, 8)) console.log(`   ${line}`);
  if (bad.size) process.exitCode = 1;
}

const browser = await launch();
await Promise.all(Object.keys(SURFACES).map((surface, k) => play(browser, surface, seed + k)));
await browser.close();
const api = await connect();
const health = await api.send("haventory/health");
console.log(health.healthy ? "PASS the store is healthy" : `FAIL ${JSON.stringify(health)}`);
api.close();
