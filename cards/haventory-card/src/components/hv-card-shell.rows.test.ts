/** The list, its footer, and what a row can do to its item. */
import { Store } from '../store/store';
import { makeItem, makeMockHass, mountComponent, q, settle } from '../test.utils';
import { firstRow, loc, mountShell, setShellWidth } from '../test.card-shell';
import type { HVCardShell } from './hv-card-shell';

describe('hv-card-shell: list and footer', () => {
  it('shows skeleton rows before the first list resolves', async () => {
    // Deliberately not `mountStore`: the skeleton is what shows before the
    // first list resolves, so this store must not be initialised.
    const store = new Store(makeMockHass({ items: [] }), { retryBaseMs: 0 });
    setShellWidth();
    const { el } = await mountComponent<HVCardShell>('hv-card-shell', { store });

    const list = q(el, 'hv-list')!;
    expect(list.shadowRoot?.querySelector('[data-testid="list-skeleton"]')).toBeTruthy();
  });

  // The list only reports a scroll ratio; deciding whether that warrants another
  // page is the store's call, and this wiring is the whole of infinite scroll.
  it('hands the list scroll position to the store to page on', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const seen: number[] = [];
    store.list.prefetchIfNeeded = async (ratio: number) => {
      seen.push(ratio);
    };

    (sr.querySelector('hv-list') as HTMLElement).dispatchEvent(
      new CustomEvent('near-end', { detail: { ratio: 0.82 }, bubbles: true, composed: true }),
    );
    await settle(el);

    expect(seen).toEqual([0.82]);
  });

  it('counts loaded rows against the filtered total, and names the noun', async () => {
    const items = Array.from({ length: 60 }, (_, i) => makeItem({ id: `i${i}` }));
    const { sr } = await mountShell({ items });
    expect(sr.querySelector('[data-testid="showing-count"]')?.textContent?.trim()).toBe(
      'Showing 50 of 60 items',
    );
  });

  it('says the total is the matching one only when a filter is on', async () => {
    const items = [makeItem({ id: '1', category: 'Tools' }), makeItem({ id: '2', category: 'Other' })];
    const { el, store, sr } = await mountShell({ items });
    expect(sr.querySelector('[data-testid="showing-count"]')?.textContent?.trim()).toBe('Showing 2 of 2 items');

    store.setFilters({ categories: ['Tools'] });
    await settle(el);
    expect(sr.querySelector('[data-testid="showing-count"]')?.textContent?.trim()).toBe(
      'Showing 1 of 1 matching item',
    );
  });

  it('adjusts quantity from the row stepper', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 5 })] });
    const row = firstRow(sr);

    (row.shadowRoot?.querySelector('[data-testid="row-increment"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items[0]?.quantity).toBe(6);

    (row.shadowRoot?.querySelector('[data-testid="row-decrement"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items[0]?.quantity).toBe(5);
  });

  it('never sends a decrement that would take the quantity below zero', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 0 })] });
    const row = firstRow(sr);

    (row.shadowRoot?.querySelector('[data-testid="row-decrement"]') as HTMLButtonElement).click();
    await settle(el);

    expect(hass.__calls).not.toContain('haventory/item/adjust_quantity');
    expect(store.state.value.errorQueue).toEqual([]);
  });

  it('confirms in-app before deleting, instead of window.confirm', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Wood Glue' })] });
    const row = firstRow(sr);

    (row.shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
    );
    await settle(el);

    const confirm = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(confirm.open).toBe(true);
    expect(confirm.shadowRoot?.textContent).toContain('Wood Glue');

    (confirm.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items).toHaveLength(0);
  });

  it('names the empty state after why the list is empty', async () => {
    const locations = [loc('garage', 'Garage')];
    const { el, store, sr } = await mountShell({ items: [], locations });
    const list = () => sr.querySelector('hv-list') as HTMLElement;
    const kind = () =>
      (list().shadowRoot?.querySelector('[data-testid="empty-state"]') as HTMLElement)?.dataset.kind;

    expect(kind()).toBe('no-items');

    store.setFilters({ q: 'nothing' });
    await settle(el);
    expect(kind()).toBe('no-matches');

    store.setFilters({ ...store.state.value.filters, q: '', locationIds: ['garage'] });
    await settle(el);
    expect(kind()).toBe('empty-location');
  });

  it('says the connection is gone ahead of any filter-derived reason', async () => {
    // What a user actually sees when the socket dies: the outage outranks
    // "nothing matched", because clearing a filter would not bring the list back.
    const { el, store, hass, sr } = await mountShell({ items: [], locations: [] });
    const kind = () =>
      (
        (sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelector(
          '[data-testid="empty-state"]',
        ) as HTMLElement
      )?.dataset.kind;

    store.setFilters({ q: 'nothing' });
    await settle(el);
    expect(kind()).toBe('no-matches');

    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshStats().catch(() => undefined);
    await settle(el);

    expect(store.state.value.degraded.connectionLost).toBe(true);
    expect(kind()).toBe('connection-lost');
  });

  it('offers a retry from the connection-lost state', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [] });
    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshStats().catch(() => undefined);
    await settle(el);

    const list = sr.querySelector('hv-list') as HTMLElement;
    const offer = list.shadowRoot?.querySelector('[data-testid="empty-action"]') as HTMLButtonElement;
    expect(offer).toBeTruthy();

    offer.click();
    await settle(el);

    // The offered recovery is the documented one: re-read everything.
    expect(store.state.value.degraded.connectionLost).toBe(false);
  });

  it('offers a way out of the no-matches state', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    store.setFilters({ q: 'nothing at all' });
    await settle(el);

    const list = sr.querySelector('hv-list') as HTMLElement;
    (list.shadowRoot?.querySelector('[data-id="clear-filters"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.q).toBe('');
  });

  // The empty state's import offer lands on the shared import surface, like the ⋮ menu entry.
  it('opens the import sheet from the untouched-inventory offer', async () => {
    const { el, sr } = await mountShell({ items: [] });
    const handedUp: string[] = [];
    el.addEventListener('menu-action', (e) => handedUp.push((e as CustomEvent).detail.id));

    const list = sr.querySelector('hv-list') as HTMLElement;
    const offer = list.shadowRoot?.querySelector('[data-id="import"]') as HTMLButtonElement;
    expect(offer).toBeTruthy();

    offer.click();
    await settle(el);

    expect((sr.querySelector('[data-testid="host-import"]') as HTMLElement & { open: boolean }).open).toBe(
      true,
    );
    expect(handedUp).toEqual([]);
  });
});

