import { html } from 'lit';
import './hv-detail-sheet';
import './hv-item-editor';
import { setLanguage } from '../i18n';
import {
  all,
  componentCss,
  discardAsker,
  makeAttachment,
  makeItem,
  makeManual,
  makeMediaBindings,
  mountComponent,
  q,
  settle as settleEl,
  defined,
  stubClipboard,
} from '../test.utils';
import type { ClipboardStub } from '../test.utils';
import { MEDIA_NAME_TOKEN_PARAM, attachmentNameToken } from '../ui/media';
import { toIsoDate } from '../ui/relative-time';
import type { EditorActions, HVDetailSheet } from './hv-detail-sheet';
import type { HVBottomSheet } from './hv-bottom-sheet';
import type { Item } from '../store/types';

/** The form as a host draws it into the sheet. */
const editorIn = (el: HVDetailSheet, on: EditorActions) => html`<hv-item-editor
  data-testid="sheet-editor"
  mobile
  noHeader
  .item=${el.item}
  .confirmDiscard=${el.confirmDiscard}
  .busy=${el.busy}
  .errorMessage=${el.errorMessage}
  @cancel=${on.cancel}
  @delete-item=${on.deleteItem}
></hv-item-editor>`;

async function mount(item: Partial<Item>, props: Partial<HVDetailSheet> = {}) {
  const { el } = await mountComponent<HVDetailSheet>(
    'hv-detail-sheet',
    { item: makeItem(item), open: true, ...props },
    { renders: 2 },
  );
  el.editorTemplate = (on) => editorIn(el, on);
  return el;
}

/** The lightbox is its own component, one shadow root below this sheet. */
const lightbox = (el: HVDetailSheet, sel = '[data-testid="lightbox"]') =>
  q(el, 'hv-lightbox')?.shadowRoot?.querySelector<HTMLElement>(sel) ?? null;
/** The lightbox is a child, so opening or moving it needs the child's update too. */
const settle = async (el: HVDetailSheet) => {
  await settleEl(el);
  await q<HTMLElement & { updateComplete?: Promise<unknown> }>(el, 'hv-lightbox')?.updateComplete;
};

/** jsdom lays out no shadow DOM, so type sizes are asserted on the sheet. */
function captured(el: HVDetailSheet, names: string[]) {
  const seen: string[] = [];
  for (const name of names) el.addEventListener(name, () => seen.push(name));
  return seen;
}

/** The form the sheet swaps in, with the element's own update handle. */
type EditorEl = HTMLElement & { updateComplete: Promise<unknown>; dirty: boolean };

/** Press the read view's Edit and hand back the form that replaces it. */
async function openEditor(el: HVDetailSheet) {
  (q(el, '[data-testid="sheet-edit"]') as HTMLButtonElement).click();
  await settle(el);
  return q<EditorEl>(el, '[data-testid="sheet-editor"]')!;
}

/** A control inside the form's own shadow root. */
const inEditor = <T extends HTMLElement = HTMLElement>(editor: HTMLElement, testid: string) =>
  editor.shadowRoot?.querySelector(`[data-testid="${testid}"]`) as T;

/** Type into the form's name field and let the sheet catch up. */
async function typeName(el: HVDetailSheet, editor: HTMLElement, value: string) {
  const field = inEditor<HTMLInputElement>(editor, 'editor-name');
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await settle(el);
  return field;
}

// The scroll box outlives the view in it, so the form's title would start out of sight.
it('starts the form and a newly shown item at the top', async () => {
  const el = await mount({ id: '1' });
  const body = () => q(el, 'hv-bottom-sheet')?.shadowRoot?.querySelector('.body') as HTMLElement;
  body().scrollTop = 120;
  await openEditor(el);
  expect(body().scrollTop).toBe(0);

  body().scrollTop = 120;
  el.item = makeItem({ id: '2' });
  await settle(el);
  expect(body().scrollTop).toBe(0);
});

describe('hv-detail-sheet: area', () => {
  const AREAS = [{ id: 'area-garage', name: 'Garage' }];

  it('names the room on the path crumb', async () => {
    const el = await mount(
      {
        effective_area_id: 'area-garage',
        location_path: { id_path: [], name_path: [], display_path: 'Workbench / Shelf B', sort_key: '' },
      },
      { areas: AREAS },
    );
    const crumb = q(el, '[data-testid="sheet-path"]');
    expect(crumb?.querySelector('.hv-area-chip')?.textContent).toContain('Garage');
    expect(crumb?.textContent).toContain('Workbench › Shelf B');
  });

  it('says only "No location" for an item filed nowhere', async () => {
    // The backend derives the area from the location, so one cannot outlive
    // the other.
    const el = await mount({ location_id: null }, { areas: AREAS });
    const crumb = q(el, '[data-testid="sheet-path"]');
    expect(crumb?.textContent?.trim()).toBe('No location');
    expect(crumb?.querySelector('.hv-area-chip')).toBe(null);
  });

  // A root location named after its area appears once in the crumb; the title keeps both.
  const KITCHEN = [{ id: 'area-kitchen', name: 'Kitchen' }];
  const rooted = (display_path: string) => ({
    id_path: [],
    name_path: [],
    display_path,
    sort_key: '',
  });

  it('drops the area mark when the path already opens with that name', async () => {
    for (const path of ['Kitchen', 'Kitchen / Pantry']) {
      const el = await mount(
        { effective_area_id: 'area-kitchen', location_path: rooted(path) },
        { areas: KITCHEN },
      );
      const crumb = q(el, '[data-testid="sheet-path"]');

      expect(crumb?.querySelector('[data-testid="area-chip"]'), path).toBe(null);
      expect(crumb?.textContent?.replace(/\s+/g, ' ').trim(), path).toBe(path.replace(' / ', ' › '));
      expect(crumb?.getAttribute('title'), path).toBe(`Area: Kitchen · ${path.replace(' / ', ' › ')}`);
      el.remove();
    }
  });

  // A segment deeper down that happens to share the area's name is a different
  // place inside it, so the mark still has something to say.
  it('keeps the mark when the area only reappears further down the path', async () => {
    const el = await mount(
      { effective_area_id: 'area-kitchen', location_path: rooted('Cellar / Kitchen') },
      { areas: KITCHEN },
    );
    const crumb = q(el, '[data-testid="sheet-path"]');
    expect(crumb?.querySelector('.hv-area-chip')?.textContent).toContain('Kitchen');
    expect(crumb?.textContent).toContain('Cellar › Kitchen');
  });
});

