import { vi } from 'vitest';
import './hv-editor-dates';
import { all, componentCss, makeItem, mountComponent, q, settle } from '../test.utils';
import { formFromItem, newInspectionRow } from '../ui/item-form';
import type { ItemFormModel } from '../ui/item-form';
import { addDays } from '../ui/relative-time';
import type { Item } from '../store/types';
import type { HVEditorDates } from './hv-editor-dates';

/** The element as the editor holds it: each `change` is merged into `.model`. */
async function mount(
  item: Item | null,
  props: Partial<HVEditorDates> = {},
  patch: Partial<ItemFormModel> = {},
) {
  const { el } = await mountComponent<HVEditorDates>('hv-editor-dates', {
    model: { ...formFromItem(item), ...patch },
    ...props,
  });
  const changes: Partial<ItemFormModel>[] = [];
  el.addEventListener('change', (e) => {
    const detail = (e as CustomEvent<Partial<ItemFormModel>>).detail;
    changes.push(detail);
    el.model = { ...el.model, ...detail };
  });
  return { el, changes };
}

async function type(el: HVEditorDates, testid: string, value: string) {
  const input = q(el, `[data-testid="${testid}"]`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await el.updateComplete;
}

type Popover = HTMLElement & { updateComplete: Promise<unknown>; open: boolean };

/** Press Check out and confirm the dialog it opens, with whatever it suggests. */
async function checkOut(el: HVEditorDates) {
  (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
  await el.updateComplete;
  const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
  await popover.updateComplete;
  (popover.shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
  await el.updateComplete;
  return popover;
}

const press = async (el: HVEditorDates, testid: string) => {
  (q(el, `[data-testid="${testid}"]`) as HTMLButtonElement).click();
  await el.updateComplete;
};

/** Open the inspection or reminder section the way a person does. */
const openSection = (el: HVEditorDates, which: 'inspection' | 'reminder') => press(el, `editor-add-${which}`);

const buttons = (el: HVEditorDates) => all(el, '.add-row button').map((b) => b.dataset.testid);

describe('hv-editor-dates', () => {
  it('draws only buttons for an item that uses none of the three', async () => {
    const { el } = await mount(makeItem({ id: '1', quantity: 1 }));

    expect(buttons(el)).toEqual(['editor-checked-out', 'editor-add-inspection', 'editor-add-reminder']);
    expect(all(el, '.add-row button').map((b) => b.textContent?.trim())).toEqual([
      'Check out…',
      'Next inspection',
      'Reminder',
    ]);
    expect(all(el, 'input')).toEqual([]);
    expect(all(el, '.group')).toEqual([]);
  });

  it('opens the sections an item uses, in the fixed order, and leaves the rest as buttons', async () => {
    const captions = (el: HVEditorDates) =>
      all(el, '.group').map((g) => g.querySelector<HTMLElement>('[data-testid$="-caption"]')?.dataset.testid);
    const { el } = await mount(
      makeItem({ id: '1', checked_out: true, due_date: '2099-01-01', reminder_date: '2026-09-01' }),
    );

    expect(captions(el)).toEqual(['editor-checkout-caption', 'editor-reminder-caption']);
    expect((q(el, '[data-testid="editor-due-date"]') as HTMLInputElement).value).toBe('2099-01-01');
    // Nothing is left to check out; there can be further inspections and reminders.
    expect(buttons(el)).toEqual(['editor-add-inspection', 'editor-add-reminder']);

    const inspection = await mount(makeItem({ id: '2', quantity: 1, inspection_date: '2027-03-01' }));
    expect(captions(inspection.el)).toEqual(['editor-inspection-caption']);
    expect(buttons(inspection.el)).toEqual([
      'editor-checked-out',
      'editor-add-inspection',
      'editor-add-reminder',
    ]);
  });

  // Checking out in the editor asks for a due date with quick offsets, at both widths.
  it('asks for a due date through the same dialog the sheet uses', async () => {
    const { el } = await mount(makeItem({ id: '1', name: 'Multimeter', quantity: 1 }));
    const button = q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement;
    expect(button.tagName).toBe('BUTTON');
    // The ellipsis is the card's own mark for "this opens something".
    expect(button.textContent?.trim()).toBe('Check out…');

    button.click();
    await el.updateComplete;
    const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
    await popover.updateComplete;
    expect(popover.open).toBe(true);
    expect(popover.shadowRoot?.querySelector('[data-testid="checkout-title"]')?.textContent).toContain(
      'Check out Multimeter',
    );
    // Nothing is checked out until the dialog is confirmed.
    expect(q(el, '[data-testid="editor-due-date"]')).toBe(null);

    // Confirming writes the form model, not the item — the same button also
    // has to work while creating an item that has no id to check out yet.
    (popover.shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="editor-checked-out"]')).toBe(null);
    expect((q(el, '[data-testid="editor-due-date"]') as HTMLInputElement).value).toBe(addDays(7));
    // The button that opened the dialog is gone, so focus goes to what took its place.
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="editor-due-date"]'));
  });

  it('checks out an item that does not exist yet', async () => {
    const { el } = await mount(null, {}, { name: 'Torque wrench' });
    (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
    await popover.updateComplete;
    expect(popover.shadowRoot?.querySelector('[data-testid="checkout-title"]')?.textContent).toContain(
      'Check out Torque wrench',
    );
  });

  it('takes no due date for an answer', async () => {
    const { el } = await mount(makeItem({ id: '1', quantity: 1 }));
    (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
    await popover.updateComplete;
    (popover.shadowRoot?.querySelector('[data-testid="checkout-no-date"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(q(el, '[data-testid="editor-check-in"]')).toBeTruthy();
    expect((q(el, '[data-testid="editor-due-date"]') as HTMLInputElement).value).toBe('');
  });

  // A section has one way out, in its header, and it clears what the section
  // holds, closes it and hands focus to the button that comes back.
  it('removes each section from its header, clearing it and focusing the button that returns', async () => {
    const { el, changes } = await mount(
      makeItem({
        id: '1',
        quantity: 1,
        checked_out: true,
        due_date: '2099-01-01',
        inspection_date: '2027-03-01',
        reminder_date: '2026-09-01',
        reminder_interval: { unit: 'weeks', count: 2 },
        checkout_note: 'lent to Tom',
        inspection_note: 'DGUV V3',
        reminder_note: 'yearly maintenance',
      }),
    );
    const focused = () => (el.shadowRoot?.activeElement as HTMLElement | null)?.dataset.testid;

    await press(el, 'editor-check-in');
    expect(changes.at(-1)).toEqual({ checkouts: [] });
    expect(q(el, '[data-testid="editor-due-date"]')).toBe(null);
    expect(focused()).toBe('editor-checked-out');

    await press(el, 'editor-inspection-remove');
    expect(changes.at(-1)).toEqual({ inspections: [] });
    expect(q(el, '[data-testid="editor-inspection-date"]')).toBe(null);
    expect(focused()).toBe('editor-add-inspection');

    expect(q(el, '[data-testid="editor-reminder-remove"]')?.getAttribute('aria-label')).toBe('Remove reminder');
    await press(el, 'editor-reminder-remove');
    expect(changes.at(-1)).toEqual({ reminders: [] });
    expect(q(el, '[data-testid="editor-reminder-date"]')).toBe(null);
    expect(focused()).toBe('editor-add-reminder');
    expect(buttons(el)).toEqual(['editor-checked-out', 'editor-add-inspection', 'editor-add-reminder']);
  });

  it('gives each open section a one-line note, and holds the note back until its date is set', async () => {
    const { el, changes } = await mount(
      makeItem({
        id: '1',
        checked_out: true,
        due_date: '2099-01-01',
        inspection_date: '2027-03-01',
        reminder_date: '2026-09-01',
      }),
    );
    const cases = [
      ['checkout', 'checkouts', 'e.g. lent to Tom'],
      ['inspection', 'inspections', 'e.g. DGUV V3'],
      ['reminder', 'reminders', 'e.g. yearly maintenance'],
    ] as const;
    for (const [kind, field, placeholder] of cases) {
      const input = q(el, `[data-testid="editor-${kind}-note"]`) as HTMLInputElement;
      expect(input.getAttribute('maxlength')).toBe('200');
      expect(input.placeholder).toBe(placeholder);
      expect(input.closest('.group')).toBeTruthy();
      await type(el, `editor-${kind}-note`, `${kind} words`);
      expect(changes.at(-1)).toMatchObject({ [field]: [{ id: '1', note: `${kind} words` }] });
    }

    // Without its date the note would be dropped on save, so it cannot be typed.
    await type(el, 'editor-inspection-date', '');
    await type(el, 'editor-reminder-date', '');
    expect((q(el, '[data-testid="editor-inspection-note"]') as HTMLInputElement).disabled).toBe(true);
    expect((q(el, '[data-testid="editor-reminder-note"]') as HTMLInputElement).disabled).toBe(true);
    expect((q(el, '[data-testid="editor-checkout-note"]') as HTMLInputElement).disabled).toBe(false);
  });

  it("writes the dialog's note into the form", async () => {
    const { el, changes } = await mount(makeItem({ id: '1', quantity: 1 }));
    (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
    await popover.updateComplete;
    const note = popover.shadowRoot?.querySelector('[data-testid="checkout-note"]') as HTMLInputElement;
    note.value = ' lent to Tom ';
    note.dispatchEvent(new Event('input'));
    await popover.updateComplete;
    (popover.shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(changes.at(-1)).toMatchObject({
      checkouts: [{ id: null, quantity: 1, dueDate: addDays(7), note: 'lent to Tom' }],
    });
    expect((q(el, '[data-testid="editor-checkout-note"]') as HTMLInputElement).value).toBe('lent to Tom');
  });

  it('adds a row on its button and focuses the date', async () => {
    const { el, changes } = await mount(makeItem({ id: '1', quantity: 1 }));

    await openSection(el, 'inspection');
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="editor-inspection-date"]'));
    await openSection(el, 'reminder');
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="editor-reminder-date"]'));

    expect(changes).toMatchObject([
      { inspections: [{ id: null, date: '' }] },
      { reminders: [{ id: null, date: '', count: null }] },
    ]);
    expect(buttons(el)).toEqual(['editor-checked-out', 'editor-add-inspection', 'editor-add-reminder']);
  });

  it('keeps a section open after its date is emptied, until it is removed', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: '2027-03-01' }));

    await type(el, 'editor-inspection-date', '');
    expect(q(el, '[data-testid="editor-inspection-date"]')).toBeTruthy();
  });

  // Check-out is an action button with the detail sheet's words and icons, not a switch.
  it('offers checking out as an action, in the same words the sheet uses', async () => {
    const { el } = await mount(makeItem({ id: '1', checked_out: true, due_date: '2099-01-01' }));
    expect(q(el, '[data-testid="editor-check-in"]')?.textContent?.trim()).toBe('Check in');
    expect(q(el, '[data-testid="editor-checkout-caption"]')?.textContent?.trim()).toBe('Check out');
  });

  // The due date is half of the checkout — nulled on save without one — while
  // the inspection date is its own fact.
  it('keeps the due date inside the checkout and the inspection date outside it', async () => {
    const { el } = await mount(
      makeItem({ id: '1', checked_out: true, due_date: '2099-01-01', inspection_date: '2027-03-01' }),
    );

    const checkout = q(el, '[data-testid="editor-checkout-caption"]')?.closest('.group');
    expect(checkout).toBeTruthy();
    expect(checkout?.querySelector('[data-testid="editor-check-in"]')).toBeTruthy();
    expect(checkout?.querySelector('[data-testid="editor-due-date"]')).toBeTruthy();
    expect(checkout?.querySelector('[data-testid="editor-inspection-date"]')).toBe(null);

    const inspection = q(el, '[data-testid="editor-inspection-caption"]')?.closest('.group');
    expect(inspection).toBeTruthy();
    expect(inspection).not.toBe(checkout);
    expect(inspection?.querySelector('[data-testid="editor-inspection-date"]')).toBeTruthy();

    // The box has to name itself to the same reader the border speaks to.
    expect(checkout?.getAttribute('aria-labelledby')).toBe(
      q(el, '[data-testid="editor-checkout-caption"]')?.id,
    );
    expect(q(el, '[data-testid="editor-inspection-caption"]')?.getAttribute('for')).toBe(
      q(el, '[data-testid="editor-inspection-date"]')?.id,
    );
  });

  // The field is when the item is next due for inspection, so the caption says
  // that rather than leaving "Inspection date" to be read either way.
  it('captions the inspection field for the date it holds', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: '2027-03-01' }));
    const caption = q(el, '[data-testid="editor-inspection-caption"]')?.textContent?.trim();
    expect(caption).toBe('Next inspection');
  });

  // An interval is known in weeks or months; a date three months out is
  // arithmetic. Same jumps as the check-out popover, since it is one gesture.
  it('offers the same quick offsets the check-out popover does', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: null }));
    await openSection(el, 'inspection');
    expect(all(el, '[data-testid="editor-inspection-offset"]').map((b) => b.dataset.days)).toEqual([
      '7',
      '30',
      '90',
    ]);
    expect(all(el, '[data-testid="editor-inspection-offset"]').map((b) => b.textContent?.trim())).toEqual([
      '+7 days',
      '+30 days',
      '+90 days',
    ]);

    const dateInput = () => q(el, '[data-testid="editor-inspection-date"]') as HTMLInputElement;
    (all(el, '[data-testid="editor-inspection-offset"]')[1] as HTMLButtonElement).click();
    await el.updateComplete;
    expect(dateInput().value).toBe(addDays(30));
    expect(all(el, '[data-testid="editor-inspection-offset"]')[1]?.classList.contains('on')).toBe(true);
  });

  it('takes an interval of your own behind +X days', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: null }));
    await openSection(el, 'inspection');
    expect(q(el, '[data-testid="editor-inspection-custom"]')).toBe(null);

    (q(el, '[data-testid="editor-inspection-offset-custom"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const dateInput = () => q(el, '[data-testid="editor-inspection-date"]') as HTMLInputElement;
    expect(dateInput().value).toBe(addDays(14));

    const input = q(el, '[data-testid="editor-inspection-custom"]')?.querySelector('input') as HTMLInputElement;
    input.value = '180';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(dateInput().value).toBe(addDays(180));
    // No preset can claim the date while the custom field owns it.
    expect(all(el, '[data-testid="editor-inspection-offset"]').some((b) => b.classList.contains('on'))).toBe(
      false,
    );

    // An emptied box means no date yet rather than the last one it wrote.
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(dateInput().value).toBe('');
  });

  // Reopened after a removal, the custom chip is no longer lit.
  it('shuts the +X days row when the section is removed', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: null }));
    await openSection(el, 'inspection');
    (q(el, '[data-testid="editor-inspection-offset-custom"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="editor-inspection-custom"]')).toBeTruthy();

    await press(el, 'editor-inspection-remove');
    await openSection(el, 'inspection');

    expect((q(el, '[data-testid="editor-inspection-date"]') as HTMLInputElement).value).toBe('');
    expect(q(el, '[data-testid="editor-inspection-custom"]')).toBe(null);
    expect(q(el, '[data-testid="editor-inspection-offset-custom"]')?.classList.contains('on')).toBe(false);
  });

  // The open sections are one grid, and the popover and the button row sit
  // below them rather than inside a box.
  it('draws the open sections as one grid with the buttons and the dialog below', async () => {
    const { el } = await mount(
      makeItem({ id: '1', checked_out: true, inspection_date: '2027-03-01', reminder_date: '2026-09-01' }),
    );
    const grid = q(el, '.state') as HTMLElement;

    expect([...grid.children].map((c) => c.className.split(' ').filter(Boolean))).toEqual([
      ['group'],
      ['group'],
      ['group', 'reminder'],
      ['add-row'],
      [],
    ]);
    expect([...(el.shadowRoot?.children ?? [])].filter((c) => c.tagName !== 'STYLE')).toEqual([grid]);

    const sparse = await mount(makeItem({ id: '2', quantity: 1 }));
    expect([...(q(sparse.el, '.state') as HTMLElement).children].map((c) => c.localName)).toEqual([
      'div',
      'hv-checkout-popover',
    ]);
    expect(componentCss('hv-editor-dates')).toMatch(/\.add-row \{[^}]*flex-wrap: wrap/);
  });

  it('stacks the boxes on a phone and gives the dialog the phone flags', async () => {
    const { el } = await mount(makeItem({ id: '1' }), { mobile: true });
    const popover = q(el, '[data-testid="editor-checkout"]') as HTMLElement & {
      inline: boolean;
      touch: boolean;
    };

    expect(el.hasAttribute('mobile')).toBe(true);
    expect(popover.inline).toBe(true);
    expect(popover.touch).toBe(true);
    expect(componentCss('hv-editor-dates')).toMatch(
      /:host\(\[mobile\]\) \.state \{[^}]*grid-template-columns: 1fr/,
    );
  });

  it('hands the dialog how many are left and the name typed so far', async () => {
    const item = makeItem({ id: '1', name: 'Multimeter', quantity: 4 });
    const { el } = await mount(item, {}, { name: '  Fluke  ' });
    const popover = q(el, '[data-testid="editor-checkout"]') as HTMLElement & {
      left: number | null;
      itemName: string;
    };

    expect(popover.left).toBe(4);
    expect(popover.itemName).toBe('Fluke');
  });

  describe('the check-out dialog', () => {
    it('reports whether it is open, and shuts from outside', async () => {
      const { el } = await mount(makeItem({ id: '1', quantity: 1 }));
      expect(el.checkoutOpen).toBe(false);

      (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
      await el.updateComplete;
      expect(el.checkoutOpen).toBe(true);

      el.closeCheckout();
      await el.updateComplete;
      const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
      await popover.updateComplete;
      expect(el.checkoutOpen).toBe(false);
      expect(popover.open).toBe(false);
    });

    it('sends the check-out to the form as a patch, and keeps the event from the host', async () => {
      const { el, changes } = await mount(makeItem({ id: '1', quantity: 1 }));
      const host: string[] = [];
      document.body.addEventListener('check-out', () => host.push('check-out'));

      await checkOut(el);

      expect(changes).toMatchObject([{ checkouts: [{ quantity: 1, dueDate: addDays(7), note: '' }] }]);
      expect(host).toEqual([]);
      expect(el.checkoutOpen).toBe(false);
    });

    it('closes on its own cancel without letting the event out, and changes nothing', async () => {
      const { el, changes } = await mount(makeItem({ id: '1', quantity: 1 }));
      const seen: string[] = [];
      document.body.addEventListener('cancel', () => seen.push('cancel'));

      (q(el, '[data-testid="editor-checked-out"]') as HTMLButtonElement).click();
      await el.updateComplete;
      const popover = q(el, '[data-testid="editor-checkout"]') as Popover;
      await popover.updateComplete;
      popover.dispatchEvent(new CustomEvent('cancel', { bubbles: true, composed: true }));
      await el.updateComplete;

      expect(el.checkoutOpen).toBe(false);
      expect(seen).toEqual([]);
      expect(changes).toEqual([]);
      expect(buttons(el)).toContain('editor-checked-out');
    });
  });

  it('sends the reminder halves as they are typed', async () => {
    const { el, changes } = await mount(makeItem({ id: '1' }));

    await openSection(el, 'reminder');
    await type(el, 'editor-reminder-date', '2026-09-01');
    await type(el, 'editor-reminder-count', '3');
    await type(el, 'editor-reminder-count', '');

    // The first change is the new row.
    expect(changes.slice(1)).toMatchObject([
      { reminders: [{ date: '2026-09-01', count: null }] },
      { reminders: [{ count: 3 }] },
      { reminders: [{ count: null }] },
    ]);
  });
});

