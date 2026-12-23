import { setLanguage } from '../i18n';
import './hv-list-row';
import {
  componentCss,
  makeAttachment,
  makeItem,
  makeManual,
  makeMediaBindings,
  mountComponent,
  q,
} from '../test.utils';
import { MEDIA_NAME_TOKEN_PARAM, MEDIA_SIZE_PARAM, attachmentNameToken } from '../ui/media';
import { rowMenuEntries } from '../ui/row-chrome';
import { base } from '../ui/tokens';
import { addDays, formatDate, toIsoDate } from '../ui/relative-time';
import type { HVListRow } from './hv-list-row';
import type { Item } from '../store/types';

async function mount(item: Partial<Item>, props: Partial<HVListRow> = {}) {
  const { el } = await mountComponent<HVListRow>('hv-list-row', { item: makeItem(item), ...props });
  return el;
}

function captured(el: HVListRow, names: string[]) {
  const seen: string[] = [];
  for (const name of names) el.addEventListener(name, () => seen.push(name));
  return seen;
}

describe('hv-list-row: content', () => {
  it('shows the name over location and category', async () => {
    const el = await mount({
      name: 'AA Batteries',
      category: 'Consumables',
      location_path: { id_path: [], name_path: [], display_path: 'Kitchen / Pantry', sort_key: '' },
    });
    expect(q(el, '[data-testid="row-name"]')?.textContent).toContain('AA Batteries');
    expect(el.shadowRoot?.textContent).toContain('Kitchen › Pantry · Consumables');
  });

  it('says so when an item has no location at all', async () => {
    const el = await mount({ name: 'Orphan', category: null });
    expect(el.shadowRoot?.textContent).toContain('No location');
  });

  it('badges low stock and colours the quantity', async () => {
    const el = await mount({ quantity: 2, low_stock_threshold: 8 });
    expect(q(el, '[data-testid="row-low"]')).toBeTruthy();
    expect(q(el, '[data-testid="row-qty"]')?.classList.contains('low')).toBe(true);
  });

  // A greyed stepper leaves check-in reachable only through the ⋮ menu, which a
  // wide row hides until the row is hovered.
  it('gives a checked-out row the check-in button in the stepper place, at any width', async () => {
    for (const mobile of [false, true]) {
      const el = await mount({ checked_out: true }, { mobile });
      const where = `mobile=${mobile}`;

      expect(q(el, '[data-testid="row-stepper"]'), where).toBe(null);
      const button = q(el, '[data-testid="row-check-in"]');
      expect(button?.textContent?.trim(), where).toBe('Check in');

      const emitted: string[] = [];
      el.addEventListener('check-in', () => emitted.push('check-in'));
      (button as HTMLButtonElement).click();
      expect(emitted, where).toEqual(['check-in']);

      el.remove();
    }

    // Still a secondary path, so a user who reaches for the menu keeps it.
    expect(rowMenuEntries(makeItem({ checked_out: true })).some((e) => 'id' in e && e.id === 'check-in')).toBe(
      true,
    );
  });

  it('marks a checked-out item on the wide row and keeps its location beside it', async () => {
    const el = await mount({
      checked_out: true,
      category: 'Tools',
      location_path: {
        id_path: [],
        name_path: [],
        display_path: 'Workshop / Drawer A',
        sort_key: '',
      },
    });
    expect(q(el, '[data-testid="row-checked-out"]')?.textContent).toContain('Checked out');
    const secondary = q(el, '[data-testid="row-secondary"]')?.textContent;
    expect(secondary).toContain('Drawer A');
    expect(secondary).toContain('Tools');
  });

  it('calls out an overdue check-out in error colour', async () => {
    const el = await mount({ checked_out: true, due_date: '2020-01-01' });
    const chip = q(el, '[data-testid="row-checked-out"]');
    expect(chip?.classList.contains('error')).toBe(true);
    expect(chip?.textContent).toContain('Overdue');
  });

  it('does not call a future due date overdue', async () => {
    const el = await mount({ checked_out: true, due_date: '2099-01-01' });
    const chip = q(el, '[data-testid="row-checked-out"]');
    expect(chip?.classList.contains('error')).toBe(false);
    expect(chip?.classList.contains('state')).toBe(true);
  });

  // `inspection_date` says when the item is next due for inspection, so a date
  // behind us is a chore waiting — on an item nobody has to have borrowed.
  it('badges a row whose next inspection has passed', async () => {
    const el = await mount({ inspection_date: '2020-01-01' });
    expect(q(el, '[data-testid="row-inspection-due"]')?.textContent?.trim()).toBe('Inspection due');
    expect(q(el, '[data-testid="row-checked-out"]')).toBe(null);
  });

  it('leaves a future or unset inspection date unbadged', async () => {
    for (const mobile of [false, true]) {
      const future = await mount({ inspection_date: '2099-01-01' }, { mobile });
      expect(q(future, '[data-testid="row-inspection-due"]'), `mobile=${mobile}`).toBe(null);

      const unset = await mount({ inspection_date: null }, { mobile });
      expect(q(unset, '[data-testid="row-inspection-due"]'), `mobile=${mobile}`).toBe(null);
    }
  });

  // The phone row's line carries the badge, since that branch draws no chips.
  it('says it on the phone row, where there is no room for a chip', async () => {
    const el = await mount({ inspection_date: '2020-05-06' }, { mobile: true });
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(q(el, '[data-testid="row-inspection-due"]')).toBeTruthy();
    expect(secondary?.textContent).toContain('Inspection due');
    // The line prints a date that has passed, so it takes the same tone the
    // table's cells and the sheet's facts give one.
    expect(secondary?.classList.contains('overdue')).toBe(true);
  });

  // Someone holding the item outranks a chore on the shelf, so the line keeps
  // saying who has it.
  it('yields the phone line to the checkout state', async () => {
    const el = await mount(
      { checked_out: true, due_date: '2099-01-01', inspection_date: '2020-05-06' },
      { mobile: true },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.textContent).toContain('Checked out');
    expect(secondary?.textContent).not.toContain('Inspection due');
  });

  it('puts the check-out note between the state and the due date on the phone line', async () => {
    const el = await mount(
      { checked_out: true, due_date: '2099-01-01', checkout_note: 'lent to Tom' },
      { mobile: true },
    );
    expect(q(el, '[data-testid="row-lead"]')?.textContent?.trim()).toBe(
      `Checked out · lent to Tom · due ${formatDate('2099-01-01')}`,
    );

    const dateless = await mount({ checked_out: true, checkout_note: 'lent to Tom' }, { mobile: true });
    expect(q(dateless, '[data-testid="row-lead"]')?.textContent?.trim()).toBe('Checked out · lent to Tom');
  });

  // Inspection due includes today, matching the pill and the `inspection_due_only` filter.
  it('badges an inspection due today', async () => {
    for (const mobile of [false, true]) {
      const el = await mount({ inspection_date: toIsoDate() }, { mobile });
      expect(q(el, '[data-testid="row-inspection-due"]'), `mobile=${mobile}`).toBeTruthy();
    }
  });

  it('leaves an inspection still ahead of today unbadged', async () => {
    for (const mobile of [false, true]) {
      const el = await mount({ inspection_date: addDays(1) }, { mobile });
      expect(q(el, '[data-testid="row-inspection-due"]'), `mobile=${mobile}`).toBe(null);
    }
  });

  it('chips a flagged status on the wide row and leaves ok rows quiet', async () => {
    const missing = await mount({ status: 'missing' });
    expect(q(missing, '[data-testid="row-status"]')?.textContent?.trim()).toBe('Missing');

    const repair = await mount({ status: 'needs_repair' });
    expect(q(repair, '[data-testid="row-status"]')?.textContent?.trim()).toBe('Needs repair');

    // ok explicitly, and absent (an older backend's payload) — quiet both ways.
    for (const partial of [{ status: 'ok' as const }, {}]) {
      const quiet = await mount(partial);
      expect(q(quiet, '[data-testid="row-status"]')).toBe(null);
    }
  });

  it('says the flagged status on the phone line, keeping the amber tone', async () => {
    const el = await mount({ status: 'needs_repair' }, { mobile: true });
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(q(el, '[data-testid="row-status"]')?.textContent?.trim()).toBe('Needs repair');
    // Amber, and not the tone a passed date takes: this line names a state, not
    // a day that has gone by.
    expect(secondary?.classList.contains('flagged')).toBe(true);
    expect(secondary?.classList.contains('overdue')).toBe(false);
  });

  // A flagged item whose inspection is also due shows the status and stays amber.
  it('keeps the flagged tone when an inspection is due behind it', async () => {
    const el = await mount({ status: 'needs_repair', inspection_date: '2020-05-06' }, { mobile: true });
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.classList.contains('flagged')).toBe(true);
    expect(secondary?.classList.contains('overdue')).toBe(false);
  });

  it('marks an overdue loan on the phone line, and leaves one still in date alone', async () => {
    const late = await mount({ checked_out: true, due_date: '2020-01-01' }, { mobile: true });
    expect(q(late, '[data-testid="row-secondary"]')?.classList.contains('overdue')).toBe(true);

    const inDate = await mount({ checked_out: true, due_date: '2099-01-01' }, { mobile: true });
    const secondary = q(inDate, '[data-testid="row-secondary"]');
    expect(secondary?.classList.contains('overdue')).toBe(false);
    expect(secondary?.classList.contains('out')).toBe(true);
  });

  it('lets the flagged status outrank the inspection chore, but not the checkout', async () => {
    const flaggedAndDue = await mount({ status: 'missing', inspection_date: '2020-05-06' }, { mobile: true });
    const secondary = q(flaggedAndDue, '[data-testid="row-secondary"]');
    expect(secondary?.textContent).toContain('Missing');
    expect(secondary?.textContent).not.toContain('Inspection due');

    const out = await mount({ status: 'missing', checked_out: true }, { mobile: true });
    expect(q(out, '[data-testid="row-secondary"]')?.textContent).toContain('Checked out');
    expect(q(out, '[data-testid="row-status"]')).toBe(null);
  });
});

