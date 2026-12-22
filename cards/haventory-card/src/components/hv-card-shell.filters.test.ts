/** Search and filters, wide and in the phone's sheet. */
import { makeItem, settle } from '../test.utils';
import { firstRow, mountShell, typeInto } from '../test.card-shell';
import { SEARCH_DEBOUNCE_MS } from '../ui/filter-chrome';

describe('hv-card-shell: search and filters', () => {
  // The search box follows the store's query when it is cleared elsewhere.
  it('empties the search box when the search is cleared from elsewhere', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    const input = sr.querySelector('[data-testid="search-input"]') as HTMLInputElement;

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      typeInto(input, 'hammer');
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      await settle(el);
      expect(store.state.value.filters.q).toBe('hammer');

      store.clearFilters();
      await settle(el);
      expect(input.value).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps what is being typed while its search is still waiting to be sent', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    store.setFilters({ q: 'hammer' });
    await settle(el);
    const input = sr.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    expect(input.value).toBe('hammer');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      typeInto(input, 'saw');
      // The old search taken off inside the window: the store says '' now, and
      // the box still has a write of its own on the way.
      store.setFilters({ q: '' });
      await settle(el);
      expect(input.value).toBe('saw');

      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      await settle(el);
      expect(store.state.value.filters.q).toBe('saw');
      expect(input.value).toBe('saw');
    } finally {
      vi.useRealTimers();
    }
  });

  // The full view and the panel word it this way, and the card searches the same
  // store they do — "matching" claimed a filter that need not be there at all.
  it('offers the whole inventory in the search placeholder, in the full view wording', async () => {
    const items = Array.from({ length: 3 }, (_, i) => makeItem({ id: `${i}` }));
    const { el, store, sr } = await mountShell({ items });
    const input = sr.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    expect(input.placeholder).toBe('Search all 3 items');

    // A filter narrowing the result does not renumber the offer.
    store.setFilters({ q: 'nothing matches this' });
    await settle(el);
    expect(input.placeholder).toBe('Search all 3 items');
  });

  it('marks the filter button when any filter is on, and toggles the panel', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    expect(sr.querySelector('[data-testid="filter-active-dot"]')).toBe(null);
    expect(sr.querySelector('hv-filter-panel')).toBe(null);

    (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
    await settle(el);
    const panel = sr.querySelector('hv-filter-panel') as HTMLElement;
    expect(panel.shadowRoot?.querySelector('[data-testid="filter-panel"]')).toBeTruthy();

    store.setFilters({ checkedOutOnly: true });
    await settle(el);
    expect(sr.querySelector('[data-testid="filter-active-dot"]')).toBeTruthy();
  });

  // aria-expanded on its own says only that something opened; which element it
  // opened was left to whatever happened to follow the button in reading order.
  it('names the surface the filter button discloses, at either width', async () => {
    const id = 'card-filter-surface';
    for (const mobile of [false, true]) {
      const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile });
      const toggle = () => sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement;
      // What the surface holds while it is shut. On a phone that surface is the
      // sheet, which is slotted whether or not it shows, so its own state tells.
      const showing = () => {
        const surface: (HTMLElement & { open?: boolean }) | null = sr.getElementById(id);
        return mobile ? !!surface?.open : !!surface?.querySelector('hv-filter-panel');
      };

      // The desktop panel remembers whether it was left open, so this starts
      // from whatever that remembered and proves the pairing across the flip.
      for (const step of ['as mounted', 'after the flip']) {
        const was = { expanded: toggle().getAttribute('aria-expanded'), showing: showing() };
        const where = `mobile=${mobile}, ${step}`;
        expect(toggle().getAttribute('aria-controls'), where).toBe(id);
        // The id has to resolve in both states — a button pointing at nothing
        // announces as controlling nothing — so the surface outlives the panel.
        expect(sr.getElementById(id), where).toBeTruthy();

        toggle().click();
        await settle(el);
        // Only the contents come and go; the element the button names stays.
        expect(showing(), `${where}, contents flipped`).toBe(!was.showing);
        expect(sr.getElementById(id), `${where}, still there`).toBeTruthy();
        // The button reports the surface its own width uses, so the press
        // shows in the announcement at either width.
        expect(toggle().getAttribute('aria-expanded'), `${where}, flipped`).toBe(String(!was.showing));
      }
      el.remove();
    }
  });

  it('keeps the remembered desktop panel out of the phone button announcement', async () => {
    // A desktop session that left the panel open is remembered across loads;
    // the phone's button reports its own sheet, which starts shut regardless.
    window.localStorage.setItem('haventory:filter-panel-open:v1', '1');
    try {
      const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
      const toggle = () => sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement;

      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      expect(toggle().classList.contains('on')).toBe(false);

      toggle().click();
      await settle(el);
      expect(toggle().getAttribute('aria-expanded')).toBe('true');

      toggle().click();
      await settle(el);
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      el.remove();
    } finally {
      window.localStorage.removeItem('haventory:filter-panel-open:v1');
    }
  });

  it('names the full view the expand button discloses, open or shut', async () => {
    const id = 'card-full-view-surface';
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const toggle = () => sr.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement;

    expect(toggle().getAttribute('aria-controls')).toBe(id);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(sr.getElementById(id), 'shut').toBeTruthy();

    toggle().click();
    await settle(el);

    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().getAttribute('aria-controls')).toBe(id);
    expect(sr.getElementById(id), 'open').toBe(sr.querySelector('[data-testid="card-full-view"]'));
  });

  it('shows a removable chip per active filter and clears them', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', category: 'Tools' })] });
    store.setFilters({ categories: ['Tools'], checkedOutOnly: true });
    await settle(el);

    const chips = sr.querySelector('hv-filter-chips') as HTMLElement;
    const keys = [...(chips.shadowRoot?.querySelectorAll('[data-testid="filter-chip"]') ?? [])].map(
      (c) => (c as HTMLElement).dataset.key,
    );
    expect(keys).toEqual(['categories', 'checkedOutOnly']);

    (chips.shadowRoot?.querySelector('[data-key="categories"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.categories).toEqual([]);
    expect(store.state.value.filters.checkedOutOnly).toBe(true);

    (chips.shadowRoot?.querySelector('[data-testid="filter-chips-clear"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.checkedOutOnly).toBe(false);
  });
});

describe('hv-card-shell: mobile', () => {
  it('collapses the header and opens filters as a sheet', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });

    // Add becomes a circular icon button and the neutral count badge is dropped.
    expect((sr.querySelector('[data-testid="add-item"]') as HTMLElement).classList).toContain('round');
    expect(sr.querySelector('[data-testid="badge-total"]')).toBe(null);

    (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
    await settle(el);

    const sheet = sr.querySelector('[data-testid="filter-sheet"]') as HTMLElement & { open: boolean };
    expect(sheet.open).toBe(true);
    // The panel is inside the sheet, not inline on the card.
    const panel = sr.querySelector('hv-filter-panel') as HTMLElement;
    expect(panel.hasAttribute('mobile')).toBe(true);
    expect(panel.closest('hv-bottom-sheet')).toBeTruthy();
  });

  it('stages filters in the sheet and only applies them on commit', async () => {
    const items = [
      makeItem({ id: '1', category: 'Tools' }),
      makeItem({ id: '2', category: 'Hardware' }),
      makeItem({ id: '3', category: 'Hardware' }),
    ];
    const { el, store, sr } = await mountShell({ items, mobile: true });

    // The staged count debounces 150 ms, so fake timers are installed after mount and before the clicks.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
      await settle(el);

      const panel = sr.querySelector('hv-filter-panel') as HTMLElement;
      (panel.shadowRoot?.querySelector('[data-value="Hardware"]') as HTMLButtonElement).click();
      await settle(el);

      // Staged only — the list has not moved.
      expect(store.state.value.filters.categories).toEqual([]);
      expect(store.state.value.items).toHaveLength(3);

      // ...and the apply button reports what committing would do, but not
      // before the window is up.
      const apply = sr.querySelector('[data-testid="sheet-apply"]') as HTMLButtonElement;
      await vi.advanceTimersByTimeAsync(149);
      await settle(el);
      expect(apply.textContent?.trim()).toBe('Show items');

      // The debounce fires into an async count, so the render lands one settle
      // past the millisecond — `settle` drives this same clock.
      await vi.advanceTimersByTimeAsync(1);
      await settle(el);
      expect(apply.textContent?.trim()).toBe('Show 2 items');

      apply.click();
      await settle(el);
      expect(store.state.value.filters.categories).toEqual(['Hardware']);
    } finally {
      vi.useRealTimers();
    }
  });

  // "Clear all" went straight to the store: the list behind the sheet reloaded
  // while the sheet's own controls kept every value the user was looking at.
  it('clears the sheet itself, and only reaches the store on commit', async () => {
    const items = [makeItem({ id: '1', category: 'Tools' }), makeItem({ id: '2', category: 'Hardware' })];
    const { el, store, sr } = await mountShell({ items, mobile: true });
    (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
    await settle(el);

    const panel = sr.querySelector('hv-filter-panel') as HTMLElement;
    (panel.shadowRoot?.querySelector('[data-value="Hardware"]') as HTMLButtonElement).click();
    await settle(el);
    expect(sr.querySelector('.sheet-head')?.textContent).toContain('1 active');

    (sr.querySelector('[data-testid="sheet-clear-all"]') as HTMLButtonElement).click();
    await settle(el);

    // The controls in front of the user are the ones that changed.
    const chip = panel.shadowRoot?.querySelector('[data-value="Hardware"]') as HTMLElement;
    expect(chip.classList.contains('on')).toBe(false);
    expect(sr.querySelector('.sheet-head')?.textContent).toContain('0 active');
    // Nothing applied yet, so the list behind the sheet has not moved.
    expect(store.state.value.filters.categories).toEqual([]);

    (panel.shadowRoot?.querySelector('[data-value="Tools"]') as HTMLButtonElement).click();
    await settle(el);
    (sr.querySelector('[data-testid="sheet-apply"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.categories).toEqual(['Tools']);
  });

  it('drops staged edits on cancel', async () => {
    const items = [makeItem({ id: '1', category: 'Tools' }), makeItem({ id: '2', category: 'Hardware' })];
    const { el, store, sr } = await mountShell({ items, mobile: true });
    (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
    await settle(el);

    const panel = sr.querySelector('hv-filter-panel') as HTMLElement;
    (panel.shadowRoot?.querySelector('[data-value="Hardware"]') as HTMLButtonElement).click();
    await settle(el);

    (sr.querySelector('[data-testid="sheet-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.filters.categories).toEqual([]);

    // Reopening starts from the applied state, not the abandoned draft.
    (sr.querySelector('[data-testid="filter-toggle"]') as HTMLButtonElement).click();
    await settle(el);
    const chip = panel.shadowRoot?.querySelector('[data-value="Hardware"]') as HTMLElement;
    expect(chip.classList.contains('on')).toBe(false);
  });

  it('swaps the stepper for Check in on a checked-out row', async () => {
    const items = [makeItem({ id: '1', checked_out: true, due_date: '2026-07-28' })];
    const { el, store, sr } = await mountShell({ items, mobile: true });
    const row = firstRow(sr);

    expect(row.shadowRoot?.querySelector('[data-testid="row-stepper"]')).toBe(null);
    (row.shadowRoot?.querySelector('[data-testid="row-check-in"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items[0]?.checked_out).toBe(false);
  });
});
