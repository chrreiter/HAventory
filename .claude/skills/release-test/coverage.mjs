// Did the release test use everything there is? Compares what the runs recorded in out/used-*.json with the
// controls in the card's source, the commands in ws.py and the actions in services.yaml. Something new that no
// check uses shows up here: add a step for it, or a line with the reason to EXEMPT.
//
//   node coverage.mjs        after actions, misuse and server have run
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const here = fileURLToPath(new URL("./", import.meta.url));

/** What no check presses, and why that is fine. */
const EXEMPT = {
  "degraded-live-refresh": "appears after a minute and a half without the integration",
  "editor-cf-key-hint": "words, not a control",
  "editor-inspection-caption": "the label of the date field",
  "editor-document-open": "opens a tab; its address is fetched instead",
  "sheet-document-open": "opens a tab; its address is checked instead",
  "editor-manual-picker": "opens the system's file dialog; the input in it is used directly",
  "editor-photo-camera": "opens the camera; the input in it is used directly",
  "editor-photo-picker": "opens the system's file dialog; the input in it is used directly",
  "status-color-custom": "opens the system's colour dialog; the field beside it is used",
};

const used = { controls: new Set(), seen: new Set(), commands: new Set(), services: new Set() };
const runs = globSync(`${here}out/used-*.json`);
for (const file of runs) {
  for (const [key, names] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) names.forEach((name) => used[key].add(name));
}

const controls = new Set();
for (const file of globSync(`${root}cards/haventory-card/src/**/*.ts`)) {
  if (file.includes(".test.")) continue;
  const source = readFileSync(file, "utf8");
  for (const { 1: id, index } of source.matchAll(/\b(?:data-)?testid="([^"$]+)"/g)) {
    const tag = [...source.slice(0, index).matchAll(/<([a-z][\w-]*)/g)].at(-1)?.[1];
    if (["button", "input", "select", "textarea", "a", "label", "hv-choice"].includes(tag)) controls.add(id);
  }
}
// Menu entries, table buttons and badges have names made while drawing; the runs saw them on screen.
for (const name of used.seen) controls.add(name);
const touched = new Set([...used.controls].flatMap((name) => [name, name.split(":")[0]]));

const read = (path, pattern) => [...readFileSync(root + path, "utf8").matchAll(pattern)].map((match) => match[1]);
const gaps = {
  "controls nobody pressed": [...controls].filter((id) => !touched.has(id) && !EXEMPT[id]),
  "commands nobody sent": read("custom_components/haventory/ws.py", /"(haventory\/[a-z_/]+)"/g).filter((name) => !used.commands.has(name)),
  "actions nobody called": read("custom_components/haventory/services.yaml", /^([a-z_]+):$/gm).filter((name) => !used.services.has(name)),
  "exemptions no longer needed": Object.keys(EXEMPT).filter((id) => touched.has(id) || !controls.has(id)),
};
console.log(`${runs.length} runs; ${controls.size} controls, ${touched.size} names pressed`);
for (const [title, names] of Object.entries(gaps)) {
  const list = [...new Set(names)].sort();
  console.log(`${title}: ${list.length}${list.length ? `\n  ${list.join("\n  ")}` : ""}`);
  if (list.length) process.exitCode = 1;
}