describe('hv-list-row: interaction', () => {
  it('emits stepper events with the item id', async () => {
    const el = await mount({ id: 'item-1', quantity: 5 });
    let detail: { itemId?: string } = {};
    el.addEventListener('increment', (e) => {
      detail = (e as CustomEvent).detail;
    });
    (q(el, '[data-testid="row-increment"]') as HTMLButtonElement).click();
    expect(detail.itemId).toBe('item-1');
  });

  it('does not open the row when the stepper is used', async () => {
    const el = await mount({ id: 'item-1' });
    const seen = captured(el, ['open-item']);
    (q(el, '[data-testid="row-increment"]') as HTMLButtonElement).click();
    expect(seen).toEqual([]);
  });

  it('keeps the keyboard shortcuts the POC row had', async () => {
    const el = await mount({ id: 'item-1' });
    const seen = captured(el, ['open-item', 'request-delete', 'increment', 'decrement']);
    const row = q(el, '[data-testid="list-row"]') as HTMLElement;

    for (const key of ['Enter', 'Delete', '+', '-']) {
      row.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
    expect(seen).toEqual(['open-item', 'request-delete', 'increment', 'decrement']);
  });

  // Keys on the Edit button or an open ⋮ menu are theirs, not the row's.
  it('leaves a key pressed on a control inside the row to that control', async () => {
    const el = await mount({ id: 'item-1' });
    const seen = captured(el, ['open-item', 'request-delete', 'increment', 'decrement']);

    for (const testid of ['row-edit', 'row-menu']) {
      const control = q(el, `[data-testid="${testid}"]`) as HTMLElement;
      for (const key of ['Enter', 'Delete', '+', '-']) {
        control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
      }
    }

    expect(seen).toEqual([]);
  });

  it('offers edit and row-menu actions, hidden on touch by the mobile attribute', async () => {
    const desktop = await mount({ id: '1' });
    expect(q(desktop, '[data-testid="row-edit"]')).toBeTruthy();
    expect(q(desktop, '[data-testid="row-menu"]')).toBeTruthy();

    // jsdom does not evaluate shadow CSS, so assert the `mobile` hook the stylesheet keys off.
    const mobile = await mount({ id: '1' }, { mobile: true });
    expect(mobile.hasAttribute('mobile')).toBe(true);
    expect(mobile.shadowRoot?.querySelector('.hover-actions')).toBeTruthy();
  });

  it('opens the item when the row is tapped', async () => {
    const el = await mount({ id: 'item-1' }, { mobile: true });
    const seen = captured(el, ['open-item']);
    (q(el, '[data-testid="list-row"]') as HTMLElement).click();
    expect(seen).toEqual(['open-item']);
  });
});

describe('hv-list-row: area', () => {
  const AREAS = [{ id: 'area-kitchen', name: 'Kitchen' }];
  const pantry = { id_path: [], name_path: [], display_path: 'Fridge / Pantry', sort_key: '' };

  it('marks which room the item is in, beside the path', async () => {
    const el = await mount(
      { effective_area_id: 'area-kitchen', category: 'Consumables', location_path: pantry },
      { areas: AREAS },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.querySelector('.hv-area-chip')?.textContent).toContain('Kitchen');
    expect(secondary?.textContent).toContain('Fridge › Pantry · Consumables');
    expect(secondary?.getAttribute('title')).toBe('Area: Kitchen · Fridge › Pantry · Consumables');
  });

  it('shows an area the cache has no name for rather than dropping it', async () => {
    const el = await mount({ effective_area_id: 'area-gone', location_path: pantry }, { areas: AREAS });
    expect(q(el, '[data-testid="row-secondary"]')?.querySelector('.hv-area-chip')?.textContent).toContain(
      'area-gone',
    );
  });

  it.each([false, true])('names only the area for an item standing in it (mobile: %s)', async (mobile) => {
    const el = await mount(
      { area_id: 'area-kitchen', effective_area_id: 'area-kitchen', category: null, location_path: undefined },
      { mobile, areas: AREAS },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.querySelector('[data-testid="area-chip"]')?.textContent).toContain('Kitchen');
    expect(secondary?.textContent).not.toContain('No location');
  });

  it('reads exactly as before for an item in no area', async () => {
    const el = await mount({ category: 'Consumables', location_path: pantry }, { areas: AREAS });
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.querySelector('.hv-area-chip')).toBe(null);
    expect(secondary?.textContent?.trim()).toBe('Fridge › Pantry · Consumables');
    expect(secondary?.getAttribute('title')).toBe('Fridge › Pantry · Consumables');
  });
});

