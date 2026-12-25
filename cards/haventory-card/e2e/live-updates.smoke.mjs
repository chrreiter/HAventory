// @ts-check
// End-to-end smoke test: live updates on the HAventory Lovelace card, and an item added on the
// sidebar page.
//
// WHY THIS EXISTS
// ---------------
// The unit suite mocks Home Assistant's WebSocket layer. A regression once slipped
// through green unit tests because the mock delivered the *wrong* frame shape to the
// subscription callback (the whole `{id,type:'event',event}` envelope instead of the
// inner `event` payload that real HA delivers). The card silently stopped reflecting
// live inventory changes, yet every unit test stayed green (PR #93). A mock can only
// ever be as truthful as its author's model of the contract — so the only thing that
// catches "green tests, dead feature" is driving the *real* card against a *real* HA.
//
// WHAT IT ASSERTS (the Fix #1 path, end to end)
// ---------------------------------------------
//   1. Create an item over a SEPARATE, out-of-band WS connection — never the card's own
//      hass connection — so the ONLY way the card can learn about it is the backend's
//      subscription broadcast. The new row must appear WITHOUT any manual re-list.
//   2. Change its quantity out-of-band -> the row's quantity must update live.
//   3. Delete it out-of-band -> the row must disappear live.
//   4. The sidebar page opens, and an item added there by hand reaches the server. The page and
//      its form come to Home Assistant another way than a card does (`panel_custom`).
//   5. An export is saved under its own name, by the browser and by the Android app, which is handed
//      the file over a bridge that a stub stands in for here.
//   6. No card-related console errors or uncaught page errors throughout.
//
// This is an OPT-IN online test: it does nothing unless
// RUN_ONLINE is set. It needs a running HA with the card on a dashboard, HA_BASE_URL +
// HA_TOKEN (env or repo-root .env), Playwright installed, and a Chromium browser
// (`npx playwright install chromium`).
//
// Usage (from cards/haventory-card/):
//   RUN_ONLINE=1 node e2e/live-updates.smoke.mjs [--path <ha-url-path>]
//   RUN_ONLINE=1 npm run test:e2e
//
// Which dashboard view holds the card is discovered from the instance rather than
// assumed — see card_views.mjs. `--path` forces one.
//
// Exit codes: 0 = pass or skipped, 1 = a live-update assertion failed, 2 = misconfig.

import { cardPath, haConfig } from '../../../.claude/skills/run-haventory/card_views.mjs';

// --- opt-in gate ---------------------------------------------------------
if (!process.env.RUN_ONLINE) {
  console.log('SKIP: RUN_ONLINE is not set (this is an opt-in online browser test).');
  process.exit(0);
}

// --- config: env wins, repo-root .env fills the gaps ---------------------
const { base, token } = haConfig();
if (!token) {
  console.error('FAIL(config): missing HA_TOKEN (env or repo-root .env).');
  process.exit(2);
}

const args = process.argv.slice(2);
/** @type {(name: string, dflt: string | null) => string | null} */
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  const value = args[i + 1];
  return i >= 0 && value ? value : dflt;
};

// Playwright is an optional peer of this smoke — resolve it lazily so a plain
// `npm run test:e2e` on a machine without a browser skips cleanly instead of crashing.
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('SKIP: Playwright is not installed. Run `npm i` then `npx playwright install chromium`.');
  process.exit(0);
}

// Every assertion is on `hv-list-row`, the narrow branch, so use a view holding the card in a normal column (a
// panel view renders the table).
const urlPath = await cardPath('column', { override: flag('--path', null) });

// Unique, greppable names so we never collide with real data and cleanup is targeted.
// Date.now() is fine here — this is a standalone Node script, not a workflow.
const stamp = Date.now();
const nameA = `e2e_smoke_${stamp}_a`; // created under this name
const nameB = `e2e_smoke_${stamp}_b`; // renamed to this out-of-band to prove live replace
const nameC = `e2e_smoke_${stamp}_c`; // typed into the form on the sidebar page

// --- in-page out-of-band WS command ---
// Runs inside the page: a fresh HA WebSocket that authenticates, sends one command and closes. Not the card's
// connection, so the card learns of the change only through its subscription.
/**
 * @param {import('playwright').Page} page
 * @param {Record<string, unknown>} command
 * @returns {Promise<{ result?: any, error?: { code: string, message: string } }>}
 */