describe('hv-card-shell: check-out with a due date', () => {
  const rowMenu = (sr: ShadowRoot) => {
    const row = firstRow(sr);
    return row.shadowRoot?.querySelector('[data-testid="row-menu"]') as HTMLElement;
  };
  const openRowMenu = async (el: HVCardShell, sr: ShadowRoot) => {
    const menu = rowMenu(sr) as HTMLElement & { updateComplete: Promise<unknown> };
    // The menu lives two shadow roots down; let it render before reaching in.
    await menu.updateComplete;
    (menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement).click();
    await menu.updateComplete;
    await settle(el);
    return menu;
  };
  const popover = (sr: ShadowRoot) =>
    sr.querySelector('[data-testid="card-checkout"]') as HTMLElement & { open: boolean };

  it('offers check-out, edit and delete on a row that is in stock', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const menu = await openRowMenu(el, sr);
    const ids = [...(menu.shadowRoot?.querySelectorAll('[data-testid="overflow-item"]') ?? [])].map(
      (b) => (b as HTMLElement).dataset.id,
    );
    expect(ids).toEqual(['check-out', 'edit', 'delete']);
  });

  it('offers check-in and a due-date entry on a row that is out', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', checked_out: true })] });
    const menu = await openRowMenu(el, sr);
    const items = [...(menu.shadowRoot?.querySelectorAll('[data-testid="overflow-item"]') ?? [])].map(
      (b) => b as HTMLElement,
    );
    expect(items.map((b) => b.dataset.id)).toEqual(['check-in', 'set-due-date', 'delete']);
    expect(items[1]?.textContent).toContain('Set due date');
  });

  it('says "Change due date" when there already is one', async () => {
    const { el, sr } = await mountShell({
      items: [makeItem({ id: '1', checked_out: true, due_date: '2030-01-01' })],
    });
    const menu = await openRowMenu(el, sr);
    const entry = menu.shadowRoot?.querySelector('[data-id="set-due-date"]') as HTMLElement;
    expect(entry.textContent).toContain('Change due date');
  });

  it('checks out through the date step rather than silently with none', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 1 })] });
    const menu = await openRowMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="check-out"]') as HTMLButtonElement).click();
    await settle(el);

    expect(popover(sr).open).toBe(true);
    expect(store.state.value.items[0]?.checked_out).toBe(false);

    (popover(sr).shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.checked_out).toBe(true);
    expect(store.state.value.items[0]?.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('checks in straight from the row menu', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', checked_out: true })] });
    const menu = await openRowMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="check-in"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    expect(store.state.value.items[0]?.checked_out).toBe(false);
  });

  it('sets a due date on an item that is already out', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', checked_out: true })] });
    const menu = await openRowMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="set-due-date"]') as HTMLButtonElement).click();
    await settle(el);

    (popover(sr).shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(store.state.value.items[0]?.checked_out).toBe(true);
  });

  it('deletes from the row menu through the same confirmation', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const menu = await openRowMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="delete"]') as HTMLButtonElement).click();
    await settle(el);

    const confirm = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(confirm.open).toBe(true);
    (confirm.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items).toHaveLength(0);
  });
});

