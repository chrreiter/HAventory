// Take the README's screenshots from an instance filled by demo_inventory.py.
//
// Usage (from the skill dir): node readme_shots.mjs [--only screens,full-view,item-editor,phone]
//
// Writes docs/assets/screenshots/<name>.png. Needs the card on a panel-mode view, which card_views.mjs finds.
// Never point it at a real household: the pictures are published.

import { chromium, devices } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { cardPath, haConfig } from "./card_views.mjs";
import { LOGIN_REJECTED, atLoginPage, signIn } from "./login.mjs";

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docs/assets/screenshots");
const { base, token } = haConfig();
const onlyAt = process.argv.indexOf("--only");
const only = onlyAt > 0 ? process.argv[onlyAt + 1].split(",") : null;
const wanted = (name) => !only || only.includes(name);

const browser = await chromium.launch({ args: ["--touch-events=enabled"] });

/** A signed-in page on `url`, once `ready` is visible; the picture waits for rows, fonts and thumbnails. */
async function open(url, ready, options) {
  // Home Assistant's service worker reloads a fresh page mid-run.
  const context = await browser.newContext({ locale: "en-US", serviceWorkers: "block", ...options });
  await signIn(context, { base, token });
  const page = await context.newPage();
  await page.goto(base + url);
  if (atLoginPage(page)) throw new Error(LOGIN_REJECTED);
  await page.locator(ready).first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500);
  return page;
}

const byId = (id) => `[data-testid="${id}"]`;

if (wanted("screens")) {
  // One height for all three; the background is clear and the label grey, to suit a light and a dark page.
  const screens = [
    ["Phone", "list-row", { ...devices["Pixel 7"], viewport: { width: 412, height: 839 }, deviceScaleFactor: 2 }],
    ["Tablet", "table-row", { viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, hasTouch: true }],
    ["Monitor", "table-row", { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 }],
  ];
  // The list starts with the item written last, to the second, and an open one keeps its order.
  const setup = await open("/haventory", `haventory-panel ${byId("list-row")}`, screens[0][2]);
  await setup.evaluate(async (names) => {
    const { hass } = document.querySelector("home-assistant");
    const { items } = await hass.callWS({ type: "haventory/item/list", limit: 100 });
    for (const name of names) {
      const { id, quantity } = items.find((item) => item.name === name);
      await hass.callWS({ type: "haventory/item/set_quantity", item_id: id, quantity });
      await new Promise((done) => setTimeout(done, 1100));
    }
  }, ["Board game, Azul", "Ladder", "Espresso machine", "Folding chairs"]);
  await setup.context().close();

  const figures = [];
  for (const [label, row, options] of screens) {
    const page = await open("/haventory", `haventory-panel ${byId(row)}`, options);
    const png = (await page.screenshot()).toString("base64");
    figures.push(`<figure><img src="data:image/png;base64,${png}"><figcaption>${label}</figcaption></figure>`);
    await page.context().close();
  }
  const sheet = await browser.newPage({ viewport: { width: 1280, height: 600 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<style>
      body { margin: 0; }
      main { display: inline-flex; gap: 16px; padding: 1px; }
      figure { margin: 0; }
      img { display: block; height: 420px; border-radius: 10px; box-shadow: 0 0 0 1px #8b949e59; }
      figcaption { padding: 10px 0 4px; font: 500 15px Roboto, sans-serif; color: #768390; }
    </style><main>${figures.join("")}</main>`);
  await sheet.locator("main").screenshot({ path: path.join(outDir, "screens.png"), omitBackground: true });
}

if (wanted("full-view")) {
  const page = await open("/haventory", `haventory-panel ${byId("table-row")}`, {
    viewport: { width: 1520, height: 960 },
    deviceScaleFactor: 2,
  });
  await page.locator(`${byId("table-sort")}[data-field="name"]`).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, "full-view.png") });
  await page.context().close();
}

if (wanted("item-editor")) {
  const page = await open(await cardPath("wide"), `haventory-card ${byId("list-row")}`, {
    viewport: { width: 1280, height: 1075 },
    deviceScaleFactor: 2,
  });
  const row = page.locator(byId("list-row"), { hasText: "Espresso machine" });
  await page.locator(byId("search-input")).fill("espresso");
  await page.waitForTimeout(1200);
  await row.hover();
  await row.locator(byId("row-edit")).click();
  await page.locator(byId("item-editor")).waitFor();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1500);
  await page.locator("haventory-card").screenshot({ path: path.join(outDir, "item-editor.png") });
  await page.context().close();
}

if (wanted("phone")) {
  const phone = { ...devices["iPhone 15"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
  // On the panel-mode view the card fills the screen; its layout still follows the phone's width.
  const view = await cardPath("wide");
  const shots = [];
  const shoot = async (steps) => {
    const page = await open(view, `haventory-card ${byId("list-row")}`, phone);
    await steps(page);
    await page.waitForTimeout(1200);
    shots.push((await page.screenshot()).toString("base64"));
    await page.context().close();
  };
  await shoot(async () => {});
  await shoot(async (page) => {
    await page.locator(byId("search-input")).fill("chairs");
    await page.waitForTimeout(1200);
    await page.locator(byId("row-name"), { hasText: "Folding chairs" }).tap();
  });
  await shoot((page) => page.locator(byId("filter-toggle")).tap());

  const sheet = await browser.newPage({ viewport: { width: 1275, height: 894 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<style>
      body { margin: 0; padding: 25px; display: flex; gap: 27px; background: #edf1f6; }
      img { width: 390px; height: 844px; border-radius: 18px; box-shadow: 0 0 0 1px #d3dae3; }
    </style>${shots.map((png) => `<img src="data:image/png;base64,${png}">`).join("")}`);
  await sheet.screenshot({ path: path.join(outDir, "phone.png") });
}

await browser.close();