describe('hv-list-row: mobile affordances', () => {
  const deepPath = {
    id_path: [],
    name_path: [],
    display_path: 'Workshop / Parts Cabinet / Drawer A / Small Bin',
    sort_key: '',
  };

  it('elides a deep path so the phone row still names the bin', async () => {
    const el = await mount({ category: null, location_path: deepPath }, { mobile: true });
    expect(q(el, '[data-testid="row-secondary"]')?.textContent).toContain('Workshop › … › Small Bin');
  });

  it('leaves the full path on the desktop row, which has the room', async () => {
    const el = await mount({ category: null, location_path: deepPath });
    expect(q(el, '[data-testid="row-secondary"]')?.textContent).toContain(
      'Workshop › Parts Cabinet › Drawer A › Small Bin',
    );
  });

  it('spends the phone row on the room, and marks it as a room', async () => {
    // The area survives elision as the leading segment and returns as the pill.
    const el = await mount(
      { category: null, effective_area_id: 'area-workshop', location_path: deepPath },
      { mobile: true, areas: [{ id: 'area-workshop', name: 'Garage' }] },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    const mark = secondary?.querySelector('[data-testid="area-chip"]');
    expect(mark?.classList.contains('hv-area-chip')).toBe(true);
    expect(mark?.textContent).toContain('Garage');
    expect(mark?.querySelector('svg')).toBeTruthy();
    expect(secondary?.textContent).toContain('… › Small Bin');
    // The pill is the separator now.
    expect(secondary?.textContent).not.toContain('Garage › ');
  });

  // An area "Küche" over a root location "Küche" — the way a household names
  // both — printed "Küche Küche", two identical words a single space apart.
  it('drops the area mark when the path already opens with that name', async () => {
    const kitchen = {
      id_path: [],
      name_path: [],
      display_path: 'Küche / Oberstes Fach',
      sort_key: '',
    };
    for (const mobile of [false, true]) {
      const el = await mount(
        { category: null, effective_area_id: 'area-kitchen', location_path: kitchen },
        { mobile, areas: [{ id: 'area-kitchen', name: 'Küche' }] },
      );
      const secondary = q(el, '[data-testid="row-secondary"]');
      const where = `mobile=${mobile}`;

      expect(secondary?.querySelector('[data-testid="area-chip"]'), where).toBe(null);
      expect(secondary?.textContent?.replace(/\s+/g, ' ').trim(), where).toBe('Küche › Oberstes Fach');
      // The pairing is still readable in full where the row keeps it.
      expect(secondary?.getAttribute('title'), where).toBe('Area: Küche · Küche › Oberstes Fach');
      el.remove();
    }
  });

  it('renders no mark at all on a phone row with no area', async () => {
    const el = await mount({ category: null, location_path: deepPath }, { mobile: true });
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.querySelector('[data-testid="area-chip"]')).toBe(null);
    expect(secondary?.textContent?.trim()).toBe('Workshop › … › Small Bin');
  });

  it('still says "No location" when there is neither a path nor a category', async () => {
    const el = await mount({ category: null, location_path: undefined }, { mobile: true });
    expect(q(el, '[data-testid="row-secondary"]')?.textContent?.trim()).toBe('No location');
  });

  // The area word is there for screen readers, without doubling the row's title.
  it('names the area for a screen reader without repeating it in the title', async () => {
    const el = await mount(
      { category: null, effective_area_id: 'area-workshop', location_path: deepPath },
      { mobile: true, areas: [{ id: 'area-workshop', name: 'Garage' }] },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    expect(secondary?.querySelector('[data-testid="area-chip"] .hv-sr-only')?.textContent).toBe('Area: ');
    expect(secondary?.getAttribute('title')).toBe(
      'Area: Garage · Workshop › Parts Cabinet › Drawer A › Small Bin',
    );
  });

  // Being out leads the line rather than taking it, so the one row you most
  // want the shelf of — the borrowed one — still names it.
  it('leads a checked-out phone row with the checkout and keeps the location behind it', async () => {
    const el = await mount(
      {
        checked_out: true,
        due_date: '2099-07-31',
        effective_area_id: 'area-workshop',
        location_path: deepPath,
      },
      { mobile: true, areas: [{ id: 'area-workshop', name: 'Garage' }] },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    const text = secondary?.textContent?.replace(/\s+/g, ' ') ?? '';

    expect(text).toContain('Checked out · due');
    expect(secondary?.querySelector('[data-testid="area-chip"]')?.textContent).toContain('Garage');
    expect(text).toContain('… › Small Bin');
    expect(text.indexOf('Checked out')).toBeLessThan(text.indexOf('Small Bin'));
  });

  // Both lines clip with an ellipsis, and the phone row drops the middle of the
  // path on purpose — so the whole value has to be readable somewhere.
  it('carries the unelided path and the full name in tooltips', async () => {
    const el = await mount(
      { name: 'Torque Wrench M4 #23', category: 'Tools', location_path: deepPath },
      { mobile: true },
    );
    expect(q(el, '[data-testid="row-name"]')?.getAttribute('title')).toBe('Torque Wrench M4 #23');
    expect(q(el, '[data-testid="row-secondary"]')?.getAttribute('title')).toBe(
      'Workshop › Parts Cabinet › Drawer A › Small Bin · Tools',
    );
  });

  it('marks low stock with a dot instead of a badge', async () => {
    const el = await mount({ quantity: 1, low_stock_threshold: 5 }, { mobile: true });
    expect(q(el, '[data-testid="row-low-dot"]')).toBeTruthy();
    expect(q(el, '[data-testid="row-low"]')).toBe(null);
  });

  // Pinned clock, so "due Jul 28" stays future and current-year.
  it('replaces the stepper with Check in for a checked-out row', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 20));
    try {
      const el = await mount({ checked_out: true, due_date: '2026-07-28' }, { mobile: true });
      expect(q(el, '[data-testid="row-stepper"]')).toBe(null);
      const btn = q(el, '[data-testid="row-check-in"]');
      expect(btn?.textContent).toContain('Check in');
      expect(el.shadowRoot?.textContent).toContain('Checked out · due Jul 28');
    } finally {
      vi.useRealTimers();
    }
  });

  // A passed date drawn like an upcoming one — same wording, same blue — tells
  // the reader nothing about being late.
  it.each([
    [
      'says a passed due date is overdue, and colours it that way',
      '2000-01-02',
      'Overdue · due Jan 2, 2000',
      true,
    ],
    ['leaves an upcoming due date alone', '2999-12-31', 'Checked out · due Dec 31, 2999', false],
  ])('%s', async (_title, due_date, text, overdue) => {
    const el = await mount({ checked_out: true, due_date }, { mobile: true });
    const secondary = q(el, '[data-testid="row-secondary"]');

    expect(secondary?.textContent).toContain(text);
    expect(secondary?.classList.contains('overdue')).toBe(overdue);
  });
});