describe('hv-detail-sheet: read view', () => {
  it('leads with the name, path and state chips', async () => {
    const el = await mount({
      name: 'Multimeter',
      category: 'Tools',
      tags: ['electric', 'meter'],
      checked_out: true,
      due_date: '2099-07-31',
      location_path: { id_path: [], name_path: [], display_path: 'Garage / Shelf B', sort_key: '' },
    });

    expect(q(el, '[data-testid="sheet-name"]')?.textContent).toContain('Multimeter');
    expect(q(el, '[data-testid="sheet-path"]')?.textContent).toContain('Garage › Shelf B');
    // "Out" read as out of stock — the opposite of what a checked-out item is.
    expect(q(el, '[data-testid="sheet-out"]')?.textContent).toContain('Checked out · due Jul 31');
    expect(q(el, '[data-testid="sheet-category"]')?.textContent).toContain('Tools');
    expect(all(el, '[data-testid="sheet-tag"]').map((t) => t.textContent?.trim())).toEqual([
      '#electric',
      '#meter',
    ]);
  });

  // Tag chips carry a marker so they differ from category chips.
  it('tells a category chip from a tag chip without reading either label', async () => {
    const el = await mount({ category: 'Tools', tags: ['electric'] });
    const category = q(el, '[data-testid="sheet-category"]')!;
    const tag = q(el, '[data-testid="sheet-tag"]')!;

    expect(tag.classList.contains('tag')).toBe(true);
    expect(category.classList.contains('tag')).toBe(false);
    // The mark carries the distinction in greyscale; the hue is the second signal.
    expect(tag.querySelector('.hv-tag-mark')?.textContent).toBe('#');
    expect(category.querySelector('.hv-tag-mark')).toBe(null);
    // Decoration, not part of the value: a reader is told "electric", not "hash electric".
    expect(tag.querySelector('.hv-tag-mark')?.getAttribute('aria-hidden')).toBe('true');
  });

  // The "Checked out" chip takes the same blue, so the two must not collapse
  // into one another in the row they share.
  it('keeps the checked-out chip out of the tag vocabulary', async () => {
    const el = await mount({ checked_out: true, tags: ['electric'] });
    const out = q(el, '[data-testid="sheet-out"]')!;

    expect(out.classList.contains('state')).toBe(true);
    expect(out.classList.contains('tag')).toBe(false);
    expect(out.querySelector('.hv-tag-mark')).toBe(null);
  });

  it('marks an overdue check-out and low stock', async () => {
    const el = await mount({ checked_out: true, due_date: '2020-01-01', quantity: 1, low_stock_threshold: 5 });
    expect(q(el, '[data-testid="sheet-out"]')?.textContent).toContain('Overdue');
    expect(q(el, '[data-testid="sheet-low"]')).toBeTruthy();
  });

  it('makes quantity the primary action', async () => {
    const el = await mount({ quantity: 2, low_stock_threshold: 8 });
    expect(q(el, '[data-testid="sheet-qty"]')?.textContent).toBe('2');
    expect(q(el, '[data-testid="sheet-qty"]')?.classList.contains('low')).toBe(true);
  });

  it('emits quantity changes', async () => {
    const el = await mount({ id: 'item-1', quantity: 5 });
    const seen = captured(el, ['increment', 'decrement']);
    (q(el, '[data-testid="sheet-increment"]') as HTMLButtonElement).click();
    (q(el, '[data-testid="sheet-decrement"]') as HTMLButtonElement).click();
    expect(seen).toEqual(['increment', 'decrement']);
  });

  it('disables the stepper for a checked-out item and at zero', async () => {
    const out = await mount({ checked_out: true, quantity: 3 });
    expect((q(out, '[data-testid="sheet-increment"]') as HTMLButtonElement).disabled).toBe(true);

    const zero = await mount({ quantity: 0 });
    expect((q(zero, '[data-testid="sheet-decrement"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q(zero, '[data-testid="sheet-increment"]') as HTMLButtonElement).disabled).toBe(false);
  });

  // A checked-out item's disabled stepper gets a line explaining why.
  it('says why the stepper is disabled for a checked-out item, and only then', async () => {
    const out = await mount({ checked_out: true, quantity: 3 });
    const hint = q(out, '[data-testid="sheet-qty-hint"]');

    expect(hint?.textContent?.trim()).toBe('Checked out. Check it in to change the quantity.');
    expect(hint?.id).toBeTruthy();
    for (const testid of ['sheet-decrement', 'sheet-increment']) {
      const button = q(out, `[data-testid="${testid}"]`) as HTMLButtonElement;
      expect(button.disabled, testid).toBe(true);
      expect(button.getAttribute('aria-describedby'), testid).toBe(hint?.id);
    }

    const stocked = await mount({ checked_out: false, quantity: 3 });
    expect(q(stocked, '[data-testid="sheet-qty-hint"]')).toBe(null);
    for (const testid of ['sheet-decrement', 'sheet-increment']) {
      expect(q(stocked, `[data-testid="${testid}"]`)?.hasAttribute('aria-describedby'), testid).toBe(false);
    }
  });

  it('drops the stepper note once the item is checked in', async () => {
    const el = await mount({ checked_out: true, quantity: 3 });
    expect(q(el, '[data-testid="sheet-qty-hint"]')).toBeTruthy();

    el.item = makeItem({ checked_out: false, quantity: 3 });
    await settle(el);

    expect(q(el, '[data-testid="sheet-qty-hint"]')).toBe(null);
    expect(q(el, '[data-testid="sheet-increment"]')?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('writes the stepper note in German', async () => {
    setLanguage('de');
    const el = await mount({ checked_out: true, quantity: 3 });

    expect(q(el, '[data-testid="sheet-qty-hint"]')?.textContent?.trim()).toBe(
      'Ausgeliehen. Zum Ändern der Menge erst zurückgeben.',
    );
  });

  it('reads out custom fields as facts, typed', async () => {
    const el = await mount({
      custom_fields: { serial: '44210-887', purchase_price: 189, calibrated: true, checked: '2019-02-01' },
    });
    const facts = Object.fromEntries(
      all(el, '[data-testid="sheet-fact"]').map((f) => [
        f.dataset.key,
        f.textContent?.replace(/\s+/g, ' ').trim(),
      ]),
    );
    expect(facts.serial).toContain('44210-887');
    expect(facts.purchase_price).toContain('189');
    expect(facts.calibrated).toContain('Yes');
    // Dates render through the same formatter as the rest of the card.
    expect(facts.checked).toContain('Feb 1, 2019');
  });

  // The facts list mixes these with "Due" and "Next inspection", where a raw
  // "purchase_price" read as debug output rather than as a fact about the item.
  it('writes a custom field key for reading and keeps the key on the row', async () => {
    const el = await mount({ custom_fields: { purchase_price: 64.57, serial_number: 'SN-363905' } });
    const fact = (key: string) => all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === key);

    expect(fact('purchase_price')?.textContent?.replace(/\s+/g, ' ')).toContain('Purchase price');
    expect(fact('purchase_price')?.textContent).not.toContain('purchase_price');
    expect(fact('serial_number')?.textContent?.replace(/\s+/g, ' ')).toContain('Serial number');

    // The key is the stored identity, so it stays addressable on the row.
    expect(fact('purchase_price')).toBeTruthy();
    expect(fact('serial_number')).toBeTruthy();
  });

  // Display formatting is the read surface's business alone: the editor writes
  // the key back, so a label there would rename the field on save.
  it('leaves the editor showing the key exactly as it is stored', async () => {
    const el = await mount({ custom_fields: { purchase_price: 64.57 } });
    (q(el, '[data-testid="sheet-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const editor = el.shadowRoot?.querySelector('hv-item-editor') as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    await editor.updateComplete;

    const keys = [...(editor.shadowRoot?.querySelectorAll('[data-testid="editor-cf-key"]') ?? [])].map(
      (i) => (i as HTMLInputElement).value,
    );
    expect(keys).toContain('purchase_price');
    expect(keys).not.toContain('Purchase price');
  });

  // Location holds its row when unset; the optional facts are covered by the table further down.
  it('says "No location" rather than hiding an empty location', async () => {
    const el = await mount({});
    const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'location');

    expect(fact?.textContent).toContain('No location');
  });

  it('skips a blank custom field a service stored', async () => {
    const el = await mount({ custom_fields: { serial: '  ', color: 'red' } });
    const keys = all(el, '[data-testid="sheet-fact"]').map((f) => f.dataset.key);

    expect(keys).toContain('color');
    expect(keys).not.toContain('serial');
  });

  // The location fact row shows every segment and the area (the crumb elides).
  it('gives the location a fact row, in full and with its area', async () => {
    const el = await mount(
      {
        effective_area_id: 'area-garage',
        location_path: {
          id_path: [],
          name_path: [],
          display_path: 'Workshop / Parts Cabinet / Drawer A',
          sort_key: '',
        },
      },
      { areas: [{ id: 'area-garage', name: 'Garage' }] },
    );
    const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'location');
    const value = fact?.querySelector('[data-testid="sheet-location"]');

    expect(value?.textContent?.replace(/\s+/g, ' ')).toContain('Workshop › Parts Cabinet › Drawer A');
    expect(value?.querySelectorAll('.hv-path-seg')).toHaveLength(3);
    expect(componentCss('hv-detail-sheet')).toMatch(
      /\.fact\.location \.value, \.fact\.location \.hv-chip-line-text \{[^}]*flex-wrap: wrap/,
    );
    expect(value?.querySelector('[data-testid="area-chip"]')?.textContent).toContain('Garage');
  });

  // One home for the number: a fact row, not a caption on the readout.
  it('reads the low-stock threshold as a fact, not as a caption under the readout', async () => {
    const el = await mount({ quantity: 2, low_stock_threshold: 8 });
    const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'threshold');

    expect(fact?.textContent?.replace(/\s+/g, ' ')).toContain('Low-stock at');
    expect(q(el, '[data-testid="sheet-threshold"]')?.textContent?.trim()).toBe('8');
    expect(q(el, '.hero [data-testid="sheet-threshold"]')).toBe(null);
  });

  // Location leads because it is the fact the crumb truncates, and the id
  // trails because it is the one row that is not about the item itself.
  it('lists every fact in one order, location first and the id last', async () => {
    const el = await mount({
      checked_out: true,
      due_date: '2099-07-31',
      inspection_date: '2099-03-04',
      reminder_date: '2099-08-31',
      low_stock_threshold: 2,
      custom_fields: { serial: '44210-887' },
    });
    expect(all(el, '[data-testid="sheet-fact"]').map((f) => f.dataset.key)).toEqual([
      'location',
      'due',
      'inspection',
      'reminder',
      'threshold',
      'serial',
      'updated',
      'id',
    ]);
  });

  // An optional fact is listed only while the item uses it: rows of "Not set"
  // on every item bury the facts that carry information.
  it.each([
    ['due', { checked_out: true, due_date: '2099-07-31' }, { checked_out: false, due_date: null }],
    ['inspection', { inspection_date: '2099-03-04' }, { inspection_date: null }],
    ['reminder', { reminder_date: '2099-08-31' }, { reminder_date: null }],
    ['threshold', { low_stock_threshold: 0 }, { low_stock_threshold: null }],
  ])('lists the %s fact only while the item uses it', async (key, used, unused) => {
    const keys = async (patch: Partial<Item>) => {
      const el = await mount(patch);
      const found = all(el, '[data-testid="sheet-fact"]').map((f) => f.dataset.key);
      el.remove();
      return found;
    };
    expect(await keys(used)).toContain(key);
    expect(await keys(unused)).not.toContain(key);
  });

  // One line under the fact it belongs to, cut off by CSS and read whole from the tooltip.
  it('shows each note under its own fact, and the check-out note on the chip', async () => {
    const el = await mount({
      checked_out: true,
      due_date: '2099-07-31',
      checkout_note: 'lent to Tom',
      inspection_date: '2099-03-04',
      inspection_note: 'DGUV V3',
      reminder_date: '2099-09-01',
      reminder_note: 'yearly maintenance',
    });
    const noteOf = (key: string) =>
      all(el, '[data-testid="sheet-fact"]')
        .find((f) => f.dataset.key === key)
        ?.querySelector('[data-testid="sheet-note"]');
    expect(noteOf('due')?.textContent).toBe('lent to Tom');
    expect(noteOf('inspection')?.textContent).toBe('DGUV V3');
    expect(noteOf('reminder')?.textContent).toBe('yearly maintenance');
    expect(noteOf('reminder')?.getAttribute('title')).toBe('yearly maintenance');
    expect(q(el, '[data-testid="sheet-out"]')?.textContent?.trim()).toBe(
      'Checked out · lent to Tom · due Jul 31, 2099',
    );

    const bare = await mount({ checked_out: true, inspection_date: '2099-03-04', reminder_date: '2099-09-01' });
    expect(q(bare, '[data-testid="sheet-note"]')).toBe(null);
  });

  // jsdom lays nothing out: a note too long for the sheet has to be cut off by
  // the column, not widen it, and the chip row has to wrap before it elides.
  it('keeps the values and the chip readable beside a long note', () => {
    const css = componentCss('hv-detail-sheet');
    expect(css).toMatch(/\.facts \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.chips \.hv-chip\.elide \{ flex: 0 1 auto; max-width: 100%; \}/);
  });

  it('gives a check-out without a due date a fact that says so', async () => {
    const el = await mount({ checked_out: true, due_date: null });
    const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'due');
    expect(fact?.textContent).toContain('No due date');
  });

  // The stored date is the next inspection due, and the row names it the way
  // the editor's field does — one value, one reading.
  it('names the inspection fact for the date it holds', async () => {
    const el = await mount({ inspection_date: '2099-03-04' });
    const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'inspection');
    expect(fact?.textContent).toContain('Next inspection');
    expect(fact?.textContent).not.toContain('Last inspected');
    expect(q(el, '[data-testid="sheet-inspection-due"]')).toBe(null);
  });

  it('chips an inspection that has come due, and marks the fact', async () => {
    // Today as well as behind us: the day the date names is the day it asks.
    for (const date of ['2020-05-06', toIsoDate()]) {
      const el = await mount({ inspection_date: date });
      expect(q(el, '[data-testid="sheet-inspection-due"]')?.textContent, date).toContain('Inspection due');
      const fact = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'inspection');
      expect(fact?.querySelector('.value')?.classList.contains('late'), date).toBe(true);
      el.remove();
    }
  });

  // When both dates are overdue, both facts are marked.
  it('marks a Due date that has passed, the way the inspection fact beneath it is marked', async () => {
    const el = await mount({ checked_out: true, due_date: '2020-01-01' });
    const due = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'due');
    expect(due?.querySelector('.value')?.classList.contains('late')).toBe(true);
  });

  it('leaves a Due date still ahead of today, and an unset one, unmarked', async () => {
    for (const due_date of ['2099-01-01', null]) {
      const el = await mount({ checked_out: true, due_date });
      const due = all(el, '[data-testid="sheet-fact"]').find((f) => f.dataset.key === 'due');
      expect(due?.querySelector('.value')?.classList.contains('late'), String(due_date)).toBe(false);
      el.remove();
    }
  });

  it('shows the version alongside when it was updated', async () => {
    const el = await mount({ version: 14 });
    expect(q(el, '[data-testid="sheet-updated"]')?.textContent).toContain('v14');
  });

  it('chips a flagged status and stays quiet for ok', async () => {
    const flagged = await mount({ status: 'missing' });
    expect(q(flagged, '[data-testid="sheet-status"]')?.textContent?.trim()).toBe('Missing');

    // ok explicitly, and absent (an older backend's payload) — quiet both ways.
    const ok = await mount({ status: 'ok' });
    expect(q(ok, '[data-testid="sheet-status"]')).toBe(null);
    const absent = await mount({});
    expect(q(absent, '[data-testid="sheet-status"]')).toBe(null);
  });

  it('offers check out or check in depending on the state', async () => {
    const inStock = await mount({ checked_out: false });
    expect(q(inStock, '[data-testid="sheet-check-out"]')).toBeTruthy();
    expect(q(inStock, '[data-testid="sheet-check-in"]')).toBe(null);

    const out = await mount({ checked_out: true });
    expect(q(out, '[data-testid="sheet-check-in"]')).toBeTruthy();
    expect(q(out, '[data-testid="sheet-check-out"]')).toBe(null);
  });

  it('emits delete straight away, but routes check-out through the date step', async () => {
    const el = await mount({ id: 'item-1', quantity: 1 });
    const seen = captured(el, ['check-out-confirmed', 'request-delete']);

    (q(el, '[data-testid="sheet-delete"]') as HTMLButtonElement).click();
    expect(seen).toEqual(['request-delete']);

    (q(el, '[data-testid="sheet-check-out"]') as HTMLButtonElement).click();
    await settle(el);
    // Nothing is checked out until the date step is answered.
    expect(seen).toEqual(['request-delete']);
    expect(q(el, '[data-testid="sheet-checkout"]')).toBeTruthy();

    const step = q(el, '[data-testid="sheet-checkout"]') as HTMLElement;
    const details: unknown[] = [];
    el.addEventListener('check-out-confirmed', (e) => details.push((e as CustomEvent).detail));
    const note = step.shadowRoot?.querySelector('[data-testid="checkout-note"]') as HTMLInputElement;
    note.value = 'lent to Tom';
    note.dispatchEvent(new Event('input'));
    await settle(el);
    (step.shadowRoot?.querySelector('[data-testid="checkout-no-date"]') as HTMLButtonElement).click();
    await settle(el);
    expect(seen).toEqual(['request-delete', 'check-out-confirmed']);
    expect(details).toEqual([{ itemId: 'item-1', dueDate: null, note: 'lent to Tom' }]);
    expect(q(el, '[data-testid="sheet-checkout"]')).toBe(null);
  });

  it('closes from the ✕', async () => {
    const el = await mount({ id: '1' });
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });
    (q(el, '[data-testid="sheet-close"]') as HTMLButtonElement).click();
    expect(cancels).toBe(1);
    expect(el.open).toBe(false);
  });
});

