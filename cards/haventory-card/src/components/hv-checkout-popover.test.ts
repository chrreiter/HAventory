import './hv-checkout-popover';
import { all, makeItem, mountComponent, q, settle } from '../test.utils';
import { addDays, formatDate } from '../ui/relative-time';
import type { HVCheckoutPopover } from './hv-checkout-popover';
import type { Item } from '../store/types';

async function mount(item: Partial<Item> = {}, props: Partial<HVCheckoutPopover> = {}) {
  const { el } = await mountComponent<HVCheckoutPopover>('hv-checkout-popover', {
    item: makeItem(item),
    open: true,
    ...props,
  });
  return el;
}

describe('hv-checkout-popover: check-out', () => {
  it('renders nothing without an item or when closed', async () => {
    expect(q(await mount({}, { open: false }), '[data-testid="checkout-popover"]')).toBe(null);
    const noItem = await mount();
    noItem.item = null;
    await noItem.updateComplete;
    expect(q(noItem, '[data-testid="checkout-popover"]')).toBe(null);
  });

  it('names the item and says the date is optional', async () => {
    const el = await mount({ name: 'Multimeter' });
    expect(q(el, '[data-testid="checkout-title"]')?.textContent).toContain('Check out Multimeter');
    expect(el.shadowRoot?.textContent).toContain('A due date is optional');
  });

  it('suggests +7 days by default', async () => {
    const el = await mount();
    const selected = all(el, '[data-testid="checkout-offset"]').find((b) => b.classList.contains('on'));
    expect(selected?.dataset.days).toBe('7');
    expect(q(el, '[data-testid="checkout-date-label"]')?.textContent).toBe(formatDate(addDays(7)));
  });

  // A week, a month, a quarter — the round spans a household names, with +1 day
  // left out as shorter than most borrowings ever are.
  it('offers the other offsets and switches between them', async () => {
    const el = await mount();
    expect(all(el, '[data-testid="checkout-offset"]').map((b) => b.dataset.days)).toEqual(['7', '30', '90']);
    expect(all(el, '[data-testid="checkout-offset"]').map((b) => b.textContent?.trim())).toEqual([
      '+7 days',
      '+30 days',
      '+90 days',
    ]);

    (all(el, '[data-testid="checkout-offset"]')[2] as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="checkout-date-label"]')?.textContent).toBe(formatDate(addDays(90)));
  });

  it('takes a wait time of your own, and hands the date back to a preset', async () => {
    const el = await mount();
    expect(q(el, '[data-testid="checkout-custom"]')).toBe(null);

    (q(el, '[data-testid="checkout-offset-custom"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="checkout-date-label"]')?.textContent).toBe(formatDate(addDays(14)));

    const input = q(el, '[data-testid="checkout-custom"]')?.querySelector('input') as HTMLInputElement;
    input.value = '45';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(q(el, '[data-testid="checkout-date-label"]')?.textContent).toBe(formatDate(addDays(45)));
    // No preset can claim the date while the custom field owns it.
    expect(all(el, '[data-testid="checkout-offset"]').some((b) => b.classList.contains('on'))).toBe(false);

    // An emptied box is "no date yet", not a stale one left behind.
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    const confirm = q(el, '[data-testid="checkout-confirm"]') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    // The shared button is what draws it as one that does nothing.
    expect(confirm.classList.contains('hv-pill')).toBe(true);

    (all(el, '[data-testid="checkout-offset"]')[0] as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="checkout-custom"]')).toBe(null);
    expect(q(el, '[data-testid="checkout-date-label"]')?.textContent).toBe(formatDate(addDays(7)));
  });

  it('starts a date change from the existing due date, and a further check-out from +7 days', async () => {
    const out = { quantity: 2, checkouts: [{ id: 'a', quantity: 1, due_date: '2030-01-15', note: null }] };
    const label = (el: HVCheckoutPopover) => q(el, '[data-testid="checkout-date-label"]')?.textContent;

    expect(label(await mount(out, { mode: 'set-due-date' }))).toBe('Jan 15, 2030');
    expect(label(await mount(out))).toBe(formatDate(addDays(7)));
  });

  it('checks out with the chosen date', async () => {
    const el = await mount({ id: 'item-1' });
    let detail: { itemId?: string; dueDate?: string | null } = {};
    el.addEventListener('check-out', (e) => {
      detail = (e as CustomEvent).detail;
    });

    (q(el, '[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    expect(detail.itemId).toBe('item-1');
    expect(detail.dueDate).toBe(addDays(7));
    expect(el.open).toBe(false);
  });

  it('keeps "no due date" as a real path, not a cancel', async () => {
    const el = await mount({ id: 'item-1' });
    let detail: { dueDate?: string | null } = {};
    let cancels = 0;
    el.addEventListener('check-out', (e) => {
      detail = (e as CustomEvent).detail;
    });
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    (q(el, '[data-testid="checkout-no-date"]') as HTMLButtonElement).click();
    expect(detail.dueDate).toBe(null);
    expect(cancels).toBe(0);
  });

  // The note is typed at the moment of lending, so it rides on either way out.
  it('hands the trimmed note back with the check-out, and none when it is empty', async () => {
    const el = await mount({ id: 'item-1' });
    const details: { note?: string }[] = [];
    el.addEventListener('check-out', (e) => details.push((e as CustomEvent).detail));
    const note = q(el, '[data-testid="checkout-note"]') as HTMLInputElement;
    expect(note.getAttribute('maxlength')).toBe('200');
    expect(note.placeholder).toBe('e.g. lent to Tom');

    note.value = '  lent to Tom ';
    note.dispatchEvent(new Event('input'));
    await el.updateComplete;
    (q(el, '[data-testid="checkout-no-date"]') as HTMLButtonElement).click();
    expect(details[0]).toEqual({ itemId: 'item-1', dueDate: null, note: 'lent to Tom' });

    // Reopened, the field starts empty; a blank note is left off.
    el.open = false;
    await el.updateComplete;
    el.open = true;
    await el.updateComplete;
    expect((q(el, '[data-testid="checkout-note"]') as HTMLInputElement).value).toBe('');
    (q(el, '[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    expect(details[1]).toEqual({ itemId: 'item-1', dueDate: addDays(7) });
  });

  it('accepts a hand-typed date', async () => {
    const el = await mount({ id: 'item-1' });
    let detail: { dueDate?: string | null } = {};
    el.addEventListener('check-out', (e) => {
      detail = (e as CustomEvent).detail;
    });

    const input = q(el, '[data-testid="checkout-date"]')?.querySelector('input') as HTMLInputElement;
    const confirm = q(el, '[data-testid="checkout-confirm"]') as HTMLButtonElement;
    const type = async (date: string) => {
      input.value = date;
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;
    };
    // "26" typed as the year.
    await type('0026-03-04');
    expect(confirm.disabled).toBe(true);

    await type('2030-03-04');
    confirm.click();
    expect(detail.dueDate).toBe('2030-03-04');
  });

  it('cancels from the button, the scrim and Escape', async () => {
    for (const trigger of ['button', 'scrim', 'escape'] as const) {
      const el = await mount();
      let cancels = 0;
      el.addEventListener('cancel', () => {
        cancels += 1;
      });

      if (trigger === 'button') (q(el, '[data-testid="checkout-cancel"]') as HTMLButtonElement).click();
      else if (trigger === 'scrim') (q(el, '.scrim') as HTMLElement).click();
      else
        (q(el, '[data-testid="checkout-popover"]') as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );

      expect(cancels, trigger).toBe(1);
      el.remove();
    }
  });
});

describe('hv-checkout-popover: setting a due date on an item already out', () => {
  it('changes the wording and the event', async () => {
    const el = await mount({ id: 'item-1', checked_out: true }, { mode: 'set-due-date' });
    let detail: { dueDate?: string | null } = {};
    el.addEventListener('set-due-date', (e) => {
      detail = (e as CustomEvent).detail;
    });

    expect(q(el, '[data-testid="checkout-title"]')?.textContent).toContain('Set a due date');
    expect(q(el, '[data-testid="checkout-no-date"]')?.textContent).toContain('Clear due date');
    // The note belongs to the check-out, which is already made.
    expect(q(el, '[data-testid="checkout-note"]')).toBe(null);

    (q(el, '[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    expect(detail.dueDate).toBe(addDays(7));
  });
});

describe('hv-checkout-popover: placement', () => {
  it('anchors under the control that opened it on desktop', async () => {
    const anchor = { left: 120, bottom: 240, top: 210, right: 160, width: 40, height: 30 } as DOMRect;
    const el = await mount({}, { anchor });
    const style = (q(el, '[data-testid="checkout-popover"]') as HTMLElement).getAttribute('style') ?? '';
    expect(style).toContain('top: 246px');
    expect(style).toContain('left: 120px');
  });

  // The popover flips above its anchor when it would run off the bottom.
  it('hangs above the control when there is no room under it', async () => {
    const anchor = { left: 200, top: window.innerHeight - 60, bottom: window.innerHeight - 20 } as DOMRect;
    const el = await mount({}, { anchor });
    const style = (q(el, '[data-testid="checkout-popover"]') as HTMLElement).getAttribute('style') ?? '';
    expect(style).toContain(`bottom: ${66}px`);
    expect(style).not.toMatch(/top: \d+px/);
  });

  it('is never taller than the room on its side', async () => {
    const top = window.innerHeight - 330;
    const el = await mount({}, { anchor: { left: 200, top, bottom: top + 30 } as DOMRect });
    const style = (q(el, '[data-testid="checkout-popover"]') as HTMLElement).getAttribute('style') ?? '';
    expect(style).toContain(`max-height: ${top - 14}px`);
  });

  it('keeps itself on screen near the right edge', async () => {
    const anchor = { left: window.innerWidth - 20, bottom: 100 } as DOMRect;
    const el = await mount({}, { anchor });
    const style = (q(el, '[data-testid="checkout-popover"]') as HTMLElement).getAttribute('style') ?? '';
    const left = Number(/left: (-?\d+)px/.exec(style)?.[1]);
    expect(left).toBeLessThanOrEqual(window.innerWidth - 300 - 8);
    expect(left).toBeGreaterThanOrEqual(8);
  });

  it('drops the scrim and fills the width when it is an inline step', async () => {
    const el = await mount({}, { inline: true });
    expect(q(el, '.scrim')).toBe(null);
    expect(q(el, '[data-testid="checkout-popover"]')?.getAttribute('style')).toBe('');
  });

  // Opened from a button at the bottom of a phone's sheet, only its heading
  // would show. jsdom implements no `scrollIntoView`, so the call is what is pinned.
  it('scrolls itself into view when it opens as an inline step, and only then', async () => {
    const scrolled = vi.fn();
    const proto = Element.prototype as { scrollIntoView?: unknown };
    proto.scrollIntoView = scrolled;
    try {
      await mount({}, { anchor: { left: 120, bottom: 240 } as DOMRect });
      expect(scrolled).not.toHaveBeenCalled();
      const el = await mount({}, { inline: true });
      expect(scrolled).toHaveBeenCalledTimes(1);
      const note = q(el, '[data-testid="checkout-note"]') as HTMLInputElement;
      note.value = 'lent to Tom';
      note.dispatchEvent(new Event('input'));
      await settle(el);
      expect(scrolled).toHaveBeenCalledTimes(1);
    } finally {
      delete proto.scrollIntoView;
    }
  });

  // Unanchored it is a centred dialog, so its scrim dims.
  it('dims the page only when it has no control to hang from', async () => {
    const anchored = await mount({}, { anchor: { left: 120, bottom: 240 } as DOMRect });
    expect(q(anchored, '.scrim')?.classList.contains('dim')).toBe(false);

    const centred = await mount({}, { anchor: null });
    expect(q(centred, '.scrim')?.classList.contains('dim')).toBe(true);
    expect((q(centred, '[data-testid="checkout-popover"]') as HTMLElement).getAttribute('style')).toContain(
      'left: 50%',
    );
  });
});

describe('hv-checkout-popover: where it draws and how big it is are separate asks', () => {
  it('keeps the scrim and its own placement when only the sizes grow', async () => {
    const el = await mount({}, { touch: true });
    expect(q(el, '.scrim')?.classList.contains('dim')).toBe(true);
    expect(q(el, '[data-testid="checkout-popover"]')?.getAttribute('style')).toContain('left: 50%');
  });

  // In the stacked layout the spacer is dropped, or it leaves an empty grid row.
  it('stacks the actions and drops the spacer with the sizes, not with the step', async () => {
    const el = await mount({}, { touch: true });
    expect(q(el, '.actions .spacer')).toBe(null);
    expect(q(await mount({}, { inline: true }), '.actions .spacer')).not.toBe(null);
  });
});

describe('hv-checkout-popover: how many', () => {
  const button = (el: HVCheckoutPopover, testid: string) =>
    q<HTMLButtonElement>(el, `[data-testid="${testid}"]`)!;
  const box = (el: HVCheckoutPopover) => q<HTMLInputElement>(el, '[data-testid="checkout-quantity"]')!;
  const detailsOf = (el: HVCheckoutPopover, name: string) => {
    const seen: Record<string, unknown>[] = [];
    el.addEventListener(name, (e) => seen.push((e as CustomEvent).detail));
    return seen;
  };
  async function press(el: HVCheckoutPopover, testid: string) {
    button(el, testid).click();
    await el.updateComplete;
  }
  async function typeCount(el: HVCheckoutPopover, value: string) {
    box(el).value = value;
    box(el).dispatchEvent(new Event('input'));
    await el.updateComplete;
  }

  it('is not asked with one left', async () => {
    const el = await mount({ quantity: 1 });
    const seen = detailsOf(el, 'check-out');
    expect(box(el)).toBe(null);
    // With no number above it, the date needs no label of its own.
    expect(all(el, '.hv-label').map((l) => l.textContent?.trim())).not.toContain('Due date');
    await press(el, 'checkout-confirm');
    expect(seen[0]).not.toHaveProperty('quantity');
  });

  it('starts at one, steps, takes all that is left and sends the number', async () => {
    const el = await mount({ quantity: 5, checkouts: [{ id: 'a', quantity: 1, due_date: null, note: null }] });
    const seen = detailsOf(el, 'check-out');
    expect(box(el).value).toBe('1');
    expect(all(el, '.hv-label').map((l) => l.textContent?.trim())).toContain('Due date');
    expect(button(el, 'checkout-fewer').disabled).toBe(true);
    expect(q(el, '[data-testid="checkout-left"]')?.textContent).toBe('of 4');

    await press(el, 'checkout-more');
    expect(box(el).value).toBe('2');
    await press(el, 'checkout-all');
    expect(box(el).value).toBe('4');
    expect(button(el, 'checkout-more').disabled).toBe(true);
    await press(el, 'checkout-fewer');
    await press(el, 'checkout-no-date');
    expect(seen).toMatchObject([{ quantity: 3, dueDate: null }]);
  });

  it.each(['', '0', '1.5', '5'])('offers no way to check out "%s" of four', async (typed) => {
    const el = await mount({ quantity: 4 });
    await typeCount(el, typed);
    expect(button(el, 'checkout-confirm').disabled).toBe(true);
    expect(button(el, 'checkout-no-date').disabled).toBe(true);
  });

  it('lists several check-outs to pick from, one or all', async () => {
    const item = {
      id: 'i1',
      name: 'Ladder',
      quantity: 3,
      checkouts: [
        { id: 'a', quantity: 1, due_date: null, note: 'Tom' },
        { id: 'b', quantity: 2, due_date: null, note: 'Ann' },
      ],
    };
    const one = await mount(item, { mode: 'check-in' });
    const seenOne = detailsOf(one, 'check-in');
    expect(q(one, '[data-testid="checkout-title"]')?.textContent).toBe('Check in Ladder');
    expect(all(one, '[data-testid="checkin-entry"] .what').map((e) => e.textContent)).toEqual([
      '1 out · Tom',
      '2 out · Ann',
    ]);
    (all(one, '[data-testid="checkin-one"]')[1] as HTMLButtonElement).click();
    expect(seenOne).toEqual([{ itemId: 'i1', checkoutId: 'b' }]);
    expect(one.open).toBe(false);

    const every = await mount(item, { mode: 'check-in' });
    const seenAll = detailsOf(every, 'check-in');
    await press(every, 'checkin-all');
    expect(seenAll).toEqual([{ itemId: 'i1' }]);
  });
});