// The stepper takes its own size rather than the phone's 44px `--hv-tap-min`; read from the shipped stylesheet.
describe('hv-list-row: the phone stepper’s size', () => {
  async function rowCss() {
    const el = await mount({}, { mobile: true });
    const styles = (customElements.get('hv-list-row') as typeof HVListRow).styles;
    const sheets = Array.isArray(styles) ? styles : [styles];
    const own = sheets
      .map((s) => String(s.cssText).replace(/\s+/g, ' '))
      .find((c) => c.includes('.stepper button {'));
    expect(el.hasAttribute('mobile')).toBe(true);
    expect(own, 'the row’s own block').toBeTruthy();
    return own as string;
  }

  /** The body of the first rule whose selector is exactly `selector`. */
  function body(css: string, selector: string) {
    const start = css.indexOf(`${selector} {`);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  }

  it('gives the buttons their own 32px, not the host’s tap minimum', async () => {
    const css = await rowCss();
    const buttons = body(css, ':host([mobile]) .stepper button');

    expect(buttons).toMatch(/width: var\(--hv-row-step\)/);
    expect(buttons).toMatch(/height: var\(--hv-row-step\)/);
    expect(buttons).not.toContain('--hv-tap-min');
    expect(body(css, ':host([mobile])')).toContain('--hv-row-step: 32px');
  });

  it('gives Check in the stepper’s height, so a checked-out row is no taller', async () => {
    const outButton = body(await rowCss(), ':host([mobile]) .check-in');

    // 32px buttons inside the pill's two 1px border edges.
    expect(outButton).toContain('min-height: calc(var(--hv-row-step) + 2px)');
    expect(outButton).not.toContain('--hv-tap-min');
  });

  // The desktop size is the shared small icon button's, which no tap minimum grows.
  it('leaves the desktop stepper at 28px', async () => {
    const el = await mount({}, {});
    const step = el.shadowRoot?.querySelector('[data-testid="row-increment"]');
    expect(step?.classList.contains('hv-icon-button')).toBe(true);
    expect(step?.classList.contains('sm')).toBe(true);

    const small = body(String(base.cssText).replace(/\s+/g, ' '), '.hv-icon-button.sm');
    expect(small).toContain('width: 28px');
    expect(small).toContain('height: 28px');
    expect(small).not.toContain('--hv-tap-min');
  });
});