describe('hv-card-shell: part of a quantity', () => {
  const out = (id: string) => ({ id, quantity: 1, due_date: null, note: null });
  const popover = (sr: ShadowRoot) =>
    sr.querySelector('[data-testid="card-checkout"]') as HTMLElement & { open: boolean };
  const inRow = (sr: ShadowRoot, testid: string) =>
    (sr.querySelector('hv-list') as HTMLElement).shadowRoot
      ?.querySelector('hv-list-row')
      ?.shadowRoot?.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement;

  async function pressCheckIn(checkouts: ReturnType<typeof out>[]) {
    const items = [makeItem({ id: '1', quantity: checkouts.length, checkouts })];
    const mounted = await mountShell({ items });
    inRow(mounted.sr, 'row-check-in').click();
    await settle(mounted.el);
    await settle(mounted.el);
    return mounted;
  }

  it('checks in the only check-out straight from the row', async () => {
    const { store, sr } = await pressCheckIn([out('a')]);
    expect(popover(sr)?.open ?? false).toBe(false);
    expect(store.state.value.items[0]?.checked_out).toBe(false);
  });

  it('asks which of several came back, and checks in that one', async () => {
    const { el, store, sr } = await pressCheckIn([out('a'), out('b')]);
    expect(popover(sr).open).toBe(true);
    expect(store.state.value.items[0]?.checkouts).toHaveLength(2);

    const picks = popover(sr).shadowRoot?.querySelectorAll<HTMLButtonElement>('[data-testid="checkin-one"]');
    picks?.[0]?.click();
    await settle(el);
    await settle(el);

    expect(popover(sr)?.open ?? false).toBe(false);
    expect(store.state.value.items[0]?.checkouts.map((c) => c.id)).toEqual(['b']);
  });

  it('checks out the number asked for in the sheet', async () => {
    const items = [makeItem({ id: '1', quantity: 3 })];
    const { el, store, sr } = await mountShell({ items, mobile: true });
    const sheet = () => sr.querySelector('[data-testid="card-detail-sheet"]') as HTMLElement;
    inRow(sr, 'list-row').click();
    await settle(el);
    (sheet().shadowRoot?.querySelector('[data-testid="sheet-check-out"]') as HTMLButtonElement).click();
    await settle(el);

    const step = sheet().shadowRoot?.querySelector('[data-testid="sheet-checkout"]') as HTMLElement;
    const count = step.shadowRoot?.querySelector('[data-testid="checkout-quantity"]') as HTMLInputElement;
    count.value = '2';
    count.dispatchEvent(new Event('input'));
    await settle(el);
    (step.shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.checkouts.map((c) => c.quantity)).toEqual([2]);
  });

  it('stops the stepper at what is out', async () => {
    const items = [makeItem({ id: '1', quantity: 2, checkouts: [out('a')] })];
    const { el, store, sr } = await mountShell({ items });

    inRow(sr, 'row-decrement').click();
    await settle(el);
    await settle(el);
    expect(store.state.value.items[0]?.quantity).toBe(1);
    // All that is left is out, so the stepper gives way to Check in.
    expect(inRow(sr, 'row-stepper')).toBe(null);
    expect(inRow(sr, 'row-check-in')).toBeTruthy();
  });
});
