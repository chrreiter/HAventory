// Screenshot HAventory's setup dialog in the profile's language, optionally submitting it.
//
// Opened via /_my_redirect/config_flow_start?domain=haventory, which only works with no entry configured.
//
// Usage (from the skill dir):
//   node shot_config_flow.mjs [--out <prefix>] [--submit]

import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { haConfig } from "./card_views.mjs";
import { LOGIN_REJECTED, atLoginPage, signIn } from "./login.mjs";

const skillDir = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const { base, token } = haConfig();
if (!token) {
  console.error("Missing HA_TOKEN (env or repo-root .env)");
  process.exit(2);
}
const prefix = flag("--out", "config-flow");
const submit = args.includes("--submit");

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 1000 },
  serviceWorkers: "block",
});
const page = await context.newPage();
page.on("console", (m) => {
  if (m.type() === "error") console.error(`console: ${m.text()}`);
});

await signIn(page, { base, token });

await page.goto(base + "/_my_redirect/config_flow_start?domain=haventory", {
  waitUntil: "domcontentloaded",
});
if (atLoginPage(page)) {
  console.error(LOGIN_REJECTED);
  await browser.close();
  process.exit(1);
}
await page.waitForTimeout(4000);
// HA asks "Do you want to set up <integration>?" first; that is its own
// dialog, not the integration's step.
const confirm = page.getByRole("button", { name: /^(OK|Ja|Yes)$/ }).first();
if (await confirm.count()) {
  await confirm.click();
  await page.waitForTimeout(4000);
}
await page.screenshot({ path: path.join(skillDir, `${prefix}-step.png`) });

if (submit) {
  const button = page.getByRole("button", { name: /^(Absenden|Submit|Bestätigen|OK|Weiter|Next)$/i }).first();
  await button.click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(skillDir, `${prefix}-created.png`) });
}

await browser.close();
console.log(`wrote ${prefix}-step.png${submit ? ` and ${prefix}-created.png` : ""}`);
