import { describe, it, expect, vi } from 'vitest';
import { makeItem, defined, mountStore } from '../test.utils';

/**
 * Facet lists and per-location counts: what is asked, what is priced against the filter, which overlapping
 * answer wins, and drafts.
 */

/** Past the window item events gather in before the one tally they cause. */
const settleFacets = () => new Promise((r) => setTimeout(r, 300));

describe('Store', () => {
  it('caches distinct categories and tags with counts on init', async () => {
    const items = [
      makeItem({ id: '1', category: 'Tools', tags: ['red'] }),
      makeItem({ id: '2', category: 'Tools', tags: ['red', 'blue'] }),
      makeItem({ id: '3', category: 'Books', tags: ['blue'] }),
    ];
    const { store } = await mountStore({ items });

    const distinct = store.state.value.distinctValuesCache;
    expect(distinct).toBeTruthy();
    expect(distinct!.categories).toEqual([
      { value: 'Books', count: 1 },
      { value: 'Tools', count: 2 },
    ]);
    expect(distinct!.tags).toEqual([
      { value: 'blue', count: 2 },
      { value: 'red', count: 2 },
    ]);
  });

  it('refreshes distinct values after an item is created', async () => {
    const { hass, store } = await mountStore({ items: [] });
    expect(store.state.value.distinctValuesCache?.categories).toEqual([]);

    await store.list.createItem({ name: 'Drill', category: 'Tools' });
    // The items subscription event triggers a distinct-values refresh.
    hass.__emit('items', 'created', {
      item: makeItem({ id: '99', name: 'Drill', category: 'Tools' }),
    });
    await settleFacets();

    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Tools', count: 1 }]);
  });

  // Values exist only through items, so a named value stays on the card until an item adopts it.
  it('lists a newly named category alongside the ones in use, at zero', async () => {
    const { store } = await mountStore({ items: [makeItem({ id: '1', category: 'Tools' })] });

    expect(store.facets.addDraftValue('category', 'Consumables')).toBe(true);
    expect(store.state.value.distinctValuesCache?.categories).toEqual([
      { value: 'Consumables', count: 0 },
      { value: 'Tools', count: 1 },
    ]);
  });

  // The server sorts by code point, which files an umlaut behind every plain letter.
  it('sorts the values the reader’s way, draft or not', async () => {
    const items = ['Zange', 'Überraschung', 'Tools'].map((category, i) =>
      makeItem({ id: String(i), category }),
    );
    const { store } = await mountStore({ items });
    const listed = () => store.state.value.distinctValuesCache?.categories.map((c) => c.value);

    expect(listed()).toEqual(['Tools', 'Überraschung', 'Zange']);
    store.facets.addDraftValue('category', 'Verbrauch');
    expect(listed()).toEqual(['Tools', 'Überraschung', 'Verbrauch', 'Zange']);
  });

  it('normalizes a new tag the way the backend would', async () => {
    const { store } = await mountStore({ items: [] });

    store.facets.addDraftValue('tag', '  Power Tools  ');
    expect(store.state.value.distinctValuesCache?.tags).toEqual([{ value: 'power tools', count: 0 }]);
  });

  it('refuses a name that already exists, whatever its casing', async () => {
    const { store } = await mountStore({ items: [makeItem({ id: '1', category: 'Tools' })] });

    expect(store.facets.addDraftValue('category', 'tools')).toBe(false);
    expect(store.facets.addDraftValue('category', '   ')).toBe(false);
    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Tools', count: 1 }]);
  });

  it('stops carrying the draft once an item actually uses it', async () => {
    const { hass, store } = await mountStore({ items: [] });
    store.facets.addDraftValue('category', 'Consumables');

    await store.list.createItem({ name: 'Sponges', category: 'Consumables' });
    hass.__emit('items', 'created', {
      item: makeItem({ id: '99', name: 'Sponges', category: 'Consumables' }),
    });
    await settleFacets();

    // One entry, with the server's count — not a duplicate sitting at zero.
    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Consumables', count: 1 }]);
  });

  it('discards a draft again', async () => {
    const { store } = await mountStore({ items: [] });
    store.facets.addDraftValue('tag', 'seasonal');
    store.facets.removeDraftValue('tag', 'seasonal');

    expect(store.state.value.distinctValuesCache?.tags).toEqual([]);
  });

  it('asks for unpriced facets while nothing is filtering', async () => {
    const { hass, store } = await mountStore({
      items: [makeItem({ id: '1', category: 'Tools', tags: ['red'] })],
    });

    const sent = hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.filter).toBeUndefined();
    // No key at all rather than a matching_count equal to count: the two say
    // different things, and only one of them is a report.
    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Tools', count: 1 }]);
  });

  it('prices the facets against the active filter, minus category and tags', async () => {
    const items = [
      makeItem({ id: '1', category: 'Tools', tags: ['red'], checked_out: true }),
      makeItem({ id: '2', category: 'Tools', tags: ['red'] }),
      makeItem({ id: '3', category: 'Books', tags: ['blue'] }),
    ];
    const { hass, store } = await mountStore({ items });

    // A category and a tag are picked alongside the narrowing filter; neither
    // may reach the wire, or every other row would be priced at zero.
    store.setFilters({ checkedOutOnly: true, categories: ['Tools'], tags: ['red'] });
    await vi.waitUntil(
      () => hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values').length > 1,
    );

    const sent = hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values');
    const filter = defined(sent[sent.length - 1], 'last request').filter as Record<string, unknown>;
    expect(filter.checked_out).toBe(true);
    expect(filter.category).toBeUndefined();
    expect(filter.tags_any).toBeUndefined();

    expect(store.state.value.distinctValuesCache?.categories).toEqual([
      { value: 'Books', count: 1, matching_count: 0 },
      { value: 'Tools', count: 2, matching_count: 1 },
    ]);
  });

  // A lone category or tag filter still prices every list, or location rows
  // read "8 / 37" beside category rows reading "43".
  it('prices every list when the only filter is one the facets drop', async () => {
    const items = [
      makeItem({ id: '1', category: 'Tools', tags: ['red'] }),
      makeItem({ id: '2', category: 'Books', tags: ['blue'] }),
    ];
    const { hass, store } = await mountStore({ items });

    store.setFilters({ categories: ['Tools'] });
    await vi.waitUntil(
      () => store.state.value.distinctValuesCache?.categories[0]?.matching_count !== undefined,
    );

    // Nothing else is narrowing, so every row prices at n / n — true, and the
    // same shape the location rows are showing at that moment.
    expect(store.state.value.distinctValuesCache?.categories).toEqual([
      { value: 'Books', count: 1, matching_count: 1 },
      { value: 'Tools', count: 1, matching_count: 1 },
    ]);

    const sent = hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values');
    expect(sent[sent.length - 1]?.filter).toBeDefined();
  });

  // The same asymmetry the other way round: a lone location filter must not
  // leave the tree bare while the facet lists beside it carry a pair.
  it('prices the tree when the only filter is the one it drops', async () => {
    const { store } = await mountStore({
      items: [makeItem({ id: '1', location_id: 'garage' })],
      locations: [
        {
          id: 'garage',
          name: 'Garage',
          parent_id: null,
          area_id: null,
          path: { id_path: ['garage'], name_path: ['Garage'], display_path: 'Garage', sort_key: 'garage' },
        },
      ],
    });

    store.setFilters({ locationIds: ['garage'] });
    await vi.waitUntil(() => store.state.value.locationTreeCache?.[0]?.matching_subtree_count !== undefined);

    expect(store.state.value.locationTreeCache?.[0]?.matching_subtree_count).toBe(1);
    expect(store.state.value.locationMatchTotal).toBe(1);
  });

  it('coalesces the facet refetch across a burst of filter patches', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', category: 'Tools' })] });
    const before = hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values').length;

    // Several filter keys in a row coalesce over the 250 ms debounce; fake timers are installed after init.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      store.setFilters({ checkedOutOnly: true });
      store.setFilters({ lowStockOnly: true });
      store.setFilters({ q: 'drill' });

      // Nothing has been asked yet on the last millisecond of the window...
      await vi.advanceTimersByTimeAsync(249);
      const facetCalls = () =>
        hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values').length;
      expect(facetCalls()).toBe(before);

      // ...and the three patches then produce exactly one answer, with nothing
      // trailing behind it.
      await vi.advanceTimersByTimeAsync(1);
      expect(facetCalls()).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(300);
      expect(facetCalls()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  // A batch edit of one chunk announces one items event per row, and every
  // tally is a full scan on the backend: the burst asks once.
  it('asks for the tallies once for a burst of item events', async () => {
    const items = Array.from({ length: 25 }, (_, i) => makeItem({ id: String(i + 1), category: 'Tools' }));
    const { hass } = await mountStore({ items });
    const facetCalls = () => hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values').length;
    const before = facetCalls();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (const item of items) hass.__emit('items', 'updated', { item: { ...item, category: 'Books' } });
      await vi.advanceTimersByTimeAsync(249);
      expect(facetCalls()).toBe(before);

      await vi.advanceTimersByTimeAsync(1);
      expect(facetCalls()).toBe(before + 1);
      await vi.advanceTimersByTimeAsync(300);
      expect(facetCalls()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Unfiltered, a check-in moves no tally; under "Checked out" it moves every one.
  it.each([
    [false, 0],
    [true, 1],
  ])('re-prices the tallies and the tree after a check-in only under a filter: %s', async (filtered, asks) => {
    const item = makeItem({ id: '1', checked_out: true });
    const { hass, store } = await mountStore({ items: [item] });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      if (filtered) store.setFilters({ checkedOutOnly: true });
      await vi.advanceTimersByTimeAsync(300);
      const asked = (type: string) => hass.__messages.filter((m) => m.type === type).length;
      const types = ['haventory/item/distinct_values', 'haventory/location/tree'];
      const before = types.map(asked);

      hass.__emit('items', 'checked_in', { item: { ...item, checked_out: false } });
      await vi.advanceTimersByTimeAsync(300);
      expect(types.map((type, i) => asked(type) - before[i]!)).toEqual([asks, asks]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Overlapping facet refetches: only the newest request may assign.
  it('drops a facet response from a superseded request', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', category: 'Fresh' })] });

    const original = hass.callWS.bind(hass);
    let release: (() => void) | null = null;
    let intercepted = false;
    hass.callWS = (async (msg: Record<string, unknown>) => {
      if (String(msg.type) === 'haventory/item/distinct_values' && !intercepted) {
        intercepted = true;
        // The older request: answer late, with data the inventory no longer holds.
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { categories: [{ value: 'Stale', count: 9 }], tags: [], custom_field_keys: [] };
      }
      return original(msg);
    }) as typeof hass.callWS;

    const first = store.facets.refresh();
    const second = store.facets.refresh();
    await second;
    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Fresh', count: 1 }]);

    await vi.waitUntil(() => release !== null);
    release!();
    await first;
    // The late answer belongs to a superseded request and must not land.
    expect(store.state.value.distinctValuesCache?.categories).toEqual([{ value: 'Fresh', count: 1 }]);
  });

  // The per-location counts ride the tree, so it has the same overlap and gets
  // the same guard.
  it('drops a tree response from a superseded refetch', async () => {
    const garage = {
      id: 'garage',
      name: 'Garage',
      parent_id: null,
      area_id: null,
      path: { id_path: ['garage'], name_path: ['Garage'], display_path: 'Garage', sort_key: 'garage' },
    };
    const { hass, store } = await mountStore({ items: [], locations: [garage] });

    const original = hass.callWS.bind(hass);
    let release: (() => void) | null = null;
    let intercepted = false;
    hass.callWS = (async (msg: Record<string, unknown>) => {
      if (String(msg.type) === 'haventory/location/tree' && !intercepted) {
        intercepted = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return [
          {
            id: 'stale',
            name: 'Stale',
            parent_id: null,
            area_id: null,
            path: { id_path: ['stale'], name_path: ['Stale'], display_path: 'Stale', sort_key: 'stale' },
            direct_item_count: 0,
            subtree_item_count: 0,
            children: [],
          },
        ];
      }
      return original(msg);
    }) as typeof hass.callWS;

    const first = store.reference.refreshLocationTree();
    const second = store.reference.refreshLocationTree();
    await second;
    expect(store.state.value.locationTreeCache?.map((n) => n.name)).toEqual(['Garage']);

    await vi.waitUntil(() => release !== null);
    release!();
    await first;
    expect(store.state.value.locationTreeCache?.map((n) => n.name)).toEqual(['Garage']);
  });

  it('gives a draft the priced shape once the server priced the rest', async () => {
    const { hass, store } = await mountStore({
      items: [makeItem({ id: '1', category: 'Tools', checked_out: true })],
    });

    store.setFilters({ checkedOutOnly: true });
    await vi.waitUntil(
      () => hass.__messages.filter((m) => m.type === 'haventory/item/distinct_values').length > 1,
    );
    store.facets.addDraftValue('category', 'Consumables');

    // A draft has no items, so it matches nothing — said in the same shape the
    // priced rows use, rather than reading as an unpriced row among them.
    expect(store.state.value.distinctValuesCache?.categories).toEqual([
      { value: 'Consumables', count: 0, matching_count: 0 },
      { value: 'Tools', count: 1, matching_count: 1 },
    ]);
  });
});