describe('hv-editor-dates: reminders', () => {
  const count = (el: HVEditorDates) => q(el, '[data-testid="editor-reminder-count"]') as HTMLInputElement;
  const unit = (el: HVEditorDates) => q(el, '[data-testid="editor-reminder-unit"]') as HTMLSelectElement;

  it('prefills a stored recurring reminder', async () => {
    const { el } = await mount(
      makeItem({
        id: '1',
        reminder_date: '2026-09-01',
        reminder_interval: { unit: 'months', count: 3 },
      }),
    );

    expect((q(el, '[data-testid="editor-reminder-date"]') as HTMLInputElement).value).toBe('2026-09-01');
    expect(count(el).value).toBe('3');
    expect(unit(el).value).toBe('months');
  });

  it('leaves the repeat blank and dead until a date is picked', async () => {
    const { el } = await mount(makeItem({ id: '1' }));
    await openSection(el, 'reminder');
    expect(count(el).value).toBe('');
    expect(count(el).disabled).toBe(true);
    expect(unit(el).disabled).toBe(true);
    // A tooltip alone never reaches a phone, so the reason is on the page too.
    expect(q(el, '[data-testid="editor-reminder-hint"]')).toBeTruthy();

    await type(el, 'editor-reminder-date', '2026-09-01');
    expect(count(el).disabled).toBe(false);
    expect(unit(el).disabled).toBe(false);
    expect(q(el, '[data-testid="editor-reminder-hint"]')).toBe(null);
  });

  // Dead or live, the unit draws the same chevron as the editor's other selects,
  // and the grid column the select used to take is now the wrapper's.
  it('draws its own chevron on the unit, enabled or not', async () => {
    const { el } = await mount(makeItem({ id: '1' }));
    await openSection(el, 'reminder');
    const chevron = () =>
      unit(el).parentElement?.querySelector(':scope > .chevron > svg[data-icon="chevronDown"]');

    expect(unit(el).disabled).toBe(true);
    expect(unit(el).parentElement?.classList.contains('hv-select')).toBe(true);
    expect(unit(el).parentElement?.parentElement?.classList.contains('repeat')).toBe(true);
    expect(chevron()).toBeTruthy();

    await type(el, 'editor-reminder-date', '2026-09-01');
    expect(unit(el).disabled).toBe(false);
    expect(chevron()).toBeTruthy();
  });
});