async function wsCommand(page, command) {
  return page.evaluate(
    ([wsUrl, accessToken, cmd]) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const done = (/** @type {any} */ v) => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          resolve(v);
        };
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          reject(new Error('ws timeout'));
        }, 15000);
        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error('ws error'));
        };
        ws.onmessage = (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'auth_required') {
            ws.send(JSON.stringify({ type: 'auth', access_token: accessToken }));
          } else if (msg.type === 'auth_invalid') {
            clearTimeout(timer);
            done({ error: { code: 'auth_invalid', message: msg.message } });
          } else if (msg.type === 'auth_ok') {
            ws.send(JSON.stringify({ id: 1, ...cmd }));
          } else if (msg.type === 'result' && msg.id === 1) {
            clearTimeout(timer);
            done(msg.success ? { result: msg.result } : { error: msg.error });
          }
        };
      }),
    [base.replace(/^http/, 'ws') + '/api/websocket', token, command],
  );
}

// --- small polling helper (no @playwright/test expect here) --------------
/**
 * Poll `predicate` with the page `waitFor` is waiting on.
 *
 * @param {import('playwright').Page} page
 * @param {(page: import('playwright').Page) => Promise<boolean>} predicate
 * @param {{ timeout?: number, interval?: number, label?: string }} [options]
 */