// A row that cannot fit the area pill wraps it away rather than cutting it.
describe('hv-list-row: the phone line’s pieces', () => {
  const deepPath = {
    id_path: [],
    name_path: [],
    display_path: 'Workshop / Parts Cabinet / Drawer A / Small Bin',
    sort_key: '',
  };
  const garage = [{ id: 'area-workshop', name: 'Garage' }];

  it('lays the line out as lead, area and tail, reading as it always did', async () => {
    const el = await mount(
      {
        checked_out: true,
        due_date: '2000-01-02',
        category: 'Tools',
        effective_area_id: 'area-workshop',
        location_path: deepPath,
      },
      { mobile: true, areas: garage },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');
    const pieces = [...(secondary?.children ?? [])];

    expect(pieces.map((piece) => piece.getAttribute('data-testid'))).toEqual([
      'row-lead',
      'row-area',
      'row-tail',
    ]);
    expect(pieces[0]?.textContent).toBe('Overdue · due Jan 2, 2000');
    expect(pieces[1]?.querySelector('[data-testid="area-chip"]')?.textContent).toContain('Garage');
    expect(pieces[2]?.textContent).toBe('… › Small Bin · Tools');
    expect(secondary?.textContent).toContain('Overdue · due Jan 2, 2000 · ');
  });

  // The separator rides with whatever follows the lead, so a line that drops
  // that piece drops the dot with it rather than ending on one.
  it('gives the separator to the piece that follows the lead', async () => {
    const withArea = await mount(
      {
        checked_out: true,
        due_date: '2000-01-02',
        category: null,
        effective_area_id: 'area-workshop',
        location_path: deepPath,
      },
      { mobile: true, areas: garage },
    );
    expect(q(withArea, '[data-testid="row-lead"]')?.textContent).toBe('Overdue · due Jan 2, 2000');
    expect(q(withArea, '[data-testid="row-area"]')?.textContent?.startsWith(' · ')).toBe(true);
    expect(q(withArea, '[data-testid="row-tail"]')?.textContent).toBe('… › Small Bin');

    const noArea = await mount(
      { checked_out: true, due_date: '2000-01-02', category: null, location_path: deepPath },
      { mobile: true },
    );
    expect(q(noArea, '[data-testid="row-area"]')).toBe(null);
    expect(q(noArea, '[data-testid="row-tail"]')?.textContent).toBe(' · Workshop › … › Small Bin');
  });

  it('leads with nothing on a row that is only where the item is', async () => {
    const el = await mount(
      { category: null, effective_area_id: 'area-workshop', location_path: deepPath },
      { mobile: true, areas: garage },
    );
    const secondary = q(el, '[data-testid="row-secondary"]');

    expect(q(el, '[data-testid="row-lead"]')).toBe(null);
    // No lead to separate it from, so the pill opens the line as it always did.
    expect(q(el, '[data-testid="row-area"]')?.textContent?.startsWith(' · ')).toBe(false);
    expect(secondary?.textContent).toContain('… › Small Bin');
  });

  // jsdom lays nothing out, so the rules are what can be asserted here; the
  // measurement is a live one.
  it('caps the line at its first row of pieces, and drops what does not fit whole', () => {
    const css = componentCss('hv-list-row');

    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary \{[^}]*max-height: 24px/);
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary \{[^}]*overflow: hidden/);
    // What keeps the cap honest: the wrapped row starts far below the first, so
    // a dropped piece cannot show its top edge under the text.
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary \{[^}]*row-gap: 200px/);
    // The lead elides in place; the tail takes what is left and elides in that.
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary > \.lead \{[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary > \.tail \{[^}]*flex: 1 1 0/);
    expect(css).toMatch(/:host\(\[mobile\]\) \.secondary > \.tail \{[^}]*min-width: 4ch/);
    // The row's gap does the pill's spacing; a margin of its own would double
    // it.
    expect(css).not.toMatch(/:host\(\[mobile\]\) \.secondary \.hv-area-chip \{[^}]*margin-right/);
  });

  // Only the lead takes the state colour, not the location path.
  it('gives the state tone to the lead only, leaving the path in the line’s own ink', () => {
    const css = componentCss('hv-list-row');

    expect(css).toMatch(/\.secondary\.out > \.lead \{[^}]*color: var\(--hv-primary-dark\)/);
    expect(css).toMatch(/\.secondary\.overdue > \.lead \{[^}]*color: var\(--hv-error\)/);
    expect(css).toMatch(/\.secondary\.flagged > \.lead \{[^}]*color: var\(--hv-warn\)/);
    // Nothing paints the line itself, so the pill and the tail keep the
    // secondary ink and the ordinary weight every unflagged row's path has.
    expect(css).not.toMatch(/\.secondary\.(out|overdue|flagged) \{/);
  });
});