describe('hv-detail-sheet: edit view', () => {
  it.each([
    ['swaps to the form in the same sheet, never a second dialog', 'sheet-edit'],
    ['reaches the form from "Edit details" too', 'sheet-edit-details'],
  ])('%s', async (_title, button) => {
    const el = await mount({ id: '1', name: 'Multimeter' });
    expect(q(el, '[data-testid="sheet-editor"]')).toBe(null);

    (q(el, `[data-testid="${button}"]`) as HTMLButtonElement).click();
    await settle(el);

    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();
    // Still one sheet.
    expect(all(el, 'hv-bottom-sheet')).toHaveLength(1);
    // The read view is gone, not stacked underneath.
    expect(q(el, '[data-testid="sheet-qty"]')).toBe(null);
  });

  it('goes back to the read view', async () => {
    const el = await mount({ id: '1' });
    await openEditor(el);

    (q(el, '[data-testid="sheet-back"]') as HTMLButtonElement).click();
    await settle(el);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });

  // The form's cancel returns to the read view, from the footer button and Escape alike.
  it.each([
    [
      'lands the form’s own Cancel on the read view',
      (editor: HTMLElement) => inEditor<HTMLButtonElement>(editor, 'editor-cancel').click(),
    ],
    [
      'lands Escape inside the form on the read view',
      (editor: HTMLElement) =>
        inEditor(editor, 'editor-name').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }),
        ),
    ],
  ])('%s', async (_title, leave) => {
    const el = await mount({ id: '1', name: 'Multimeter' });
    const seen = captured(el, ['cancel']);

    const editor = await openEditor(el);
    leave(editor);
    await settle(el);

    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
    expect(q(el, '[data-testid="sheet-editor"]')).toBe(null);
    expect(el.open).toBe(true);
    // The host hears nothing: it would close the sheet on a cancel.
    expect(seen).toEqual([]);
  });

  // The form raises the discard question itself, so the sheet has none of its
  // own to add on top of it.
  it('asks once before the form’s own Cancel throws typing away', async () => {
    const host = discardAsker();
    const el = await mount({ id: '1', name: 'A' }, { confirmDiscard: host.ask });
    const seen = captured(el, ['cancel']);

    const editor = await openEditor(el);
    const name = await typeName(el, editor, 'A longer name');

    const cancel = inEditor<HTMLButtonElement>(editor, 'editor-cancel');
    cancel.click();
    await settle(el);
    expect(host.asked).toBe(1);

    // Declining leaves the form exactly where the question found it.
    host.answer('keep');
    await settle(el);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();
    expect(name.value).toBe('A longer name');

    cancel.click();
    await settle(el);
    host.answer('discard');
    await settle(el);

    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
    expect(el.open).toBe(true);
    expect(seen).toEqual([]);
  });

  it("saves from the editor's footer Save", async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    const saves: unknown[] = [];
    el.addEventListener('save', (e) => saves.push((e as CustomEvent).detail));

    const editor = await openEditor(el);
    await typeName(el, editor, 'New');

    inEditor<HTMLButtonElement>(editor, 'editor-save').click();
    expect(saves).toHaveLength(1);
    expect((saves[0] as { changes: { name: string } }).changes.name).toBe('New');
  });

  // The editor's sticky footer is the one Save, as on the add sheet: a second
  // one in the bar showed beside it on a phone.
  it('shows one Save in edit mode, in the editor footer and not in the bar', async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    const editor = await openEditor(el);
    const bar = q(el, '.bar.edit')!;

    // The bar holds the back arrow and the heading, and no other button.
    expect(Array.from(bar.querySelectorAll('button')).map((b) => b.getAttribute('data-testid'))).toEqual([
      'sheet-back',
    ]);
    expect(bar.querySelector('.heading')?.textContent).toContain('Edit item');
    expect(editor.shadowRoot?.querySelectorAll('[data-testid="editor-save"]')).toHaveLength(1);
  });

  it('shows the save in flight on the footer Save', async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    const editor = await openEditor(el);
    const footerSave = () => inEditor<HTMLButtonElement>(editor, 'editor-save');
    expect(footerSave().disabled).toBe(false);
    expect(footerSave().textContent).toContain('Save');

    el.busy = true;
    await settle(el);
    await editor.updateComplete;

    expect(footerSave().disabled).toBe(true);
    expect(footerSave().textContent).toContain('Saving');
  });

  /** Rename in the form, press Save, and take the save as a host does (`busy` rises at once). */
  async function saveFromSheet(el: HVDetailSheet, name = 'New') {
    const editor = await openEditor(el);
    await typeName(el, editor, name);

    inEditor<HTMLButtonElement>(editor, 'editor-save').click();
    el.busy = true;
    await settle(el);
    return editor;
  }

  // The sheet reads no store: `busy` and `errorMessage` are the host's whole
  // account of the save, and a phone has no second surface to say it landed on.
  it('returns to the read view once the host reports the save over', async () => {
    const el = await mount({ id: 'item-1', name: 'Old', quantity: 2, version: 3 });
    await saveFromSheet(el);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();

    // What a host does with a save that landed: busy falls with no message, and
    // the item comes back as the store now holds it.
    el.busy = false;
    el.errorMessage = null;
    el.item = makeItem({ id: 'item-1', name: 'New', quantity: 2, version: 4 });
    await settle(el);

    expect(q(el, '[data-testid="sheet-editor"]')).toBe(null);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
    expect(q(el, '[data-testid="sheet-name"]')?.textContent).toContain('New');
  });

  it('leaves the form up, typing and all, when the save is refused', async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    const editor = await saveFromSheet(el);

    el.busy = false;
    el.errorMessage = 'the store is read-only';
    await settle(el);
    await editor.updateComplete;

    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();
    expect(inEditor<HTMLInputElement>(editor, 'editor-name').value).toBe('New');
    expect(inEditor(editor, 'editor-error')?.textContent).toContain('the store is read-only');
  });

  it('returns to the read view when a retry lands after a refusal', async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    await saveFromSheet(el);
    el.busy = false;
    el.errorMessage = 'the store is read-only';
    await settle(el);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();

    // A retry opens with the message dropped and busy back up — a rise, not the
    // fall a save that landed ends on.
    el.busy = true;
    el.errorMessage = null;
    await settle(el);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();

    el.busy = false;
    await settle(el);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });

  it('reads the account of a save only while the form is up', async () => {
    const el = await mount({ id: 'item-1', name: 'Old' });
    el.busy = true;
    await settle(el);
    el.busy = false;
    await settle(el);

    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
    expect(q(el, '[data-testid="sheet-editor"]')).toBe(null);
  });

  // The form carries a Delete of its own. Every other host of the editor
  // forwarded it; this sheet did not, so the button was inert.
  it('forwards the form’s own Delete as one request-delete', async () => {
    const el = await mount({ id: 'item-1', name: 'Multimeter' });
    const seen = captured(el, ['request-delete', 'delete-item']);

    const editor = await openEditor(el);
    inEditor<HTMLButtonElement>(editor, 'editor-delete').click();

    // One event, and the same one the read view's Delete sends — the host has a
    // single confirmation path to hang off.
    expect(seen).toEqual(['request-delete']);
  });

  it('reports whether the form has unsaved changes', async () => {
    const el = await mount({ id: '1', name: 'A' });
    expect(el.dirty).toBe(false);

    const editor = await openEditor(el);
    expect(el.dirty).toBe(false);

    await typeName(el, editor, 'B');
    expect(el.dirty).toBe(true);
  });

  it('returns to the read view when a different item is loaded', async () => {
    const el = await mount({ id: '1', name: 'A' });
    await openEditor(el);

    el.item = makeItem({ id: '2', name: 'B' });
    await settle(el);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });

  // On a phone every attachment mutation broadcasts, and the host re-binds
  // `.item` from the fresh copy — closing the form the user is standing in.
  it('stays in the edit form when the same item comes back with a new version', async () => {
    const el = await mount({ id: '1', name: 'A', version: 3 });
    await openEditor(el);

    el.item = makeItem({ id: '1', name: 'A', version: 4 });
    await settle(el);

    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();
    expect(q(el, '[data-testid="sheet-qty"]')).toBeNull();
  });

  it('returns to the read view when the sheet is re-opened on the same item', async () => {
    const el = await mount({ id: '1', name: 'A' });
    await openEditor(el);

    el.open = false;
    await settle(el);
    el.open = true;
    await settle(el);

    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });
});

