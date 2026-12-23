import { describe, it, expect, vi } from 'vitest';
import { makeBulkOp } from './bulk';
import { makeItem, mountStore, withFakeTimers, callCount } from '../test.utils';

/**
 * Subscription events: rows created elsewhere, paths moved by renames, pushed counts, and the footer totals.
 */

/** Let queued microtasks and any zero-delay timers run. */
async function flush(rounds = 1): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Store', () => {
  it('reloads the item list when a locations moved/renamed event arrives', async () => {
    const { hass } = await mountStore({ items: [makeItem({ id: 'i1', name: 'Widget' })] });

    // Count item/list calls from here on via the callWS wrapper
    let listCalls = 0;
    const origCallWS = hass.callWS.bind(hass);
    hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === 'haventory/item/list') listCalls += 1;
      return origCallWS<T>(msg);
    };

    const loc = {
      id: 'locX',
      parent_id: null,
      name: 'Moved',
      area_id: null,
      path: { id_path: ['locX'], name_path: ['Moved'], display_path: 'Moved', sort_key: 'moved' },
    };
    hass.__emit('locations', 'moved', { location: loc });
    await new Promise((r) => setTimeout(r, 0));
    expect(listCalls).toBe(1);

    hass.__emit('locations', 'updated', { location: loc });
    await new Promise((r) => setTimeout(r, 0));
    expect(listCalls).toBe(2);

    // Non-path-changing events do not reload the list
    hass.__emit('locations', 'created', { location: loc });
    await new Promise((r) => setTimeout(r, 0));
    expect(listCalls).toBe(2);
  });

  it('leaves a changed row on a page not yet loaded where it is', async () => {
    const items = Array.from({ length: 60 }, (_, i) => makeItem({ id: `i${i}`, name: `Item ${i}` }));
    const { hass, store } = await mountStore({ items });
    expect(store.state.value.items).toHaveLength(50);
    expect(store.state.value.total).toBe(60);

    hass.__emit('items', 'quantity_changed', { item: { ...items[55], quantity: 9 } });

    expect(store.state.value.items).toHaveLength(50);
    expect(store.state.value.total).toBe(60);

    // A creation is a new row whatever is loaded.
    hass.__emit('items', 'created', { item: makeItem({ id: 'new', name: 'New' }) });
    expect(store.state.value.items[0]?.id).toBe('new');
    expect(store.state.value.total).toBe(61);
  });

  it('re-reads the list after a reconnect, since the events in between are gone', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', name: 'Spanner' })] });

    // Another browser renames the item while this socket is down.
    hass.__setItems([makeItem({ id: '1', name: 'Wrench' })]);
    hass.__reconnect();
    await flush(3);

    expect(store.state.value.items.map((i) => i.name)).toEqual(['Wrench']);
  });

  it('updates statsCounts live from a stats counts event', async () => {
    const { hass, store } = await mountStore({ items: [] });

    const counts = { items_total: 42, low_stock_count: 3, checked_out_count: 1, locations_total: 7 };
    hass.__emit('stats', 'counts', { counts });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.state.value.statsCounts).toEqual(
      expect.objectContaining({ items_total: 42, locations_total: 7 }),
    );
  });
});

describe('Store: import reload signalling', () => {
  it('flags a reload while re-listing after an import replaced the dataset', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    const seen: boolean[] = [];
    store.state.onChange(() => seen.push(store.state.value.degraded.reloading));

    hass.__emit('items', 'reloaded', {});
    // The re-list is a promise chain, not a debounce: draining the queue is the
    // whole wait, and 5 ms of real time was only ever a hedge on the scheduler.
    await flush(2);

    // It went up and came back down; nothing is left stuck.
    expect(seen).toContain(true);
    expect(store.state.value.degraded.reloading).toBe(false);
  });

  // A status reassignment arrives as a row-less items event and triggers a refetch.
  it('refetches on an item event that carries no item', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', name: 'Ladder' })] });
    hass.__setItems([makeItem({ id: '1', name: 'Ladder', status: 'ok' }), makeItem({ id: '2' })]);

    const seen: boolean[] = [];
    store.state.onChange(() => seen.push(store.state.value.degraded.reloading));

    hass.__emit('items', 'updated', {});
    await flush(2);

    expect(seen).toContain(true);
    expect(store.state.value.degraded.reloading).toBe(false);
    expect(store.state.value.items.map((i) => i.id)).toEqual(['1', '2']);
  });
});

