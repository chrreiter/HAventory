/** Helpers the `hv-card-shell.*.test.ts` files share. Importing it puts the stubbed width back after each test. */
import './components/hv-card-shell';
import { mountHost, q, settle, stubElementWidth } from './test.utils';
import type { HVCardShell } from './components/hv-card-shell';
import type { Item, Location } from './store/types';

export function loc(id: string, name: string, parentId: string | null = null): Location {
  const display = parentId ? `${parentId} / ${name}` : name;
  return {
    id,
    name,
    parent_id: parentId,
    area_id: null,
    path: {
      id_path: parentId ? [parentId, id] : [id],
      name_path: parentId ? [parentId, name] : [name],
      display_path: display,
      sort_key: display.toLowerCase(),
    },
  };
}

// The shell measures its own element, so the two layouts are two widths. A
// phone is 375px; 1280 is any dashboard column wider than the breakpoint.
const PHONE_WIDTH = 375;
const DESKTOP_WIDTH = 1280;

let restoreWidth: (() => void) | null = null;

/** Lays the shell out as a phone or as a wide dashboard column, until the test ends. */
export function setShellWidth(mobile = false) {
  restoreWidth?.();
  restoreWidth = stubElementWidth(mobile ? PHONE_WIDTH : DESKTOP_WIDTH);
}

export async function mountShell(opts: { items?: Item[]; locations?: Location[]; mobile?: boolean } = {}) {
  setShellWidth(opts.mobile);
  return mountHost<HVCardShell>('hv-card-shell', {
    items: opts.items ?? [],
    locations: opts.locations ?? [],
  });
}

/** The first row the list draws. */
export const firstRow = (sr: ShadowRoot) =>
  (sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelector('hv-list-row') as HTMLElement;

/** Clicks the card's overflow trigger and waits for the menu to draw. */
export async function openCardMenu(el: HVCardShell, sr: ShadowRoot) {
  const menu = sr.querySelector('[data-testid="card-overflow"]') as HTMLElement;
  (menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement).click();
  await settle(el);
  return menu;
}

export function typeInto(input: HTMLInputElement, text: string) {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
}

export const DELETED_ELSEWHERE = 'This item was deleted on another device.';
export const DELETED_ELSEWHERE_UNSAVED =
  'This item was deleted on another device. Your unsaved changes were not saved.';

/** What the card says about a form or sheet another device's delete closed, or null. */
export function deletedNotice(sr: ShadowRoot): string | null {
  return q<HTMLElement & { message: string }>(sr, '[data-testid="deleted-notice"] hv-banner')?.message ?? null;
}

afterEach(() => {
  restoreWidth?.();
  restoreWidth = null;
});