// The sheet guards dismissals (scrim, swipe, Back) when the form holds typing.
describe('hv-detail-sheet: a dirty form is asked about before it goes', () => {
  let host = discardAsker();
  beforeEach(() => {
    host = discardAsker();
  });

  /** Open the edit form and type into it. */
  async function dirtySheet() {
    const el = await mount({ id: '1', name: 'A' }, { confirmDiscard: host.ask });
    const editor = await openEditor(el);
    await typeName(el, editor, 'A longer name');
    expect(el.dirty).toBe(true);
    return el;
  }

  /** The three ways out, each landing on the sheet's own cancel path. */
  const dismissals = {
    scrim: (el: HVDetailSheet) =>
      ((q(el, 'hv-bottom-sheet') as HVBottomSheet).shadowRoot?.querySelector('.scrim') as HTMLElement).click(),
    escape: (el: HVDetailSheet) =>
      (
        (q(el, 'hv-bottom-sheet') as HVBottomSheet).shadowRoot?.querySelector(
          '[data-testid="bottom-sheet"]',
        ) as HTMLElement
      ).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    swipe: (el: HVDetailSheet) => {
      const sheet = q(el, 'hv-bottom-sheet') as HVBottomSheet;
      const node = sheet.shadowRoot?.querySelector('[data-testid="sheet-grip"]') as HTMLElement | null;
      // Edit mode hides the grip, so the swipe is raised on the panel the
      // gesture handlers would have received it through.
      if (!node) return;
      node.setPointerCapture = () => {};
      for (const [type, clientY] of [
        ['pointerdown', 100],
        ['pointermove', 480],
        ['pointerup', 480],
      ] as const) {
        node.dispatchEvent(new MouseEvent(type, { clientY, bubbles: true }));
      }
    },
  } as const;

  it.each(['scrim', 'escape'] as const)('%s asks, and the sheet stays up until it is answered', async (how) => {
    const el = await dirtySheet();
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    dismissals[how](el);
    await settle(el);

    expect(host.asked).toBe(1);
    expect(cancels).toBe(0);
    expect(el.open).toBe(true);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();

    host.answer('discard');
    await settle(el);
    expect(cancels).toBe(1);
    expect(el.open).toBe(false);
  });

  // The grip is hidden in edit mode, so the drag is exercised on the read view:
  // clean there, and it must not start asking about nothing.
  it('dismisses a clean read view on a swipe without a question', async () => {
    const el = await mount({ id: '1', name: 'A' }, { confirmDiscard: host.ask });
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    dismissals.swipe(el);
    await settle(el);

    expect(host.asked).toBe(0);
    expect(cancels).toBe(1);
    expect(el.open).toBe(false);
  });

  it('asks before the Back arrow drops the form for the read view', async () => {
    const el = await dirtySheet();

    (q(el, '[data-testid="sheet-back"]') as HTMLButtonElement).click();
    await settle(el);
    expect(host.asked).toBe(1);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();

    host.answer('discard');
    await settle(el);
    // Back lands on the read view; the sheet itself stays up.
    expect(el.open).toBe(true);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });

  // Declining leaves the sheet exactly where the question found it.
  it('keeps the form when the question is declined', async () => {
    const el = await dirtySheet();
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    dismissals.scrim(el);
    await settle(el);
    host.answer('keep');
    await settle(el);

    expect(cancels).toBe(0);
    expect(el.open).toBe(true);
    expect(q(el, '[data-testid="sheet-editor"]')).toBeTruthy();
  });

  // Every cancel in the card is composed, so backing out of the date step must
  // not reach the host as "the sheet closed" and take the item down with it.
  it('keeps the sheet up when the check-out date step is backed out of', async () => {
    const el = await mount({ id: '1', name: 'A', quantity: 1 });
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    (q(el, '[data-testid="sheet-check-out"]') as HTMLButtonElement).click();
    await settle(el);
    const step = q(el, '[data-testid="sheet-checkout"]') as HTMLElement;
    (step.shadowRoot?.querySelector('[data-testid="checkout-cancel"]') as HTMLButtonElement).click();
    await settle(el);

    expect(cancels).toBe(0);
    expect(el.open).toBe(true);
    expect(q(el, '[data-testid="sheet-checkout"]')).toBe(null);
    expect(q(el, '[data-testid="sheet-qty"]')).toBeTruthy();
  });

  it('closes a clean form on the scrim without asking', async () => {
    const el = await mount({ id: '1', name: 'A' }, { confirmDiscard: host.ask });
    await openEditor(el);
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    dismissals.scrim(el);
    await settle(el);

    expect(host.asked).toBe(0);
    expect(cancels).toBe(1);
    expect(el.open).toBe(false);
  });
});

