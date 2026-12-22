/** The card shell's own header and menu. `hv-card-shell.*.test.ts` beside it cover what it hosts. */
import { componentCss, makeItem, settle } from '../test.utils';
import { mountShell, openCardMenu } from '../test.card-shell';
import { addDays, toIsoDate } from '../ui/relative-time';

describe('hv-card-shell: header', () => {
  it('shows the configured heading and the live stat badges', async () => {
    const items = [
      makeItem({ id: '1', name: 'AA Batteries', quantity: 2, low_stock_threshold: 8 }),
      makeItem({ id: '2', name: 'Impact Driver', checked_out: true }),
      makeItem({ id: '3', name: 'HDMI Cable' }),
    ];
    const { el, sr } = await mountShell({ items });
    el.heading = 'Inventory';
    await el.updateComplete;

    expect(sr.querySelector('[data-testid="card-title"]')?.textContent).toContain('Inventory');
    expect(sr.querySelector('[data-testid="badge-total"]')?.textContent).toContain('3 items');
    expect(sr.querySelector('[data-testid="badge-low"]')?.textContent).toContain('1 low');
    // "1 out" reads as "1 out of stock", which is the opposite of what it counts.
    expect(sr.querySelector('[data-testid="badge-out"]')?.textContent?.trim()).toBe('1 checked out');
  });

  it('agrees with a one-item inventory', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Lonely Hammer' })] });
    expect(sr.querySelector('[data-testid="badge-total"]')?.textContent?.trim()).toBe('1 item');
  });

  // The config decides which pills are offered; the count still decides whether one shows.
  describe('configurable quick-filter pills', () => {
    const stocked = () => [
      makeItem({ id: '1', name: 'AA Batteries', quantity: 2, low_stock_threshold: 8 }),
      makeItem({ id: '2', name: 'Impact Driver', checked_out: true }),
    ];

    // Which pills a config leaves is pinned in ui/stat-badges.test.ts; the card owns the phone row and the
    // config it hands the full view.

    // On a phone the wrapper takes a row of its own, so a band with nothing
    // allowed in it would be a blank strip under the title.
    it('draws no badge row on a phone when the subset leaves nothing to show', async () => {
      const { el, sr } = await mountShell({ items: stocked(), mobile: true });
      el.quickFilters = ['overdue'];
      await el.updateComplete;

      expect(sr.querySelector('.badges')).toBe(null);
    });

    it('keeps the phone badge row when the subset still has something to show', async () => {
      const { el, sr } = await mountShell({ items: stocked(), mobile: true });
      el.quickFilters = ['low_stock'];
      await el.updateComplete;

      expect(sr.querySelector('[data-testid="badge-low"]')).toBeTruthy();
    });

    it('hands the same list to the full view, so both surfaces agree', async () => {
      const { el, sr } = await mountShell({ items: stocked() });
      el.quickFilters = ['low_stock'];
      await el.updateComplete;

      const full = sr.querySelector('[data-testid="card-full-view"]') as HTMLElement & {
        quickFilters: string[] | null;
      };
      expect(full.quickFilters).toEqual(['low_stock']);
    });
  });

  it('hides a stat badge that would read zero', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    expect(sr.querySelector('[data-testid="badge-low"]')).toBe(null);
    expect(sr.querySelector('[data-testid="badge-out"]')).toBe(null);
    expect(sr.querySelector('[data-testid="badge-overdue"]')).toBe(null);
    expect(sr.querySelector('[data-testid="badge-inspection"]')).toBe(null);
  });

  // A due date that has passed was invisible from the card: the row said
  // "Checked out · due Jul 2" in the same blue as any other date.
  it('counts overdue items in a badge of their own, on any width', async () => {
    const overdue = [
      makeItem({ id: '1', checked_out: true, due_date: '2000-01-01' }),
      makeItem({ id: '2', checked_out: true, due_date: '2999-12-31' }),
    ];
    for (const mobile of [false, true]) {
      const { el, store, sr } = await mountShell({ items: overdue, mobile });
      const badge = sr.querySelector('[data-testid="badge-overdue"]') as HTMLButtonElement;
      expect(badge?.textContent, `mobile=${mobile}`).toContain('1 overdue');

      badge.click();
      await settle(el);
      expect(store.state.value.filters.overdueOnly).toBe(true);
      el.remove();
    }
  });

  // A past `inspection_date` is overdue work, counted over the whole inventory.
  it('counts items due for inspection in a badge of their own, on any width', async () => {
    const items = [
      makeItem({ id: '1', inspection_date: '2000-01-01' }),
      makeItem({ id: '2', checked_out: true, inspection_date: '2000-06-01' }),
      makeItem({ id: '3', inspection_date: '2999-12-31' }),
    ];
    for (const mobile of [false, true]) {
      const { el, store, sr } = await mountShell({ items, mobile });
      const badge = sr.querySelector('[data-testid="badge-inspection"]') as HTMLButtonElement;
      expect(badge?.textContent, `mobile=${mobile}`).toContain('2 to inspect');

      badge.click();
      await settle(el);
      expect(store.state.value.filters.inspectionDueOnly).toBe(true);
      // Pressing it filters server-side, so the list narrows to the two.
      expect(store.state.value.items.map((i) => i.id).sort()).toEqual(['1', '2']);
      el.remove();
    }
  });

  // Due includes today, for the count, the filter and the row badge alike.
  it('counts an inspection due today, and keeps it when the badge filters', async () => {
    const items = [
      makeItem({ id: '1', inspection_date: toIsoDate() }),
      makeItem({ id: '2', inspection_date: addDays(1) }),
    ];
    const { el, store, sr } = await mountShell({ items });

    const badge = sr.querySelector('[data-testid="badge-inspection"]') as HTMLButtonElement;
    expect(badge?.textContent).toContain('1 to inspect');

    badge.click();
    await settle(el);
    expect(store.state.value.items.map((i) => i.id)).toEqual(['1']);
  });

  it('makes the low badge a filter toggle, not just a number', async () => {
    const items = [makeItem({ id: '1', quantity: 0, low_stock_threshold: 5 })];
    const { el, store, sr } = await mountShell({ items });

    (sr.querySelector('[data-testid="badge-low"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.lowStockOnly).toBe(true);

    (sr.querySelector('[data-testid="badge-low"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.lowStockOnly).toBe(false);
  });

  it('sends the checked-out badge to the checked-out filter', async () => {
    const items = [makeItem({ id: '1', checked_out: true })];
    const { el, store, sr } = await mountShell({ items });
    (sr.querySelector('[data-testid="badge-out"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.checkedOutOnly).toBe(true);
  });
});

describe('hv-card-shell: narrow header', () => {
  it('renders no badge row at all when a phone has nothing to badge', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    // Otherwise the empty wrapper still claims a full-width row under the title.
    expect(sr.querySelector('.badges')).toBe(null);
  });

  it('still renders the row when a phone does have something to badge', async () => {
    const { sr } = await mountShell({
      items: [makeItem({ id: '1', quantity: 1, low_stock_threshold: 5 })],
      mobile: true,
    });
    expect(sr.querySelector('.badges')).toBeTruthy();
    expect(sr.querySelector('[data-testid="badge-low"]')).toBeTruthy();
  });

  // The badges get their own row on a phone, room for a third filter toggle.
  it('badges checked-out on a phone too, and wraps if the row runs out', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1', checked_out: true })], mobile: true });
    const badge = sr.querySelector('[data-testid="badge-out"]');
    expect(badge?.textContent?.trim()).toBe('1 checked out');
    // Three badges with large counts will not always make one line of a 320px
    // phone, and an unwrapped row pushes the last one off the side of the card.
    expect(componentCss('hv-card-shell')).toMatch(/:host\(\[mobile\]\) \.badges \{[^}]*flex-wrap: wrap/);
  });

  it('counts a checked-out phone badge as reason enough to draw the row', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1', checked_out: true })], mobile: true });
    expect(sr.querySelector('.badges')).toBeTruthy();
  });
});

describe('hv-card-shell: overflow menu', () => {
  it('collapses the secondary actions behind one trigger', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const menu = sr.querySelector('[data-testid="card-overflow"]') as HTMLElement;
    const trigger = menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement;

    expect(menu.shadowRoot?.querySelector('[data-testid="overflow-menu"]')).toBe(null);
    trigger.click();
    await settle(el);

    const ids = [...(menu.shadowRoot?.querySelectorAll('[data-testid="overflow-item"]') ?? [])].map(
      (b) => (b as HTMLElement).dataset.id,
    );
    expect(ids).toEqual(['select-items', 'organize', 'refresh', 'diagnostics', 'export-all', 'import']);
  });

  // Two meta lines sit one above the other in the same menu, so a lower-cased
  // one reads as a different kind of thing rather than the same kind of list.
  it('capitalizes every word of a meta line', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const menu = await openCardMenu(el, sr);

    const metaOf = (id: string) =>
      menu.shadowRoot?.querySelector(`[data-id="${id}"] .meta`)?.textContent?.trim();
    expect(metaOf('refresh')).toBe('Items · Locations · Stats');
    expect(metaOf('organize')).toBe('Locations · Tags · Categories · Statuses');
  });

  // One capitalisation rule for every hint line in the menu.
  it('opens every segment of every hint line with a capital', async () => {
    const { el, store, sr } = await mountShell({
      items: [makeItem({ id: '1', category: 'Tools' })],
    });
    // A filter is what brings "Export current view" out, so both Data lines
    // are on screen to be checked together.
    store.setFilters({ categories: ['Tools'] });
    await settle(el);
    const menu = await openCardMenu(el, sr);

    const lines = [...(menu.shadowRoot?.querySelectorAll('.meta, .sub') ?? [])].map((n) =>
      (n.textContent ?? '').trim(),
    );
    expect(lines).toContain('All 1 item · All locations');
    expect(lines).toContain('1 filtered item · Keeps location paths');
    for (const line of lines) {
      for (const segment of line.split('·')) {
        // A count opens a line as a numeral, which is the same sentence-free
        // shape as a capital and reads as one beside it.
        expect(segment.trim(), line).toMatch(/^[\p{Lu}\d]/u);
      }
    }
  });

  // Column choices only drive the full view's table — the card list draws a
  // fixed compact row — so the entry belongs where it does something.
  it('offers Columns in the full view but not on the card itself', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const idsOf = async (host: Element | null | undefined) => {
      const menu = host as HTMLElement & { updateComplete: Promise<unknown> };
      (menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement).click();
      await menu.updateComplete;
      const ids = [...(menu.shadowRoot?.querySelectorAll('[data-testid="overflow-item"]') ?? [])].map(
        (b) => (b as HTMLElement).dataset.id,
      );
      expect(ids.length).toBeGreaterThan(0);
      return ids;
    };

    expect(await idsOf(sr.querySelector('[data-testid="card-overflow"]'))).not.toContain('columns');

    const full = sr.querySelector('[data-testid="card-full-view"]') as HTMLElement & { open: boolean };
    full.open = true;
    await settle(el);
    const bar = full.shadowRoot?.querySelector('hv-full-app-bar');
    expect(await idsOf(bar?.shadowRoot?.querySelector('[data-testid="full-overflow"]'))).toContain('columns');
  });

  // Every menu id is answered inside the shell; nothing bubbles to the element above.
  it('answers every menu action itself, letting none escape upward', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const actions: string[] = [];
    el.addEventListener('menu-action', (e) => actions.push((e as CustomEvent).detail.id));

    let refreshed = 0;
    store.refreshAll = async () => {
      refreshed += 1;
    };
    const downloads: string[] = [];
    el.surfaces.download = (filename) => {
      downloads.push(filename);
    };

    const menu = sr.querySelector('[data-testid="card-overflow"]') as HTMLElement;
    const open = () =>
      (menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement).click();
    const pick = (id: string) =>
      (menu.shadowRoot?.querySelector(`[data-id="${id}"]`) as HTMLButtonElement).click();

    open();
    await settle(el);
    pick('refresh');
    await settle(el);
    expect(refreshed).toBe(1);

    open();
    await settle(el);
    pick('import');
    await settle(el);
    expect((sr.querySelector('[data-testid="host-import"]') as HTMLElement & { open: boolean }).open).toBe(
      true,
    );

    open();
    await settle(el);
    pick('export-all');
    await settle(el);
    await settle(el);
    expect(downloads).toHaveLength(1);

    expect(actions).toEqual([]);
  });

  // Unfiltered, the current-view export stays enabled and covers the whole inventory.
  it('offers "Export current view" only while a filter is narrowing the list', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', category: 'Tools' })] });
    const menu = await openCardMenu(el, sr);
    expect(menu.shadowRoot?.querySelector('[data-id="export-view"]')).toBe(null);
    expect(menu.shadowRoot?.querySelector('[data-id="export-all"]')).toBeTruthy();

    store.setFilters({ categories: ['Tools'] });
    await settle(el);
    const entry = menu.shadowRoot?.querySelector('[data-id="export-view"]') as HTMLButtonElement;
    expect(entry).toBeTruthy();
    expect(entry.disabled).toBe(false);
  });
});