async function waitFor(page, predicate, { timeout = 12000, interval = 250, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await predicate(page)) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label} (${timeout}ms)`);
    await page.waitForTimeout(interval);
  }
}

// The card row carrying an item name (Playwright CSS pierces open shadow roots). The name always renders, so it
// is the reliable signal.
/** @type {(page: import('playwright').Page, name: string) => import('playwright').Locator} */
const rowByName = (page, name) => page.locator('haventory-card hv-list-row', { hasText: name });

// --- drive ---------------------------------------------------------------
/** @type {string[]} */
const consoleErrors = [];
/** @type {string[]} */
const pageErrors = [];
const browser = await chromium.launch();
let createdId = null;
/** @type {Error | null} */
let failure = null;
/** @type {import('playwright').Page | null} */
let page = null;

try {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.addInitScript(
    ([hassUrl, accessToken]) => {
      localStorage.setItem(
        'hassTokens',
        JSON.stringify({
          access_token: accessToken,
          token_type: 'Bearer',
          refresh_token: 'unused-long-lived',
          expires_in: 1800,
          expires: Date.now() + 365 * 24 * 3600 * 1000,
          hassUrl,
          clientId: hassUrl + '/',
        }),
      );
    },
    [base, token],
  );

  await page.goto(base + urlPath, { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/auth/authorize')) {
    throw new Error('redirected to login — hassTokens injection rejected (is HA_TOKEN valid?)');
  }
  await page.waitForSelector('haventory-card', { timeout: 30000 });
  await page.waitForTimeout(2500); // let the card's initial WS subscription + list settle

  // Sanity: neither row must exist yet (proves the later appearance is live).
  if ((await rowByName(page, nameA).count()) !== 0 || (await rowByName(page, nameB).count()) !== 0) {
    throw new Error('a smoke-test row was already present before creation');
  }

  // (1) create out-of-band -> row must appear via subscription, no re-list (store.unshift)
  const created = await wsCommand(page, { type: 'haventory/item/create', name: nameA, quantity: 1 });
  if (created.error) throw new Error(`create failed: ${JSON.stringify(created.error)}`);
  createdId = created.result?.id;
  if (!createdId) throw new Error('create returned no id');
  await waitFor(page, async (p) => (await rowByName(p, nameA).count()) > 0, {
    label: 'created row to appear live',
  });
  console.log('  ok: created item appeared live (no manual re-list)');

  // (2) rename out-of-band -> row updates IN PLACE: nameB appears, nameA is gone
  //     (store replace branch; name always renders regardless of column prefs)
  const upd = await wsCommand(page, {
    type: 'haventory/item/update',
    item_id: createdId,
    name: nameB,
    expected_version: created.result.version,
  });
  if (upd.error) throw new Error(`update failed: ${JSON.stringify(upd.error)}`);
  await waitFor(
    page,
    async (p) => (await rowByName(p, nameB).count()) > 0 && (await rowByName(p, nameA).count()) === 0,
    { label: 'rename to reflect live (in-place replace)' },
  );
  console.log('  ok: rename reflected live (in-place replace)');

  // (3) delete out-of-band -> row must disappear live (store.splice)
  const del = await wsCommand(page, {
    type: 'haventory/item/delete',
    item_id: createdId,
    expected_version: upd.result?.version ?? created.result.version + 1,
  });
  if (del.error) throw new Error(`delete failed: ${JSON.stringify(del.error)}`);
  createdId = null; // deleted; nothing to clean up
  await waitFor(page, async (p) => (await rowByName(p, nameB).count()) === 0, {
    label: 'deleted row to disappear live',
  });
  console.log('  ok: deletion reflected live');

  // (4) the sidebar page: open it, add an item with the form, and ask the server for it
  await page.goto(base + '/haventory', { waitUntil: 'domcontentloaded' });
  /** @type {(id: string) => import('playwright').Locator} */
  const control = (id) =>
    /** @type {import('playwright').Page} */ (page).locator(`haventory-panel [data-testid="${id}"]`);
  await control('full-add-item').click({ timeout: 30000 });
  await control('editor-name').fill(nameC);
  await control('editor-save').click();
  await waitFor(
    page,
    async (p) => {
      const listed = await wsCommand(p, { type: 'haventory/item/list', filter: { q: nameC } });
      if (listed.error) throw new Error(`list failed: ${JSON.stringify(listed.error)}`);
      createdId = listed.result.items[0]?.id ?? null;
      return createdId !== null;
    },
    { label: 'the item added on the sidebar page to be stored' },
  );
  console.log('  ok: an item added on the sidebar page was stored');

  // (5) export the backup twice: as a browser download, then handed to the Android app
  const backupName = /^HAventory-backup-\d{4}-\d\d-\d\dT\d{6}\.json$/;
  const exportAll = async () => {
    await control('full-overflow').locator('button').first().click();
    await control('full-overflow').locator('[data-id="export-all"]').click();
  };
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), exportAll()]);
  if (!backupName.test(download.suggestedFilename())) {
    throw new Error(`the browser saves an export as ${download.suggestedFilename()}`);
  }
  // Set only now: Home Assistant signs in through the bridge when it finds one on loading.
  await page.evaluate(() => {
    const postMessage = (/** @type {string} */ message) => sessionStorage.setItem('smoke-to-app', message);
    Object.assign(window, { externalAppV2: { postMessage } });
  });
  await exportAll();
  let message = '';
  await waitFor(
    page,
    async (p) => {
      message = (await p.evaluate(() => sessionStorage.getItem('smoke-to-app'))) ?? '';
      return message !== '';
    },
    { label: 'the export to be handed to the Android app' },
  );
  const { type, payload } = JSON.parse(message);
  if (type !== 'externalBus' || payload.type !== 'handleBlob' || !backupName.test(payload.filename)) {
    throw new Error(`the Android app is handed ${type}/${payload.type} named ${payload.filename}`);
  }
  console.log('  ok: an export is saved under its own name, in the browser and in the Android app');
} catch (e) {
  failure = /** @type {Error} */ (e);
} finally {
  // Best-effort cleanup so a mid-run failure never leaves e2e_smoke_ junk behind.
  if (createdId && page) {
    try {
      await wsCommand(page, { type: 'haventory/item/delete', item_id: createdId });
    } catch {
      /* container is disposable; ignore */
    }
  }
  await browser.close();
}

// --- verdict ---
// Only card-relevant noise fails the run: uncaught page exceptions or console errors mentioning the
// integration.
const cardConsoleErrors = consoleErrors.filter((t) => /haventory/i.test(t));
const problems = [];
if (failure) problems.push(`assertion: ${failure.message}`);
if (pageErrors.length) problems.push(`uncaught page errors: ${pageErrors.slice(0, 5).join(' | ')}`);
if (cardConsoleErrors.length)
  problems.push(`card console errors: ${cardConsoleErrors.slice(0, 5).join(' | ')}`);

if (problems.length) {
  console.error('\nFAIL: browser smoke test');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\nPASS: the card shows live create / rename / delete; the sidebar page adds an item and exports.');
process.exit(0);