describe('hv-detail-sheet: pictures', () => {
  const shots = () => [makeAttachment({ id: 'att-1' }), makeAttachment({ id: 'att-2' })];

  it('renders one figure per picture', async () => {
    const el = await mount({ id: 'i-1', name: 'Drill', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);

    const figures = all(el, '[data-testid="sheet-photo"]');
    expect(figures).toHaveLength(2);
    const images = all<HTMLImageElement>(el, '[data-testid="sheet-gallery"] img');
    expect(images.map((i) => i.getAttribute('alt'))).toEqual(['Drill — photo 1 of 2', 'Drill — photo 2 of 2']);
  });

  it('renders no gallery at all for an item with no pictures', async () => {
    const el = await mount({ name: 'Screws' }, { media: makeMediaBindings() });

    expect(q(el, '[data-testid="sheet-gallery"]')).toBeNull();
  });

  it('leaves a manual out of the picture strip', async () => {
    const el = await mount(
      { attachments: [makeAttachment({ kind: 'manual', mime: 'application/pdf' })] },
      { media: makeMediaBindings() },
    );
    await settle(el);

    expect(q(el, '[data-testid="sheet-gallery"]')).toBeNull();
  });

  it('opens the lightbox on the picture that was tapped', async () => {
    const el = await mount({ id: 'i-1', name: 'Drill', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);

    defined(all(el, '[data-testid="sheet-photo-open"]')[1], 'photo opener 1').click();
    await settle(el);

    const panel = lightbox(el);
    expect(panel).toBeTruthy();
    expect(panel?.getAttribute('aria-label')).toBe('Drill — photo 2 of 2');
  });

  it('closes the lightbox on Escape and returns focus to the opener', async () => {
    const el = await mount({ id: 'i-1', name: 'Drill', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);

    const opener = defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0');
    opener.focus();
    opener.click();
    await settle(el);
    expect(lightbox(el)).toBeTruthy();

    lightbox(el)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(el);

    expect(lightbox(el)).toBeNull();
    expect(el.shadowRoot?.activeElement).toBe(opener);
  });

  // The bottom sheet under it closes on Escape too; without stopping the event
  // the photo and the whole item would go at once.
  it('does not let the sheet close on the Escape that closes the lightbox', async () => {
    const el = await mount({ id: 'i-1', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);
    const seen = captured(el, ['cancel']);

    defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0').click();
    await settle(el);
    lightbox(el)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(el);

    expect(seen).toEqual([]);
  });

  it('closes the lightbox from its own close button', async () => {
    const el = await mount({ id: 'i-1', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);

    defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0').click();
    await settle(el);
    lightbox(el, '[data-testid="lightbox-close"]')?.click();
    await settle(el);

    expect(lightbox(el)).toBeNull();
  });

  it('drops the lightbox when the sheet moves to another item', async () => {
    const el = await mount({ id: 'i-1', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);
    defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0').click();
    await settle(el);

    el.item = makeItem({ id: 'i-2' });
    await settle(el);

    expect(lightbox(el)).toBeNull();
  });

  // Setting a cover or removing another photo re-broadcasts the same item; the
  // photo on screen has no reason to go with it.
  it('keeps the lightbox open when the same item comes back with a new version', async () => {
    const el = await mount(
      { id: 'i-1', name: 'Drill', version: 3, attachments: shots() },
      { media: makeMediaBindings() },
    );
    await settle(el);
    defined(all(el, '[data-testid="sheet-photo-open"]')[1], 'photo opener 1').click();
    await settle(el);

    el.item = makeItem({ id: 'i-1', name: 'Drill', version: 4, attachments: shots() });
    await settle(el);
    await settle(el);

    const panel = lightbox(el);
    expect(panel).toBeTruthy();
    expect(panel?.getAttribute('aria-label')).toBe('Drill — photo 2 of 2');
  });

  // The lightbox outlives a same-item refresh, and one of those refreshes is
  // the photo it is showing being deleted from another surface.
  it('falls back to the last photo when the strip shrinks under an open lightbox', async () => {
    const el = await mount(
      { id: 'i-1', name: 'Drill', version: 3, attachments: shots() },
      { media: makeMediaBindings() },
    );
    await settle(el);
    defined(all(el, '[data-testid="sheet-photo-open"]')[1], 'photo opener 1').click();
    await settle(el);

    el.item = makeItem({
      id: 'i-1',
      name: 'Drill',
      version: 4,
      attachments: [makeAttachment({ id: 'att-1' })],
    });
    await settle(el);
    await settle(el);

    const panel = lightbox(el);
    expect(panel).toBeTruthy();
    expect(panel?.getAttribute('aria-label')).toBe('Photo of Drill');
  });

  it('closes the lightbox when the last photo is removed under it', async () => {
    const el = await mount(
      { id: 'i-1', name: 'Drill', version: 3, attachments: shots() },
      { media: makeMediaBindings() },
    );
    await settle(el);
    defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0').click();
    await settle(el);

    el.item = makeItem({ id: 'i-1', name: 'Drill', version: 4, attachments: [] });
    await settle(el);
    await settle(el);

    expect(lightbox(el)).toBeNull();
  });

  // Closing removes the thumbnail focus would return to, so focus falls to <body>.
  it('keeps focus in the sheet when the photo it would return to is gone', async () => {
    const el = await mount(
      { id: 'i-1', name: 'Drill', version: 3, attachments: shots() },
      { media: makeMediaBindings() },
    );
    await settle(el);
    const opener = defined(all(el, '[data-testid="sheet-photo-open"]')[0], 'photo opener 0');
    opener.focus();
    opener.click();
    await settle(el);

    el.item = makeItem({ id: 'i-1', name: 'Drill', version: 4, attachments: [] });
    await settle(el);
    await settle(el);

    expect(opener.isConnected).toBe(false);
    const sheet = q(el, 'hv-bottom-sheet') as HVBottomSheet;
    const panel = sheet.shadowRoot?.querySelector('[data-testid="bottom-sheet"]');
    expect(document.activeElement).not.toBe(document.body);
    expect(sheet.shadowRoot?.activeElement).toBe(panel);
  });
});

// Lightbox behaviour is pinned in hv-lightbox.test.ts; this covers the boundary.
describe('hv-detail-sheet: lightbox navigation', () => {
  const shots = () => [
    makeAttachment({ id: 'att-1' }),
    makeAttachment({ id: 'att-2' }),
    makeAttachment({ id: 'att-3' }),
  ];

  async function opened(index: number, attachments = shots()) {
    const el = await mount({ id: 'i-1', name: 'Drill', attachments }, { media: makeMediaBindings() });
    await settle(el);
    defined(all(el, '[data-testid="sheet-photo-open"]')[index], 'photo opener index').click();
    await settle(el);
    return el;
  }

  const press = async (el: HVDetailSheet, key: string) => {
    lightbox(el)?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await settle(el);
  };

  it('leaves the sheet under it alone on an arrow key', async () => {
    const el = await opened(0);
    const seen = captured(el, ['cancel']);
    await press(el, 'ArrowRight');
    expect(seen).toEqual([]);
    expect(el.open).toBe(true);
  });

  it('still closes on Escape with the navigation on screen', async () => {
    const el = await mount({ id: 'i-1', name: 'Drill', attachments: shots() }, { media: makeMediaBindings() });
    await settle(el);
    const opener = defined(all(el, '[data-testid="sheet-photo-open"]')[1], 'photo opener 1');
    opener.focus();
    opener.click();
    await settle(el);
    const seen = captured(el, ['cancel']);

    await press(el, 'Escape');

    expect(lightbox(el)).toBeNull();
    expect(seen).toEqual([]);
    expect(el.shadowRoot?.activeElement).toBe(opener);
  });
});

/** A restore without the media tree leaves every picture missing. */
describe('hv-detail-sheet: a picture whose file is gone', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function serve(status: number) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status })),
    );
  }

  it('draws the strip’s tile as missing instead of a broken image', async () => {
    serve(404);
    const el = await mount(
      { id: 'i-1', name: 'Coffee maker', attachments: [makeAttachment({ id: 'att-1' })] },
      { media: makeMediaBindings() },
    );
    for (let i = 0; i < 4; i += 1) await settle(el);

    const tile = q(el, '[data-testid="sheet-photo-missing"]');
    expect(tile).toBeTruthy();
    expect(tile?.textContent).toContain('File missing');
    expect(tile?.querySelector('.hv-chip.warning')).toBeTruthy();
    // Nothing to open and nothing to draw a broken glyph with.
    expect(q(el, '[data-testid="sheet-photo-open"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('img')).toBeNull();
    // The strip stays, so the item still says it has a photo on record.
    expect(q(el, '[data-testid="sheet-gallery"]')).toBeTruthy();
  });

  it('keeps a picture the probe could not rule out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    const el = await mount(
      { id: 'i-1', attachments: [makeAttachment({ id: 'att-1' })] },
      { media: makeMediaBindings() },
    );
    for (let i = 0; i < 4; i += 1) await settle(el);

    expect(q(el, '[data-testid="sheet-photo-missing"]')).toBeNull();
    expect(q(el, '[data-testid="sheet-photo-open"]')).toBeTruthy();
  });
});