/* Bulk selection lives on hv-data-table; a list row only opens its item. */
describe('hv-list-row: one job per row', () => {
  it('opens the item on click and offers the hover actions', async () => {
    const el = await mount({ id: 'item-1' });
    const seen = captured(el, ['open-item']);

    expect(q(el, '[data-testid="row-edit"]')).toBeTruthy();
    expect(q(el, '[data-testid="row-select"]')).toBe(null);

    (q(el, '[data-testid="list-row"]') as HTMLElement).click();
    expect(seen).toEqual(['open-item']);
  });
});

describe('hv-list-row: selecting', () => {
  it('toggles on a tap, on the box and on Enter, and never opens the item', async () => {
    const el = await mount({ id: 'item-1' }, { mobile: true, selectable: true });
    const seen = captured(el, ['toggle-select', 'open-item']);
    const row = q(el, '[data-testid="list-row"]') as HTMLElement;

    row.click();
    (q(el, '[data-testid="row-select"]') as HTMLElement).click();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(seen).toEqual(['toggle-select', 'toggle-select', 'toggle-select']);
  });

  it('shows the number without the buttons that change it, also on a checked-out row', async () => {
    for (const checked_out of [false, true]) {
      const el = await mount({ quantity: 3, checked_out }, { mobile: true, selectable: true });
      expect(q(el, '[data-testid="row-qty"]')?.textContent).toBe('3');
      for (const id of ['row-stepper', 'row-check-in']) expect(q(el, `[data-testid="${id}"]`), id).toBe(null);
    }
  });

  it('ticks the box and tints the row of a selected item', async () => {
    const el = await mount({ name: 'Drill' }, { mobile: true, selectable: true, selected: true });
    const box = q(el, '[data-testid="row-select"]');
    expect(box?.getAttribute('aria-checked')).toBe('true');
    expect(box?.getAttribute('aria-label')).toBe('Select Drill');
    expect(q(el, '[data-testid="list-row"]')?.classList.contains('selected')).toBe(true);
  });
});

