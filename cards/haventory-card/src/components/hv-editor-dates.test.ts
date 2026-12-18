import { vi } from 'vitest';
import './hv-editor-dates';
import { all, componentCss, makeItem, mountComponent, q, settle } from '../test.utils';
import { formFromItem } from '../ui/item-form';
import type { ItemFormModel } from '../ui/item-form';
import { addDays } from '../ui/relative-time';
import type { Item } from '../store/types';
import type { HVEditorDates } from './hv-editor-dates';

/**
 * The element as the editor holds it: every `change` is merged back into
 * `.model`, which is what the dates and the dialog read.
 */
async function mount(
  item: Item | null,
  props: Partial<HVEditorDates> = {},
  patch: Partial<ItemFormModel> = {},
) {
  const { el } = await mountComponent<HVEditorDates>('hv-editor-dates', {
    item,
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
    const { el } = await mount(makeItem({ id: '1' }));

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
    const { el } = await mount(
      makeItem({ id: '1', checked_out: true, due_date: '2099-01-01', reminder_date: '2026-09-01' }),
    );

    expect(all(el, '.group').map((g) => g.getAttribute('aria-labelledby'))).toEqual([
      'editor-checkout-caption',
      'editor-reminder-caption',
    ]);
    expect((q(el, '[data-testid="editor-due-date"]') as HTMLInputElement).value).toBe('2099-01-01');
    expect(buttons(el)).toEqual(['editor-add-inspection']);

    const inspection = await mount(makeItem({ id: '2', inspection_date: '2027-03-01' }));
    expect(all(inspection.el, '.group')).toHaveLength(1);
    expect(q(inspection.el, '[data-testid="editor-inspection-date"]')).toBeTruthy();
    expect(buttons(inspection.el)).toEqual(['editor-checked-out', 'editor-add-reminder']);

    const all3 = await mount(
      makeItem({
        id: '3',
        checked_out: true,
        inspection_date: '2027-03-01',
        reminder_date: '2026-09-01',
      }),
    );
    expect(q(all3.el, '.add-row')).toBe(null);
  });

  // The mobile sheet has asked for a due date, with quick offsets and a way to
  // decline one, since the revamp. The editor flipped a flag and left you to
  // find the date field yourself. Same component, both widths.
  it('asks for a due date through the same dialog the sheet uses', async () => {
    const { el } = await mount(makeItem({ id: '1', name: 'Multimeter', checked_out: false }));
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
    const { el } = await mount(makeItem({ id: '1' }));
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
    expect(changes.at(-1)).toEqual({ checkedOut: false, dueDate: '', checkoutNote: '' });
    expect(q(el, '[data-testid="editor-due-date"]')).toBe(null);
    expect(focused()).toBe('editor-checked-out');

    await press(el, 'editor-inspection-remove');
    expect(changes.at(-1)).toEqual({ inspectionDate: '', inspectionNote: '' });
    expect(q(el, '[data-testid="editor-inspection-date"]')).toBe(null);
    expect(focused()).toBe('editor-add-inspection');

    expect(q(el, '[data-testid="editor-reminder-remove"]')?.getAttribute('aria-label')).toBe('Remove reminder');
    await press(el, 'editor-reminder-remove');
    expect(changes.at(-1)).toEqual({
      reminderDate: '',
      reminderCount: null,
      reminderUnit: 'months',
      reminderNote: '',
    });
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
      ['checkout', 'checkoutNote', 'e.g. lent to Tom'],
      ['inspection', 'inspectionNote', 'e.g. DGUV V3'],
      ['reminder', 'reminderNote', 'e.g. yearly maintenance'],
    ] as const;
    for (const [kind, field, placeholder] of cases) {
      const input = q(el, `[data-testid="editor-${kind}-note"]`) as HTMLInputElement;
      expect(input.getAttribute('maxlength')).toBe('200');
      expect(input.placeholder).toBe(placeholder);
      expect(input.closest('.group')).toBeTruthy();
      await type(el, `editor-${kind}-note`, `${kind} words`);
      expect(changes.at(-1)).toEqual({ [field]: `${kind} words` });
    }

    // Without its date the note would be dropped on save, so it cannot be typed.
    await type(el, 'editor-inspection-date', '');
    await type(el, 'editor-reminder-date', '');
    expect((q(el, '[data-testid="editor-inspection-note"]') as HTMLInputElement).disabled).toBe(true);
    expect((q(el, '[data-testid="editor-reminder-note"]') as HTMLInputElement).disabled).toBe(true);
    expect((q(el, '[data-testid="editor-checkout-note"]') as HTMLInputElement).disabled).toBe(false);
  });

  it("writes the dialog's note into the form", async () => {
    const { el, changes } = await mount(makeItem({ id: '1' }));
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

    expect(changes.at(-1)).toEqual({ checkedOut: true, dueDate: addDays(7), checkoutNote: 'lent to Tom' });
    expect((q(el, '[data-testid="editor-checkout-note"]') as HTMLInputElement).value).toBe('lent to Tom');
  });

  it('opens a section on its button and focuses the date', async () => {
    const { el, changes } = await mount(makeItem({ id: '1' }));

    await openSection(el, 'inspection');
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="editor-inspection-date"]'));
    expect(buttons(el)).toEqual(['editor-checked-out', 'editor-add-reminder']);

    await openSection(el, 'reminder');
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="editor-reminder-date"]'));
    // Opening is the editor's own state: the form hears nothing.
    expect(changes).toEqual([]);
  });

  // The model says "in use" only while a date is set, so a section that
  // followed it would close when the native input is emptied.
  it('keeps a section open after its date is emptied, until it is removed', async () => {
    const { el } = await mount(makeItem({ id: '1', inspection_date: '2027-03-01' }));

    await type(el, 'editor-inspection-date', '');
    expect(q(el, '[data-testid="editor-inspection-date"]')).toBeTruthy();
    expect(buttons(el)).not.toContain('editor-add-inspection');
  });

  // A switch says "this is a property, set it either way". Checking something
  // out is an act, and the detail sheet has always said so — same words, same
  // icons, so the two surfaces cannot teach different things.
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
    expect(checkout?.getAttribute('aria-labelledby')).toBe('editor-checkout-caption');
    expect(q(el, '[data-testid="editor-inspection-caption"]')?.getAttribute('for')).toBe('editor-inspection');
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

  // The custom row is open because an interval of somebody's own is in force.
  // Reopened after a removal, its chip would still be lit as the one that set
  // the date, which is the state the presets are never left in.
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
      [],
    ]);
    expect([...(el.shadowRoot?.children ?? [])].filter((c) => c.tagName !== 'STYLE')).toEqual([grid]);

    const sparse = await mount(makeItem({ id: '2' }));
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

  it('hands the dialog the item and the name typed so far', async () => {
    const item = makeItem({ id: '1', name: 'Multimeter' });
    const { el } = await mount(item, {}, { name: '  Fluke  ' });
    const popover = q(el, '[data-testid="editor-checkout"]') as HTMLElement & {
      item: Item | null;
      itemName: string;
    };

    expect(popover.item).toBe(item);
    expect(popover.itemName).toBe('Fluke');
  });

  describe('the check-out dialog', () => {
    it('reports whether it is open, and shuts from outside', async () => {
      const { el } = await mount(makeItem({ id: '1' }));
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
      const { el, changes } = await mount(makeItem({ id: '1' }));
      const host: string[] = [];
      document.body.addEventListener('check-out', () => host.push('check-out'));

      await checkOut(el);

      expect(changes).toEqual([{ checkedOut: true, dueDate: addDays(7), checkoutNote: '' }]);
      expect(host).toEqual([]);
      expect(el.checkoutOpen).toBe(false);
    });

    it('closes on its own cancel without letting the event out, and changes nothing', async () => {
      const { el, changes } = await mount(makeItem({ id: '1' }));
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

    expect(changes).toEqual([{ reminderDate: '2026-09-01' }, { reminderCount: 3 }, { reminderCount: null }]);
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
    // The clock is module-level and arms on its first subscriber, so every
    // element this file mounted earlier has to be disconnected before the fake
    // clock is installed.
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
    const { el } = await mount(null, {}, { inspectionDate: addDays(7) });
    expect(dates(el)).toEqual([true, false, false]);

    vi.advanceTimersByTime(3_000);
    await settle(el);

    expect(dates(el)).toEqual([false, false, false]);
  });

  it('leaves a disconnected element out of it', async () => {
    const { el } = await mount(null, {}, { inspectionDate: addDays(7) });
    el.remove();

    vi.advanceTimersByTime(3_000);
    await settle(el);

    expect(dates(el)).toEqual([true, false, false]);
  });
});