// The quick offsets are worked out from today, so a form left open overnight
// has to move them.
describe('hv-editor-dates: the day turning over', () => {
  beforeEach(() => {
    // The day clock is module-level, so disconnect earlier elements before installing the fake clock.
    document.body.innerHTML = '';
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 22, 23, 59, 58));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const dates = (el: HVEditorDates) =>
    all(el, '[data-testid="editor-inspection-offset"]').map((b) => b.classList.contains('on'));

  it('moves the preset that matches the date once the day has passed', async () => {
    const { el } = await mount(null, {}, { inspections: [{ ...newInspectionRow(), date: addDays(7) }] });
    expect(dates(el)).toEqual([true, false, false]);

    vi.advanceTimersByTime(3_000);
    await settle(el);

    expect(dates(el)).toEqual([false, false, false]);
  });

  it('leaves a disconnected element out of it', async () => {
    const { el } = await mount(null, {}, { inspections: [{ ...newInspectionRow(), date: addDays(7) }] });
    el.remove();

    vi.advanceTimersByTime(3_000);
    await settle(el);

    expect(dates(el)).toEqual([true, false, false]);
  });
});

describe('hv-editor-dates: several entries', () => {
  const rows = (el: HVEditorDates, testid: string) => all<HTMLInputElement>(el, `[data-testid="${testid}"]`);
  const out = (id: string, quantity: number) => ({ id, quantity, due_date: null, note: null });
  const active = (el: HVEditorDates) => el.shadowRoot?.activeElement;

  it('adds further rows, focuses the new one and removes the one asked for', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: '2027-01-01' }));

    await openSection(el, 'inspection');
    expect(rows(el, 'editor-inspection-date').map((i) => i.value)).toEqual(['2027-01-01', '']);
    expect(active(el)).toBe(rows(el, 'editor-inspection-date')[1]);

    (rows(el, 'editor-inspection-remove')[0] as unknown as HTMLButtonElement).click();
    await el.updateComplete;
    expect(rows(el, 'editor-inspection-date').map((i) => i.value)).toEqual(['']);
    expect(active(el)).toBe(q(el, '[data-testid="editor-add-inspection"]'));
  });

  it('checks out again while some are left, and no more once all are out', async () => {
    const { el } = await mount(makeItem({ id: '1', quantity: 3, checkouts: [out('a', 1)] }));
    await checkOut(el);
    expect(rows(el, 'editor-checkout-quantity').map((i) => i.value)).toEqual(['1', '1']);
    expect(buttons(el)).toContain('editor-checked-out');

    await type(el, 'editor-checkout-quantity', '2');
    expect(buttons(el)).not.toContain('editor-checked-out');
  });

  it.each([
    ['one of one', 1, 1, false],
    ['one of several', 3, 1, true],
    ['a stored two of one', 1, 2, true],
  ])('asks how many only where it matters: %s', async (_name, quantity, out_, shown) => {
    const { el } = await mount(makeItem({ quantity, checkouts: [out('a', out_)] }));
    expect(q(el, '[data-testid="editor-checkout-quantity"]') !== null).toBe(shown);
  });

  it('takes the add button away at the cap', async () => {
    const dates = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, date: '2099-01-01', note: null }));
    const { el } = await mount(
      makeItem({
        quantity: 30,
        checkouts: Array.from({ length: 20 }, (_, i) => out(`${i}`, 1)),
        inspections: dates,
        reminders: dates.map((d) => ({ ...d, anchor: d.date, interval: null })),
      }),
    );
    expect(q(el, '.add-row')).toBe(null);
  });

  it('shows the problems it is handed inside their rows', async () => {
    const item = makeItem({
      quantity: 3,
      checkouts: [out('a', 1)],
      inspection_date: '2099-01-01',
      reminder_date: '2099-01-01',
    });
    const { el } = await mount(item, {
      errors: [
        { field: 'checkout:a', message: 'bad count' },
        { field: 'due:a', message: 'bad due date' },
        { field: `inspection:${item.id}`, message: 'bad inspection' },
        { field: `reminder:${item.id}`, message: 'bad repeat' },
        { field: 'checkouts', message: 'too many out' },
      ],
    });
    const shown = all(el, '[data-testid="editor-dates-error"]');
    expect(shown.map((e) => e.textContent)).toEqual([
      'bad count',
      'bad due date',
      'too many out',
      'bad inspection',
      'bad repeat',
    ]);
    expect(shown[0]?.closest('.group')).toBeTruthy();
  });
});