describe('hv-list-row thumbnail', () => {
  it('shows the first picture with alt text naming the item', async () => {
    const media = makeMediaBindings();
    const el = await mount(
      { id: 'i-thumb', name: 'Cordless drill', attachments: [makeAttachment({ id: 'att-1' })] },
      { media },
    );
    // One more frame: the signed URL arrives from a resolved promise.
    await el.updateComplete;
    await el.updateComplete;

    const img = q<HTMLImageElement>(el, '[data-testid="row-thumb"]');
    expect(img).toBeTruthy();
    // `size=thumb` is on the URL before signing, since the parameter is signed with the path.
    expect(img?.getAttribute('src')).toBe(
      `/api/haventory/media/i-thumb/att-1?${MEDIA_NAME_TOKEN_PARAM}=` +
        `${attachmentNameToken(makeAttachment({ id: 'att-1' }))}` +
        `&${MEDIA_SIZE_PARAM}=thumb&authSig=test`,
    );
    expect(img?.getAttribute('alt')).toBe('Photo of Cordless drill');
    // A tile is small but there is still one per row, so the browser is told
    // not to fetch and decode every one of them at once.
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('decoding')).toBe('async');
  });

  // A placeholder here would add a column of empty squares to a mostly
  // photo-less inventory.
  it('renders no image element at all for a row without a picture', async () => {
    const el = await mount({ name: 'Screws' }, { media: makeMediaBindings() });
    await el.updateComplete;

    expect(q(el, '[data-testid="row-thumb"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('img')).toBeNull();
  });

  it('shows nothing rather than a broken image when signing fails', async () => {
    const el = await mount(
      { attachments: [makeAttachment()] },
      { media: makeMediaBindings({ signFails: true }) },
    );
    await el.updateComplete;
    await el.updateComplete;

    expect(q(el, '[data-testid="row-thumb"]')).toBeNull();
  });

  it('ignores a non-picture attachment', async () => {
    const el = await mount(
      { attachments: [makeAttachment({ kind: 'manual', mime: 'application/pdf' })] },
      { media: makeMediaBindings() },
    );
    await el.updateComplete;
    await el.updateComplete;

    expect(q(el, '[data-testid="row-thumb"]')).toBeNull();
  });
});

/** A restore without the media directory leaves every picture missing. */
describe('hv-list-row: a picture whose file is gone', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Answers every liveness probe with `status`. */
  function serve(status: number) {
    const probe = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', probe);
    return probe;
  }

  /** A row with one picture, drawn and then failing to load it. */
  async function broken(probe = () => serve(404)) {
    const fetched = probe();
    const el = await mount(
      { id: 'i-1', name: 'Cordless drill', attachments: [makeAttachment({ id: 'att-1' })] },
      { media: makeMediaBindings() },
    );
    await el.updateComplete;
    await el.updateComplete;
    q(el, '[data-testid="row-thumb"]')?.dispatchEvent(new Event('error'));
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await el.updateComplete;
    }
    return { el, fetched };
  }

  it('draws a missing mark in place of the browser’s broken-image glyph', async () => {
    const { el } = await broken();

    const mark = q(el, '[data-testid="row-thumb-missing"]');
    expect(mark).toBeTruthy();
    // Glyph-only in a 34px box, so the state has to reach a screen reader and
    // a pointer some other way.
    expect(mark?.getAttribute('aria-label')).toBe('File missing');
    expect(mark?.getAttribute('title')).toBe('File missing');
    // No <img> at all: an element with a src is what draws the glyph and spills
    // the alt text out of the tile.
    expect(el.shadowRoot?.querySelector('img')).toBeNull();
  });

  it('costs nothing on a row whose picture loads', async () => {
    const probe = serve(404);
    const el = await mount(
      { id: 'i-1', attachments: [makeAttachment({ id: 'att-1' })] },
      { media: makeMediaBindings() },
    );
    await el.updateComplete;
    await el.updateComplete;

    expect(q(el, '[data-testid="row-thumb"]')).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  });

  it('keeps the tile when the probe cannot say the file is gone', async () => {
    const { el } = await broken(() => {
      const probe = vi.fn(async () => {
        throw new Error('offline');
      });
      vi.stubGlobal('fetch', probe);
      return probe;
    });

    expect(q(el, '[data-testid="row-thumb-missing"]')).toBeNull();
    // The image element stays, and the glyph it would draw is hidden until the
    // question is settled.
    const img = q(el, '[data-testid="row-thumb"]');
    expect(img?.classList.contains('broken')).toBe(true);
    expect(componentCss('hv-list-row')).toMatch(/\.thumb\.broken \{ visibility: hidden/);

    // A re-signed URL for the same bytes is what finally answers it, and the
    // row must not keep hiding a picture the browser is now showing.
    img?.dispatchEvent(new Event('load'));
    await el.updateComplete;
    expect(q(el, '[data-testid="row-thumb"]')?.classList.contains('broken')).toBe(false);
  });
});