/** The footer total survives rows created elsewhere under a filter. */
describe('Store: the filtered total after an event-inserted row', () => {
  const spanner = makeItem({ id: 'sp', name: 'Spanner' });
  const hammer = makeItem({ id: 'ha', name: 'Hammer' });

  /** A store with `q` applied and its first filtered page loaded. */
  async function searched(q: string, items = [spanner]) {
    const { hass, store } = await mountStore({ items });
    store.setFilters({ q });
    await vi.advanceTimersByTimeAsync(300);
    return { hass, store };
  }

  // Under a search, a row created elsewhere is checked with the server, since the card has no matcher.
  it(
    'brings in a row created elsewhere once the server says it matches',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner', []);
      expect(store.state.value.total).toBe(0);

      // The mock's own list is what the re-list reads, so the item exists there
      // too — this is the other browser having created it.
      hass.__setItems([spanner]);
      hass.__emit('items', 'created', { item: spanner });
      expect(store.state.value.items).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp']);
      expect(store.state.value.total).toBe(1);
    }),
  );

  it(
    'leaves out a row created elsewhere that does not match',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      expect(store.state.value.total).toBe(1);

      hass.__setItems([spanner, hammer]);
      hass.__emit('items', 'created', { item: hammer });
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp']);

      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp']);
      expect(store.state.value.total).toBe(1);
    }),
  );

  // The server announces an item before it answers the create, so the event of
  // this store's own create arrives while its id is still unknown.
  it(
    "shows this store's own create at once, matching or not",
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      const ws = store['ws'];
      const create = ws.createItem.bind(ws);
      ws.createItem = async (input) => {
        const item = await create(input);
        hass.__emit('items', 'created', { item });
        return item;
      };

      await store.list.createItem({ name: 'Hammer' });
      const shown = () => store.state.value.items.map((i) => i.name);
      expect(shown()).toEqual(['Hammer', 'Spanner']);

      await vi.advanceTimersByTimeAsync(300);
      expect(shown()).toEqual(['Hammer', 'Spanner']);
    }),
  );

  it(
    'follows a delete down, and never below zero',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      hass.__setItems([]);
      hass.__emit('items', 'deleted', { item: spanner });

      expect(store.state.value.total).toBe(0);
      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.total).toBe(0);
    }),
  );

  // An unloaded item leaving the match set changes only the server's total.
  it(
    're-prices a change the loaded list cannot see',
    withFakeTimers(async () => {
      const other = makeItem({ id: 'sp2', name: 'Spanner, small' });
      const { hass, store } = await searched('spanner', [spanner, other]);
      expect(store.state.value.total).toBe(2);

      hass.__setItems([spanner]);
      hass.__emit('items', 'deleted', { item: makeItem({ id: 'gone', name: 'Never loaded' }) });
      expect(store.state.value.total).toBe(2);

      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.total).toBe(1);
    }),
  );

  // Listing every match sends no `limit`; the tree refetch beside it prices itself with `limit: 1`.
  const relists = (hass: { __messages: Record<string, unknown>[] }) =>
    hass.__messages.filter((m) => m.type === 'haventory/item/list' && m.limit === undefined).length;

  it(
    'asks once for a burst, and not at all with no filter on',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      const before = relists(hass);
      for (const quantity of [1, 2, 3]) {
        hass.__emit('items', 'updated', { item: { ...spanner, quantity } });
      }
      await vi.advanceTimersByTimeAsync(300);
      expect(relists(hass) - before).toBe(1);

      store.clearFilters();
      await vi.advanceTimersByTimeAsync(300);
      const unfiltered = callCount(hass, 'haventory/item/list');
      hass.__emit('items', 'created', { item: makeItem({ id: 'd', name: 'Chisel' }) });
      await vi.advanceTimersByTimeAsync(300);
      expect(callCount(hass, 'haventory/item/list')).toBe(unfiltered);
    }),
  );

  // A link or a put-inside announces `updated` for items the search never
  // matched; the card has no matcher, so the server answers which rows belong.
  it(
    'does not add an unloaded row under a filter, and asks the server once for the matches',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      const before = relists(hass);
      for (const quantity of [1, 2]) {
        hass.__emit('items', 'updated', { item: { ...hammer, quantity } });
      }
      hass.__emit('items', 'quantity_changed', { item: hammer });
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp']);

      await vi.advanceTimersByTimeAsync(300);
      expect(relists(hass) - before).toBe(1);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp']);
      expect(store.state.value.total).toBe(1);
    }),
  );

  it(
    'brings in an unloaded row once the server says it matches',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      const renamed = { ...hammer, name: 'Spanner 2' };
      hass.__setItems([spanner, renamed]);
      hass.__emit('items', 'updated', { item: renamed });
      expect(store.state.value.items).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.items.map((i) => i.id).sort()).toEqual(['ha', 'sp']);
      expect(store.state.value.total).toBe(2);
    }),
  );

  it(
    'drops a listed row another client moved out of the filter, and keeps an open sheet on it',
    withFakeTimers(async () => {
      const other = makeItem({ id: 'sp2', name: 'Spanner, small' });
      const { hass, store } = await searched('spanner', [spanner, other]);
      store.list.toggleSelected('sp');
      store.list.toggleSelected('sp2');
      const renamed = { ...spanner, name: 'Wrench' };
      hass.__setItems([renamed, other]);
      hass.__emit('items', 'updated', { item: renamed });

      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['sp2']);
      expect([...store.state.value.selection]).toEqual(['sp2']);
      expect(store.list.find('sp')?.name).toBe('Wrench');
    }),
  );

  // A save stays in sight; a batch is the user clearing rows out of the view.
  it.each([
    ['keeps', 'one edit', ['Wrench']],
    ['drops', 'a batch', []],
  ])("%s a row this store's own write moved out of the filter: %s", (_verb, how, shown) =>
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner');
      const ws = store['ws'];
      const renamed = { ...spanner, name: 'Wrench' };
      const announce = () => {
        hass.__setItems([renamed]);
        hass.__emit('items', 'updated', { item: renamed });
      };
      ws.updateItem = async () => (announce(), renamed);
      ws.bulk = async (ops) => (
        announce(),
        { results: { [ops[0]!.op_id]: { success: true, result: renamed } } }
      );

      if (how === 'a batch') {
        await store.bulkExecute([makeBulkOp('item_update', { item_id: 'sp', name: 'Wrench' })]);
      } else await store.list.updateItem('sp', { name: 'Wrench' });
      await vi.advanceTimersByTimeAsync(300);
      expect(store.state.value.items.map((i) => i.name)).toEqual(shown);
      expect(store.state.value.total).toBe(0);
    })(),
  );

  it(
    'still adds an unloaded row at once when no filter is on',
    withFakeTimers(async () => {
      const { hass, store } = await mountStore({ items: [spanner] });
      hass.__emit('items', 'updated', { item: hammer });
      expect(store.state.value.items.map((i) => i.id)).toEqual(['ha', 'sp']);
    }),
  );

  it('tells a watcher which item an event named, and null for a reload', async () => {
    const { hass, store } = await mountStore({ items: [spanner] });
    const seen: (string | null)[] = [];
    const stop = store.onItemEvent((id) => seen.push(id));
    hass.__emit('items', 'checked_out', { item: { ...spanner, checked_out: true } });
    hass.__emit('items', 'reloaded', {});
    stop();
    hass.__emit('items', 'updated', { item: spanner });
    expect(seen).toEqual(['sp', null]);
  });

  it(
    'cancels a recount the dispose leaves pending',
    withFakeTimers(async () => {
      const { hass, store } = await searched('spanner', [spanner, hammer]);
      hass.__emit('items', 'created', { item: hammer });
      const listed = callCount(hass, 'haventory/item/list');
      store.dispose();
      await vi.advanceTimersByTimeAsync(300);
      expect(callCount(hass, 'haventory/item/list')).toBe(listed);
    }),
  );

  // A count answer for the previous filter must not replace the current one (held open so they overlap).
  it('drops a recount whose filter moved while it was in flight', async () => {
    const small = makeItem({ id: 'ha2', name: 'Hammer, small' });
    const { hass, store } = await mountStore({ items: [spanner, hammer, small] });
    store.setFilters({ q: 'spanner' });
    await vi.waitUntil(() => store.state.value.total === 1);

    // Every count-shaped list is held, since the tree refetch prices its own through the same command.
    const original = hass.callWS.bind(hass);
    const held: (() => void)[] = [];
    hass.callWS = async (msg: Record<string, unknown>) => {
      if (String(msg.type) === 'haventory/item/list' && msg.limit === 1) {
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return original(msg);
    };

    hass.__emit('items', 'created', { item: hammer });
    await vi.waitUntil(() => held.length > 0);

    store.setFilters({ q: 'hammer' });
    await vi.waitUntil(() => store.state.value.total === 2);
    held.forEach((release) => release());
    // The full page load setFilters started is unheld and has already landed;
    // this is the held answers finishing their chains behind it.
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(store.state.value.total).toBe(2);
  });
});