describe('hv-detail-sheet: documents', () => {
  /** Answers every liveness probe the section makes; 206 is a live file. */
  function serve(status: number) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status })),
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const docs = () => [
    makeManual({ id: 'm-1', title: 'Dishwasher manual (EN)', filename: 'bosch.pdf', size: 2516582 }),
    makeManual({ id: 'm-2', filename: 'warranty.pdf', size: 184320 }),
  ];

  it('lists each manual with its title, falling back to the filename', async () => {
    serve(206);
    const el = await mount({ id: 'i-1', attachments: docs() }, { media: makeMediaBindings() });
    await settle(el);

    const titles = all(el, '[data-testid="sheet-document-title"]').map((n) => n.textContent?.trim());
    expect(titles).toEqual(['Dishwasher manual (EN)', 'warranty.pdf']);
    expect(all(el, '[data-testid="sheet-document"]')[0]?.textContent).toContain('2.4 MB');
  });

  // The title falls back to the filename, so an untitled document printed the
  // same string as its own subtitle — the state every upload starts in.
  it('names the file under a title only when the two differ', async () => {
    serve(206);
    const el = await mount({ id: 'i-1', attachments: docs() }, { media: makeMediaBindings() });
    await settle(el);

    const [titled, untitled] = all(el, '[data-testid="sheet-document-meta"]').map((n) => n.textContent?.trim());
    expect(titled).toContain('bosch.pdf');
    expect(untitled).not.toContain('warranty.pdf');
    // What the filename was standing beside is still there.
    expect(untitled).toContain('180 KB');
    expect(untitled).toContain('added');
  });

  it('renders no section at all for an item with no documents', async () => {
    serve(206);
    const el = await mount({ attachments: [makeAttachment({ id: 'att-1' })] }, { media: makeMediaBindings() });
    await settle(el);

    expect(q(el, '[data-testid="sheet-documents"]')).toBeNull();
  });

  // An anchor rather than a click handler: the URL must be on the element
  // before the tap, or the new tab is blocked as an unrequested popup.
  it('opens a document in a new tab through the signed URL', async () => {
    serve(206);
    const el = await mount({ id: 'i-1', attachments: docs() }, { media: makeMediaBindings() });
    await settle(el);

    const open = all(el, '[data-testid="sheet-document-open"]')[0] as HTMLAnchorElement;
    // Versioned by the served name, so a retitle cannot be answered from the
    // browser's cache with the filename the document carried before it.
    expect(open.getAttribute('href')).toBe(
      `/api/haventory/media/i-1/m-1?${MEDIA_NAME_TOKEN_PARAM}=${attachmentNameToken(defined(docs()[0], 'first document'))}&authSig=test`,
    );
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toContain('noopener');
  });

  it('marks a reference whose file is gone instead of offering a dead link', async () => {
    serve(404);
    const el = await mount({ id: 'i-1', attachments: docs() }, { media: makeMediaBindings() });
    for (let i = 0; i < 4; i += 1) await settle(el);

    expect(all(el, '[data-testid="sheet-document-missing"]')).toHaveLength(2);
    expect(q(el, '[data-testid="sheet-document-open"]')).toBeNull();
    // The row still names the document: it is a record of what was attached.
    expect(all(el, '[data-testid="sheet-document-title"]')[0]?.textContent).toContain('Dishwasher manual (EN)');
  });

  it('keeps the link when the probe cannot reach the backend at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    const el = await mount({ id: 'i-1', attachments: docs() }, { media: makeMediaBindings() });
    for (let i = 0; i < 4; i += 1) await settle(el);

    expect(q(el, '[data-testid="sheet-document-missing"]')).toBeNull();
    expect(all(el, '[data-testid="sheet-document-open"]')).toHaveLength(2);
  });

  it('shows the documents in stored order, not the order they were uploaded', async () => {
    serve(206);
    const el = await mount(
      {
        id: 'i-1',
        attachments: [
          makeManual({ id: 'm-late', title: 'Second', order: 1 }),
          makeManual({ id: 'm-first', title: 'First', order: 0 }),
        ],
      },
      { media: makeMediaBindings() },
    );
    await settle(el);

    expect(all(el, '[data-testid="sheet-document-title"]').map((n) => n.textContent?.trim())).toEqual([
      'First',
      'Second',
    ]);
  });
  // A reminder was set-only before: the editor could write one and no surface
  // read it back, so a household could not see which of its things had one.
  describe('the reminder row', () => {
    const MONTHLY = { unit: 'months' as const, count: 3 };

    // The date alone cannot tell a series from a one-off, and the difference is
    // what Mark done means.
    it('reads the date and the repeat together for a series', async () => {
      const el = await mount({ reminder_date: '2026-08-31', reminder_interval: MONTHLY });
      expect(q(el, '[data-testid="sheet-reminder"]')?.textContent).toContain('every 3 months');
      expect(q(el, '[data-testid="sheet-reminder"]')?.textContent).toContain('Aug 31');
    });

    it('reads a one-off as its date alone', async () => {
      const el = await mount({ reminder_date: '2026-08-31', reminder_interval: null });
      expect(q(el, '[data-testid="sheet-reminder"]')?.textContent?.trim()).toBe('Aug 31');
    });

    // A series moves on, a one-off goes for good, so the button says which it is.
    it('offers Mark done for a series and for a one-off, and says what each does', async () => {
      const title = (el: HVDetailSheet) => q(el, '[data-testid="sheet-mark-done"]')?.title;

      expect(title(await mount({ reminder_date: '2026-08-31', reminder_interval: MONTHLY }))).toContain(
        'next occurrence',
      );
      expect(title(await mount({ reminder_date: '2026-08-31', reminder_interval: null }))).toContain(
        'remove its date',
      );
    });

    // Same amber the Inspection row uses, and on the inclusive rule: a reminder
    // names the day it is asking about, so today already counts.
    it('marks a reminder that has come round, today included', async () => {
      const today = new Date();
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
        today.getDate(),
      ).padStart(2, '0')}`;
      const due = await mount({ reminder_date: iso, reminder_interval: MONTHLY });
      expect(q(due, '[data-testid="sheet-reminder"]')?.classList.contains('late')).toBe(true);

      const later = await mount({ reminder_date: '2099-01-01', reminder_interval: MONTHLY });
      expect(q(later, '[data-testid="sheet-reminder"]')?.classList.contains('late')).toBe(false);
    });
  });
});

describe('hv-detail-sheet: the id an automation names', () => {
  const UUID = '0f2c4a11-6b3d-4a5e-9c8f-2d1e0b7a4c63';
  const button = (el: HVDetailSheet) => q<HTMLButtonElement>(el, '[data-testid="sheet-copy-id"]')!;
  let clipboard: ClipboardStub;

  beforeEach(() => {
    clipboard = stubClipboard();
  });

  afterEach(() => clipboard());

  it('prints the whole id, last in the facts', async () => {
    const el = await mount({ id: UUID });
    const keys = all(el, '[data-testid="sheet-fact"]').map((f) => f.dataset.key);
    expect(keys.slice(-2)).toEqual(['updated', 'id']);
    // Elided it would be unpastable, which is the only reason to print it.
    expect(q(el, '[data-testid="sheet-id"]')?.textContent?.trim()).toBe(UUID);
  });

  // jsdom lays out no shadow DOM, so the rule is read off the stylesheet.
  it('offers the whole id to one tap rather than to a 36-character drag', async () => {
    await mount({ id: UUID });
    expect(componentCss('hv-detail-sheet')).toMatch(/\.fact \.value\.id \{[^}]*user-select: all/);
  });

  // `CopyFlash` is specced in `ui/clipboard.test.ts`; here, the wiring and the reset on moving to another item.
  it('copies the id it is showing, and forgets it on the next item', async () => {
    const el = await mount({ id: UUID });
    expect(button(el).textContent?.trim()).toBe('Copy');

    button(el).click();
    await settle(el);

    expect(clipboard.writes).toEqual([UUID]);
    expect(button(el).textContent?.trim()).toBe('Copied');

    el.item = makeItem({ id: 'i-8' });
    await settle(el);

    expect(q(el, '[data-testid="sheet-id"]')?.textContent?.trim()).toBe('i-8');
    expect(button(el).textContent?.trim()).toBe('Copy');
  });
});

describe('hv-detail-sheet: the action pair', () => {
  // The pair splits a phone's row in half — about 176px a side at 390px — and
  // the sheet is what a phone user opens for every item.
  it('names the editor alike in the header and the pill, in German', async () => {
    setLanguage('de');
    const el = await mount({ id: '1' });

    const header = q(el, '[data-testid="sheet-edit"]')?.textContent?.trim();
    expect(header).toBe('Bearbeiten');
    // Two routes into one editor: the shorter of the two names fits the half,
    // and the header already carries it.
    expect(q(el, '[data-testid="sheet-edit-details"]')?.textContent?.trim()).toBe(header);
  });

  it('keeps the fuller English label on the pill', async () => {
    const el = await mount({ id: '1' });

    // The two are not held equal — only kept inside the half they are given.
    expect(q(el, '[data-testid="sheet-edit-details"]')?.textContent?.trim()).toBe('Edit details');
    expect(q(el, '[data-testid="sheet-edit"]')?.textContent?.trim()).toBe('Edit');
  });

  // jsdom lays out no shadow DOM, so the rule is read off the stylesheet.
  it('lets the wider of the two labels take the room it needs', async () => {
    await mount({ id: '1' });
    const css = componentCss('hv-detail-sheet');

    expect(css).toMatch(
      /\.actions \.pair \{[^}]*grid-template-columns: minmax\(max-content, 1fr\) minmax\(max-content, 1fr\)/,
    );
    expect(css).toMatch(/\.actions \.pair > button \{[^}]*white-space: nowrap/);
  });
});

// The sheet keys the form by item id, so a rebind keeps typing and another item is another form.
describe('hv-detail-sheet: the edit form belongs to an item id', () => {
  async function editing(el: HVDetailSheet) {
    const editor = await openEditor(el);
    await typeName(el, editor, 'typed here');
    return editor;
  }

  it('keeps the form and its typing when the same item comes back', async () => {
    const el = await mount({ id: '1', name: 'A', version: 1 });
    const editor = await editing(el);

    el.item = makeItem({ id: '1', name: 'A', version: 2 });
    await settle(el);

    expect(q(el, '[data-testid="sheet-editor"]')).toBe(editor);
    expect(editor.dirty).toBe(true);
    expect(inEditor<HTMLInputElement>(editor, 'editor-name').value).toBe('typed here');
  });

  it('starts a new form when the sheet moves to another item', async () => {
    const el = await mount({ id: '1', name: 'A' });
    const editor = await editing(el);

    el.item = makeItem({ id: '2', name: 'B' });
    await settle(el);
    // Another item lands on its read view first.
    expect(q(el, '[data-testid="sheet-editor"]')).toBe(null);
    const next = await openEditor(el);
    expect(next).not.toBe(editor);
    expect(next.dirty).toBe(false);
    expect(inEditor<HTMLInputElement>(next, 'editor-name').value).toBe('B');
  });
});

describe('hv-detail-sheet: items inside others and linked items', () => {
  it('names the box an item is in, and opens the box from it', async () => {
    const el = await mount({
      id: 'meter',
      container_id: 'box',
      container_path: [{ id: 'box', name: 'Toolbox' }],
    });
    const seen: string[] = [];
    el.addEventListener('open-related', (e) => seen.push((e as CustomEvent<{ itemId: string }>).detail.itemId));
    const button = defined(
      q<HTMLButtonElement>(el, '[data-testid="sheet-container"]') ?? undefined,
      'container fact',
    );
    expect(button.textContent).toContain('Toolbox');
    button.click();
    expect(seen).toEqual(['box']);
  });

  it('trades the close button for a way back after following a link', async () => {
    const el = await mount({ id: 'bags' }, { backTo: makeItem({ id: 'vacuum', name: 'Vacuum' }) });
    expect(q(el, '[data-testid="sheet-close"]')).toBe(null);
    const seen: string[] = [];
    el.addEventListener('back', (e) => seen.push((e as CustomEvent<{ itemId: string }>).detail.itemId));
    const back = defined(q<HTMLButtonElement>(el, '[data-testid="sheet-back-to"]') ?? undefined, 'back button');
    expect(back.textContent).toContain('Vacuum');
    back.click();
    expect(seen).toEqual(['bags']);
  });
});

describe('hv-detail-sheet: several entries', () => {
  const out = (id: string, quantity: number, note: string | null = null, due: string | null = null) => ({
    id,
    quantity,
    note,
    due_date: due,
  });
  const facts = (el: HVDetailSheet, key: string) =>
    all(el, '[data-testid="sheet-fact"]').filter((f) => f.dataset.key === key);
  const main = (el: HVDetailSheet, testid: string) => q<HTMLButtonElement>(el, `[data-testid="${testid}"]`);
  const detailsOf = (el: HVDetailSheet, name: string) => {
    const seen: unknown[] = [];
    el.addEventListener(name, (e) => seen.push((e as CustomEvent).detail));
    return seen;
  };
  const value = (fact: HTMLElement) => fact.querySelector('.value')?.textContent?.trim();

  it('draws one fact per check-out, each with its own way back in', async () => {
    const el = await mount({
      id: 'i1',
      quantity: 3,
      checkouts: [out('a', 1, 'Tom', '2020-01-01'), out('b', 2)],
    });
    const [first, second] = facts(el, 'due');

    expect([first, second].map((f) => f?.querySelector('span')?.textContent)).toEqual(['1 out', '2 out']);
    expect([value(first!), value(second!)]).toEqual(['due Jan 1, 2020', 'No due date']);
    expect(first?.querySelector('.value')?.classList.contains('late')).toBe(true);
    expect(first?.textContent).toContain('Tom');

    const seen = detailsOf(el, 'check-in');
    (second?.querySelector('[data-testid="sheet-check-in-one"]') as HTMLButtonElement).click();
    expect(seen).toEqual([{ itemId: 'i1', checkoutId: 'b' }]);

    // One the server has not answered for has no id to name yet.
    el.item = { ...el.item!, checkouts: [out('a', 1), out('pending', 2)] };
    await el.updateComplete;
    const back = [...el.shadowRoot!.querySelectorAll('[data-testid="sheet-check-in-one"]')];
    expect(back.map((button) => (button as HTMLButtonElement).disabled)).toEqual([false, true]);

    // Nothing is left: the main button takes all back.
    expect(main(el, 'sheet-check-out')).toBe(null);
    expect(main(el, 'sheet-check-in')?.textContent?.trim()).toBe('Check in all');
    main(el, 'sheet-check-in')?.click();
    expect(seen.at(-1)).toEqual({ itemId: 'i1' });
  });

  it('keeps the row of what came back, so the next tap hits the one it aimed at', async () => {
    const rows = [out('a', 1, 'Tom'), out('b', 1, 'Kim'), out('c', 1, 'Sam')];
    const el = await mount({ id: 'i1', quantity: 3, checkouts: rows });
    const seen = () =>
      all(el, '[data-testid="sheet-fact"]')
        .filter((f) => ['due', 'returned'].includes(f.dataset.key ?? ''))
        .map((f) => `${f.dataset.id} ${f.dataset.key}`);
    const now = async (checkouts: typeof rows) => {
      el.item = { ...el.item!, checkouts };
      await el.updateComplete;
      return seen();
    };

    main(el, 'sheet-check-in-one')?.click();
    expect(await now(rows.slice(1))).toEqual(['a returned', 'b due', 'c due']);
    expect(facts(el, 'returned')[0]?.textContent).toMatch(/1 back\s+Checked in\s+Tom/);
    main(el, 'sheet-check-in-one')?.click();
    expect(await now(rows.slice(2))).toEqual(['a returned', 'b returned', 'c due']);

    // A refused check-in puts the check-out back, and somebody else's goes as it always did.
    expect(await now(rows.slice(1))).toEqual(['a returned', 'b due', 'c due']);
    expect(await now([rows[1]!, out('d', 1)])).toEqual(['a returned', 'b due', 'd due']);

    el.open = false;
    await el.updateComplete;
    el.open = true;
    await el.updateComplete;
    expect(seen()).toEqual(['b due', 'd due']);
  });

  it('keeps check-out and the stepper while some are in, up to the cap', async () => {
    const el = await mount({ quantity: 2, checkouts: [out('a', 1)] });
    expect(main(el, 'sheet-check-out')?.disabled).toBe(false);
    expect(main(el, 'sheet-check-in')).toBe(null);
    expect(main(el, 'sheet-check-in-one')).toBeTruthy();
    expect(main(el, 'sheet-decrement')?.disabled).toBe(false);
    expect(main(el, 'sheet-increment')?.disabled).toBe(false);
    expect(q(el, '[data-testid="sheet-qty-hint"]')).toBe(null);

    const capped = await mount({
      quantity: 30,
      checkouts: Array.from({ length: 20 }, (_, i) => out(`${i}`, 1)),
    });
    expect(main(capped, 'sheet-check-out')?.disabled).toBe(true);
  });

  it('gives a single check-out of everything no button of its own', async () => {
    const el = await mount({ quantity: 2, checked_out: true });
    expect(facts(el, 'due')[0]?.querySelector('span')?.textContent).toBe('Due');
    expect(main(el, 'sheet-check-in-one')).toBe(null);
  });

  it('draws every inspection and reminder, and marks the chosen one done', async () => {
    const reminder = (id: string, date: string) => ({
      id,
      date,
      anchor: date,
      interval: { unit: 'months' as const, count: 1 },
      note: null,
    });
    const el = await mount({
      id: 'i1',
      inspections: [
        { id: 'n1', date: '2020-01-01', note: null },
        { id: 'n2', date: '2099-01-01', note: 'second' },
      ],
      reminders: [reminder('r1', '2099-01-01'), reminder('r2', '2099-02-01')],
    });

    expect(facts(el, 'inspection').map(value)).toEqual(['Jan 1, 2020', 'Jan 1, 2099']);
    expect(facts(el, 'reminder')).toHaveLength(2);

    const seen = detailsOf(el, 'mark-done');
    const buttons = all(el, '[data-testid="sheet-mark-done"]');
    buttons[1]?.click();
    buttons[3]?.click();
    expect(seen).toEqual([
      { itemId: 'i1', kind: 'inspection', entryId: 'n2' },
      { itemId: 'i1', kind: 'reminder', entryId: 'r2' },
    ]);
  });
});