describe('hv-list-row: document marker', () => {
  it('marks a row whose item holds a manual', async () => {
    const el = await mount({ attachments: [makeManual({ id: 'm-1' })] });
    await el.updateComplete;

    const mark = q(el, '[data-testid="row-has-document"]');
    expect(mark).toBeTruthy();
    // Glyph-only, so it needs a name of its own to reach a screen reader.
    expect(mark?.getAttribute('aria-label')).toBe('Has a document');
  });

  it('marks nothing for an item with only pictures', async () => {
    const el = await mount({ attachments: [makeAttachment({ id: 'p-1' })] });
    await el.updateComplete;

    expect(q(el, '[data-testid="row-has-document"]')).toBeNull();
  });

  // A marker that only appeared on desktop would make the phone list, which is
  // where an item is most often looked up, silent about its documents.
  it('marks a mobile row too', async () => {
    const el = await mount({ attachments: [makeManual({ id: 'm-1' })] }, { mobile: true });
    await el.updateComplete;

    expect(q(el, '[data-testid="row-has-document"]')).toBeTruthy();
  });

  // Left on the row it was anchored to the free space: against the name on a
  // row with a thumbnail, and out at the quantity stepper on one without.
  it('sits on the line the name owns, whatever else the row carries', async () => {
    const el = await mount({ attachments: [makeManual({ id: 'm-1' })] });
    await el.updateComplete;

    const mark = q(el, '[data-testid="row-has-document"]');
    const line = mark?.parentElement;
    expect(line?.classList.contains('name-line')).toBe(true);
    expect(line?.querySelector('[data-testid="row-name"]')).toBeTruthy();
    // Immediately after the name, so it reads as belonging to it.
    expect(mark?.previousElementSibling?.getAttribute('data-testid')).toBe('row-name');
  });
});

describe('hv-list-row: the day turning over', () => {
  const mounted: HVListRow[] = [];

  async function mountAndTrack(item: Partial<Item>) {
    const el = await mount(item);
    mounted.push(el);
    return el;
  }

  beforeEach(() => {
    // The day clock is module-level, so disconnect earlier rows before installing the fake clock.
    document.body.innerHTML = '';
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 22, 23, 59, 58));
  });

  afterEach(() => {
    while (mounted.length) mounted.pop()?.remove();
    vi.useRealTimers();
  });

  // Row chips re-render when the day turns.
  it('badges an inspection dated tomorrow once tomorrow arrives', async () => {
    const el = await mountAndTrack({ inspection_date: '2026-08-23' });
    expect(q(el, '[data-testid="row-inspection-due"]')).toBe(null);

    vi.advanceTimersByTime(3_000);
    await el.updateComplete;

    expect(q(el, '[data-testid="row-inspection-due"]')).toBeTruthy();
  });

  it('turns a due date that passed overnight overdue', async () => {
    const el = await mountAndTrack({ checked_out: true, due_date: '2026-08-22' });
    expect(q(el, '[data-testid="row-checked-out"]')?.classList.contains('error')).toBe(false);

    vi.advanceTimersByTime(3_000);
    await el.updateComplete;

    expect(q(el, '[data-testid="row-checked-out"]')?.classList.contains('error')).toBe(true);
  });

  it('leaves a disconnected row out of it', async () => {
    const el = await mountAndTrack({ inspection_date: '2026-08-23' });
    el.remove();

    vi.advanceTimersByTime(3_000);
    await el.updateComplete;

    expect(q(el, '[data-testid="row-inspection-due"]')).toBe(null);
  });
});

describe('hv-list-row: the language in force', () => {
  // The row is the card's densest surface and the one every install sees
  // first, so it is where a literal left behind by the extraction shows up.
  it('names the state, the location and the actions in German', async () => {
    setLanguage('de');
    const el = await mount({
      name: 'Bohrmaschine',
      checked_out: true,
      due_date: addDays(-2, Date.parse('2026-07-24T12:00:00Z')),
    });
    expect(q(el, '[data-testid="row-checked-out"]')?.textContent).toContain('Überfällig');
    expect(q(el, '[data-testid="row-secondary"]')?.textContent).toContain('Kein Ort');
    expect(
      rowMenuEntries(makeItem({ checked_out: false })).map((entry) =>
        'label' in entry ? entry.label : 'divider',
      ),
    ).toEqual(['Ausleihen …', 'Bearbeiten', 'divider', 'Gegenstand löschen']);
  });
});

describe('hv-list-row: part of a quantity', () => {
  const out = (id: string, note: string | null = null) => ({ id, quantity: 1, due_date: null, note });

  it('keeps the stepper while some are in, and says how many are out at both widths', async () => {
    for (const mobile of [false, true]) {
      const el = await mount({ quantity: 2, checkouts: [out('a', 'lent to Tom')] }, { mobile });

      expect(q(el, '[data-testid="row-stepper"]'), `mobile=${mobile}`).toBeTruthy();
      expect(q(el, '[data-testid="row-check-in"]'), `mobile=${mobile}`).toBe(null);
      const words = q(el, mobile ? '[data-testid="row-secondary"]' : '[data-testid="row-checked-out"]');
      expect(words?.textContent, `mobile=${mobile}`).toContain('1 of 2 out · lent to Tom');
      el.remove();
    }
  });

  it('asks which came back when nothing is left of several check-outs, anchored to the button', async () => {
    const el = await mount({ quantity: 2, checkouts: [out('a'), out('b')] });
    const button = q<HTMLButtonElement>(el, '[data-testid="row-check-in"]')!;
    expect(button.textContent?.trim()).toBe('Check in…');

    let detail: { anchor?: unknown } = {};
    el.addEventListener('check-in', (e) => {
      detail = (e as CustomEvent).detail;
    });
    button.click();
    expect(detail.anchor).toBeTruthy();
  });
});
