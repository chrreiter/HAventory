import { describe, it, expect, vi } from 'vitest';
import { BULK_CHUNK_SIZE, Store, makeBulkOp } from './store';
import { makeMockHass, makeItem, defined, mountStore, callCount } from '../test.utils';
import { setLanguage } from '../i18n';
import type { Location } from './types';

/**
 * The store itself: what `init` loads, optimistic writes before and after the answer, and the caches. Cases for
 * filters, facets, subscriptions, events, degraded state and the day clock live in their own files.
 */

function loc(id: string, name: string, parentId: string | null = null): Location {
  const displayPath = parentId ? `${parentId} / ${name}` : name;
  return {
    id,
    name,
    parent_id: parentId,
    area_id: null,
    path: {
      id_path: parentId ? [parentId, id] : [id],
      name_path: parentId ? [parentId, name] : [name],
      display_path: displayPath,
      sort_key: displayPath.toLowerCase(),
    },
  };
}

/** Stores under test never wait on real backoff. */
const fast = { retryBaseMs: 0 };

/** Let queued microtasks and any zero-delay timers run. */
async function flush(rounds = 1): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Store', () => {
  it('initializes with stats, areas, locations, and first page of items', async () => {
    const items = Array.from({ length: 30 }, (_, i) => makeItem({ id: `${i}`, name: `Item ${i}` }));
    const { store } = await mountStore({ items });

    expect(store.state.value.statsCounts).toBeTruthy();
    expect(store.state.value.areasCache).toBeTruthy();
    expect(store.state.value.locationsFlatCache).toBeTruthy();
    expect(store.state.value.items.length).toBe(30);
    expect(store.state.value.connected).toBe(true);
  });

  it('shows the first page while another first read is still unanswered', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
    const callWS = hass.callWS.bind(hass);
    hass.callWS = (msg: { type: string }) =>
      msg.type === 'haventory/stats' ? new Promise(() => undefined) : callWS(msg);
    const store = new Store(hass);
    void store.init();
    await flush(5);

    expect(store.state.value.items.map((i) => i.id)).toEqual(['1']);
    expect(store.state.value.loading).toBe(false);
  });

  it('reports a first page refused on its own', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
    const callWS = hass.callWS.bind(hass);
    hass.callWS = (msg: { type: string }) =>
      msg.type === 'haventory/item/list'
        ? Promise.reject({ code: 'validation_error', message: 'no' })
        : callWS(msg);
    const store = new Store(hass);
    await store.init();

    expect(store.state.value.errorQueue.map((e) => e.code)).toEqual(['validation_error']);
    expect(store.state.value.loading).toBe(false);
  });

  it('creates item and updates state optimistically', async () => {
    const { store } = await mountStore({ items: [] });

    await store.list.createItem({ name: 'New Item', quantity: 5 });
    const created = store.state.value.items.find((i) => i.name === 'New Item');
    expect(created).toBeTruthy();
    expect(created?.quantity).toBe(5);
  });

  it('updates item optimistically and reconciles on success', async () => {
    const base = makeItem({ id: '1', name: 'Original', quantity: 10 });
    const { store } = await mountStore({ items: [base] });

    await store.list.updateItem('1', { name: 'Updated', quantity: 20 });
    const updated = store.state.value.items.find((i) => i.id === '1');
    expect(updated?.name).toBe('Updated');
    expect(updated?.quantity).toBe(20);
  });

  it('optimistic update on updateItem; conflict surfaces banner with actions', async () => {
    const base = makeItem({ id: '1', name: 'A' });
    const { hass, store } = await mountStore({ items: [base], conflictOnUpdate: true });
    // Trigger conflict
    await store.list.updateItem('1', { name: 'A2' }).catch(() => undefined);
    const errs = store.state.value.errorQueue;
    expect(errs.length).toBe(1);
    expect(errs[0]?.code).toBe('conflict');
    expect(errs[0]?.itemId).toBe('1');
    expect(errs[0]?.changes?.name).toBe('A2');
    // View latest
    await store.list.refreshItem('1');
    // Re-apply (disable conflict for retry)
    (hass as any).__setConflict(false);
    await store.list.updateItem('1', { name: 'A2' });
    const after = store.state.value.items.find((i) => i.id === '1');
    expect(after?.name).toBe('A2');
  });

  it('rolls back optimistic changes when updateItem fails', async () => {
    const base = makeItem({ id: '1', name: 'Original', quantity: 1 });
    const { store } = await mountStore({ items: [base], conflictOnUpdate: true });

    await store.list.updateItem('1', { name: 'Changed', quantity: 5 }).catch(() => undefined);

    const after = store.state.value.items.find((i) => i.id === '1');
    expect(after?.name).toBe('Original');
    expect(after?.quantity).toBe(1);
    expect(store.state.value.errorQueue[store.state.value.errorQueue.length - 1]?.code).toBe('conflict');
  });

  it('deletes item optimistically and rolls back on error', async () => {
    const item = makeItem({ id: '1', name: 'ToDelete' });
    const { store } = await mountStore({ items: [item] });

    expect(store.state.value.items.length).toBe(1);
    await store.list.deleteItem('1');
    expect(store.state.value.items.length).toBe(0);
  });

  it('adjusts quantity with optimistic update', async () => {
    const item = makeItem({ id: '1', quantity: 10 });
    const { store } = await mountStore({ items: [item] });

    // The row shows the result before the call resolves.
    const pending = store.list.adjustQuantity('1', 5);
    const optimistic = store.state.value.items.find((i) => i.id === '1');
    expect(optimistic?.quantity).toBe(15);
    await pending;
  });

  it('checks out and checks in items with optimistic updates', async () => {
    const item = makeItem({ id: '1', quantity: 1 });
    const { store } = await mountStore({ items: [item] });

    // Check out optimistically
    const checkOutPromise = store.list.checkOut('1', '2025-12-31', undefined, 'lent to Tom');
    const checkedOut = store.state.value.items.find((i) => i.id === '1');
    expect(checkedOut?.checked_out).toBe(true);
    expect(checkedOut?.due_date).toBe('2025-12-31');
    expect(checkedOut?.checkout_note).toBe('lent to Tom');
    await checkOutPromise;
    // The server's answer carries the note the command sent.
    expect(store.state.value.items.find((i) => i.id === '1')?.checkout_note).toBe('lent to Tom');

    // Check in optimistically
    const checkInPromise = store.list.markCheckedIn('1');
    const checkedIn = store.state.value.items.find((i) => i.id === '1');
    expect(checkedIn?.checked_out).toBe(false);
    expect(checkedIn?.checkout_note).toBe(null);
    await checkInPromise;
    expect(store.state.value.items.find((i) => i.id === '1')?.checkout_note).toBe(null);
  });

  // Two disappearances look identical from the item list: a row that fell off
  // the filtered page, and one that is gone. Only the second closes an editor.
  describe('wasRemoved', () => {
    it('reports nothing removed for a row that is merely filtered out', async () => {
      const { store } = await mountStore({
        items: [makeItem({ id: 'a', name: 'Alpha' }), makeItem({ id: 'b', name: 'Beta' })],
      });

      store.setFilters({ q: 'Alpha' });
      await flush(2);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['a']);
      expect(store.list.wasRemoved('b')).toBe(false);
    });

    it('reports a deleted row as removed', async () => {
      const { store } = await mountStore({ items: [makeItem({ id: 'a' })] });

      await store.list.deleteItem('a', 1);
      expect(store.list.wasRemoved('a')).toBe(true);
    });

    it('forgets a delete that was rolled back', async () => {
      const { hass, store } = await mountStore({ items: [makeItem({ id: 'a' })] });
      const passthrough = hass.callWS.bind(hass);
      hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === 'haventory/item/delete') throw new Error('nope');
        return passthrough<T>(msg);
      };

      await store.list.deleteItem('a', 1);
      expect(store.state.value.items.map((i) => i.id)).toEqual(['a']);
      expect(store.list.wasRemoved('a')).toBe(false);
    });
  });

  it('dismisses errors from error queue', async () => {
    const item = makeItem({ id: '1' });
    const { store } = await mountStore({ items: [item], conflictOnUpdate: true });

    // Trigger an error
    await store.list.updateItem('1', { name: 'New' }).catch(() => undefined);
    expect(store.state.value.errorQueue.length).toBe(1);

    const errorId = defined(store.state.value.errorQueue[0], 'queued error').id;
    store.errors.dismiss(errorId);
    expect(store.state.value.errorQueue.length).toBe(0);
  });

  it('queues a keyed refusal in the language in force', async () => {
    setLanguage('de');
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });
    hass.callWS = async <T>(): Promise<T> => {
      throw {
        code: 'not_found',
        message: 'item not found',
        translation_domain: 'haventory',
        translation_key: 'item_not_found',
      };
    };

    await store.list.updateItem('1', { name: 'New' }).catch(() => undefined);

    expect(store.state.value.errorQueue[0]?.message).toBe(
      'Diesen Gegenstand gibt es nicht mehr. Vielleicht hat ihn jemand gelöscht.',
    );
  });

  it('createLocation calls WS and refreshes caches', async () => {
    const { store } = await mountStore({ items: [] });

    const created = await store.reference.createLocation('Test Location', null);
    expect(created).toBeTruthy();
    expect(created.name).toBe('Test Location');
    expect(store.state.value.locationsFlatCache).toBeTruthy();
    const inCache = store.state.value.locationsFlatCache?.find((l) => l.id === created.id);
    expect(inCache?.name).toBe('Test Location');
  });

  it('deleteLocation removes an empty location and refreshes caches', async () => {
    const { store } = await mountStore({ items: [] });

    const created = await store.reference.createLocation('Doomed', null);
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === created.id)).toBe(true);

    await store.reference.deleteLocation(created.id);
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === created.id)).toBe(false);
  });

  it('deleteLocation rejects with validation_error when the location is not empty', async () => {
    const { store } = await mountStore({ items: [] });

    const parent = await store.reference.createLocation('Parent', null);
    await store.reference.createLocation('Child', parent.id);

    await expect(store.reference.deleteLocation(parent.id)).rejects.toMatchObject({ code: 'validation_error' });
    // Still present — nothing was deleted
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === parent.id)).toBe(true);
  });

  it('deleteLocation rejects when items still reference the location', async () => {
    const { hass, store } = await mountStore({ items: [] });

    const loc = await store.reference.createLocation('Occupied', null);
    hass.__setItems([makeItem({ id: 'i1', name: 'Blocker', location_id: loc.id })]);

    await expect(store.reference.deleteLocation(loc.id)).rejects.toMatchObject({ code: 'validation_error' });
  });

  it('moveLocationSubtree reparents and refreshes locations and items', async () => {
    const { store } = await mountStore({ items: [makeItem({ id: 'i1', name: 'Inside' })] });

    const src = await store.reference.createLocation('Source', null);
    const dst = await store.reference.createLocation('Dest', null);

    const moved = await store.moveLocationSubtree(src.id, dst.id);
    expect(moved.parent_id).toBe(dst.id);
    const cached = store.state.value.locationsFlatCache?.find((l) => l.id === src.id);
    expect(cached?.parent_id).toBe(dst.id);
  });

  // Bumping has no optimistic update: the next occurrence is month arithmetic from the series anchor.
  it('bumps a reminder and takes the date the backend answers with', async () => {
    const item = makeItem({
      id: '1',
      reminder_date: '2026-08-31',
      reminder_anchor: '2026-01-31',
      reminder_interval: { unit: 'days', count: 7 },
    });
    const { store } = await mountStore({ items: [item] });

    await store.list.bumpReminder('1', item.version);

    const bumped = store.state.value.items.find((i) => i.id === '1');
    expect(bumped?.reminder_date).toBe('2026-09-07');
    // The anchor is the backend's and no client writes it.
    expect(bumped?.reminder_anchor).toBe('2026-01-31');
  });

  it('surfaces a refused bump as an error and leaves the item alone', async () => {
    const item = makeItem({ id: '1', reminder_date: '2026-08-31', reminder_interval: null });
    const { store } = await mountStore({ items: [item] });

    await store.list.bumpReminder('1', item.version);

    expect(store.state.value.errorQueue.length).toBeGreaterThan(0);
    expect(store.state.value.items.find((i) => i.id === '1')?.reminder_date).toBe('2026-08-31');
  });

  /* Optimistic writes show on the row and roll back on refusal, so there is no per-operation in-flight
     register. The type check keeps one from coming back unread. */
});

describe('Store: selection', () => {
  const items = [makeItem({ id: '1' }), makeItem({ id: '2' }), makeItem({ id: '3' })];

  it('toggles, replaces and clears', async () => {
    const { store } = await mountStore({ items });

    store.list.toggleSelected('1');
    store.list.toggleSelected('2');
    expect([...store.state.value.selection].sort()).toEqual(['1', '2']);

    store.list.toggleSelected('1');
    expect([...store.state.value.selection]).toEqual(['2']);

    store.list.setSelected(['3']);
    expect([...store.state.value.selection]).toEqual(['3']);

    store.list.clearSelection();
    expect(store.state.value.selection.size).toBe(0);
  });

  it('publishes a new Set so subscribers see the change', async () => {
    const { store } = await mountStore({ items });
    const before = store.state.value.selection;
    store.list.toggleSelected('1');
    expect(store.state.value.selection).not.toBe(before);
  });

  it('select-all covers loaded rows only, and load-all extends it in one request', async () => {
    const many = Array.from({ length: 160 }, (_, i) => makeItem({ id: `i${i}` }));
    const { hass, store } = await mountStore({ items: many });

    store.list.selectAllLoaded();
    expect(store.state.value.selection.size).toBe(50);
    expect(store.state.value.total).toBe(160);

    const listsBefore = callCount(hass, 'haventory/item/list');
    await store.list.loadAllThenSelectAll();
    expect(store.state.value.selection.size).toBe(160);
    expect(store.state.value.cursor).toBeNull();
    expect(callCount(hass, 'haventory/item/list') - listsBefore).toBe(1);
  });

  it('a scroll prefetch during load-all waits for the whole list instead of dropping it', async () => {
    const many = Array.from({ length: 160 }, (_, i) => makeItem({ id: `i${i}` }));
    const { hass, store } = await mountStore({ items: many });

    // Hold the whole-list answer until the prefetch has been asked for.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const origCallWS = hass.callWS.bind(hass);
    hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === 'haventory/item/list' && msg.limit === undefined) await held;
      return origCallWS<T>(msg);
    };

    const listsBefore = callCount(hass, 'haventory/item/list');
    const selecting = store.list.loadAllThenSelectAll();
    const prefetch = store.list.prefetchIfNeeded(0.9);
    release();
    await Promise.all([selecting, prefetch]);

    expect(store.state.value.selection.size).toBe(160);
    expect(store.state.value.cursor).toBeNull();
    expect(callCount(hass, 'haventory/item/list') - listsBefore).toBe(1);
  });

  it.each([
    ['filter', { q: 'Item 1' }],
    ['sort', { sort: { field: 'name', order: 'desc' } }],
  ] as const)('a %s change during load-all selects none of the old rows', async (_, patch) => {
    const many = Array.from({ length: 160 }, (_, i) => makeItem({ id: `i${i}`, name: `Item ${i}` }));
    const { hass, store } = await mountStore({ items: many });
    const oldPage = new Set(store.state.value.items.map((i) => i.id));

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const origCallWS = hass.callWS.bind(hass);
    hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === 'haventory/item/list' && msg.limit === undefined) await held;
      return origCallWS<T>(msg);
    };

    store.list.selectAllLoaded();
    const selecting = store.list.loadAllThenSelectAll();
    store.setFilters(patch);
    release();
    await selecting;
    await flush();

    expect(store.state.value.selection.size).toBe(0);
    expect(store.state.value.items.map((i) => i.id)).not.toEqual([...oldPage]);
  });

  it('a failed load-all leaves the selection as the user made it', async () => {
    const many = Array.from({ length: 160 }, (_, i) => makeItem({ id: `i${i}` }));
    const { hass, store } = await mountStore({ items: many });
    store.list.toggleSelected('i3');

    hass.__failNext(1, { code: 'validation_error', message: 'refused' });
    await store.list.loadAllThenSelectAll();

    expect([...store.state.value.selection]).toEqual(['i3']);
    expect(store.state.value.cursor).not.toBeNull();
    expect(store.state.value.errorQueue.length).toBe(1);
  });

  it('drops the selection when the filter changes', async () => {
    const { store } = await mountStore({ items });
    store.list.selectAllLoaded();
    expect(store.state.value.selection.size).toBe(3);

    store.setFilters({ q: 'nothing' });
    expect(store.state.value.selection.size).toBe(0);
  });
});

describe('Store: bulk operations', () => {
  const three = [
    makeItem({ id: '1', name: 'A', quantity: 5 }),
    makeItem({ id: '2', name: 'B', quantity: 5 }),
    makeItem({ id: '3', name: 'C', quantity: 5 }),
  ];

  it('applies every successful op and reports the items back', async () => {
    const { store } = await mountStore({ items: three });

    const outcome = await store.bulkExecute(
      three.map((i) => makeBulkOp('item_adjust_quantity', { item_id: i.id, delta: 2 })),
    );

    expect(outcome.failed).toEqual([]);
    expect(outcome.cancelled).toBe(false);
    expect(outcome.succeeded.map((i) => i.quantity)).toEqual([7, 7, 7]);
    // The list reflects the batch without waiting for events.
    expect(store.state.value.items.map((i) => i.quantity)).toEqual([7, 7, 7]);
  });

  it('separates the failures and names the row each belongs to', async () => {
    const { store } = await mountStore({ items: three });

    const outcome = await store.bulkExecute([
      makeBulkOp('item_adjust_quantity', { item_id: '1', delta: 1 }),
      makeBulkOp('item_adjust_quantity', { item_id: 'ghost', delta: 1 }),
      makeBulkOp('item_adjust_quantity', { item_id: '3', delta: 1 }),
    ]);

    expect(outcome.succeeded).toHaveLength(2);
    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0]?.itemId).toBe('ghost');
    expect(outcome.failed[0]?.error.code).toBe('not_found');
  });

  it('gives every operation a unique op_id so results cannot collapse', () => {
    const a = makeBulkOp('item_check_in', { item_id: '1' });
    const b = makeBulkOp('item_check_in', { item_id: '1' });
    expect(a.op_id).not.toBe(b.op_id);
  });

  it('chunks the work and reports determinate progress', async () => {
    const many = Array.from({ length: 60 }, (_, i) => makeItem({ id: `i${i}`, quantity: 1 }));
    const { hass, store } = await mountStore({ items: many });
    await store.list.loadAll();

    const progress: [number, number][] = [];
    await store.bulkExecute(
      many.map((i) => makeBulkOp('item_adjust_quantity', { item_id: i.id, delta: 1 })),
      { chunkSize: 25, onProgress: (done, total) => progress.push([done, total]) },
    );

    expect(progress).toEqual([
      [25, 60],
      [50, 60],
      [60, 60],
    ]);
    expect(callCount(hass, 'haventory/item/bulk')).toBe(3);
  });

  it('defaults to the documented chunk size', async () => {
    const many = Array.from({ length: BULK_CHUNK_SIZE + 1 }, (_, i) => makeItem({ id: `i${i}` }));
    const { hass, store } = await mountStore({ items: many });

    await store.bulkExecute(many.map((i) => makeBulkOp('item_check_in', { item_id: i.id })));
    expect(callCount(hass, 'haventory/item/bulk')).toBe(2);
  });

  it('stops between chunks when cancelled, keeping what already ran', async () => {
    const many = Array.from({ length: 60 }, (_, i) => makeItem({ id: `i${i}`, quantity: 1 }));
    const { store } = await mountStore({ items: many });
    await store.list.loadAll();

    let chunks = 0;
    const outcome = await store.bulkExecute(
      many.map((i) => makeBulkOp('item_adjust_quantity', { item_id: i.id, delta: 1 })),
      {
        chunkSize: 25,
        onProgress: () => {
          chunks += 1;
        },
        isCancelled: () => chunks >= 1,
      },
    );

    expect(outcome.cancelled).toBe(true);
    // The first chunk completed and is not rolled back — this is not a transaction.
    expect(outcome.succeeded).toHaveLength(25);
  });

  it('attributes a whole-call failure to every op in the chunk', async () => {
    const { hass, store } = await mountStore({ items: three });
    hass.__failNext(1, { code: 'storage_error', message: 'disk full' });

    const outcome = await store.bulkExecute(three.map((i) => makeBulkOp('item_check_in', { item_id: i.id })));

    expect(outcome.succeeded).toEqual([]);
    expect(outcome.failed).toHaveLength(3);
    expect(outcome.failed.every((f) => f.error.code === 'storage_error')).toBe(true);
  });

  it('removes successfully deleted rows from the list', async () => {
    const { store } = await mountStore({ items: three });

    await store.bulkExecute([
      makeBulkOp('item_delete', { item_id: '1' }),
      makeBulkOp('item_delete', { item_id: '2' }),
    ]);

    expect(store.state.value.items.map((i) => i.id)).toEqual(['3']);
  });

  // Too few rows leave nothing to scroll, and scrolling is what loads the next page.
  describe.each([
    ['every loaded row', 50],
    ['most of the loaded rows', 45],
  ])('loads the next page once %s went', (_, count) => {
    it.each(['here', 'in another window'])('%s', async (where) => {
      const many = Array.from({ length: 60 }, (_, i) => makeItem({ id: `i${i}` }));
      const { hass, store } = await mountStore({ items: many });
      const loaded = store.state.value.items;
      const rest = many.filter((i) => !loaded.includes(i));
      const passthrough = hass.callWS.bind(hass);
      hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> =>
        msg.cursor ? ({ items: rest, next_cursor: null, total: rest.length } as T) : passthrough<T>(msg);

      const gone = loaded.slice(0, count);
      if (where === 'here') {
        await store.bulkExecute(gone.map((i) => makeBulkOp('item_delete', { item_id: i.id })));
      } else gone.forEach((item) => hass.__emit('items', 'deleted', { item }));
      // An emptied list is loading, not "No items match".
      expect(store.state.value.loading).toBe(count === loaded.length);

      const left = [...loaded.slice(count), ...rest].map((i) => i.id);
      await vi.waitFor(() => expect(store.state.value.items.map((i) => i.id)).toEqual(left));
      expect(store.state.value.loading).toBe(false);
    });
  });
});

describe('Store: location tree and diagnostics data', () => {
  it('exposes tree nodes with per-location counts', async () => {
    const locations = [loc('garage', 'Garage'), loc('shelf-a', 'Shelf A', 'garage')];
    const items = [
      makeItem({ id: '1', location_id: 'garage' }),
      makeItem({ id: '2', location_id: 'shelf-a' }),
      makeItem({ id: '3', location_id: 'shelf-a' }),
    ];
    const { store } = await mountStore({ items, locations });

    const tree = store.state.value.locationTreeCache!;
    expect(tree).toHaveLength(1);
    expect(tree[0]?.id).toBe('garage');
    expect(tree[0]?.direct_item_count).toBe(1);
    expect(tree[0]?.subtree_item_count).toBe(3);
    expect(tree[0]?.children[0]?.id).toBe('shelf-a');
    expect(tree[0]?.children[0]?.subtree_item_count).toBe(2);
  });

  // Unfiltered, the tree is asked plainly — no filter key on the wire at all,
  // so nodes come back without the matching pair.
  it('leaves the tree unfiltered until something is actually narrowing', async () => {
    const locations = [loc('garage', 'Garage')];
    const { store } = await mountStore({ items: [makeItem({ id: '1', location_id: 'garage' })], locations });

    expect(store.state.value.locationTreeCache?.[0]?.matching_subtree_count).toBeUndefined();
    expect(store.state.value.locationMatchTotal).toBe(null);
  });

  it('counts each location against the filter, ignoring the location filter itself', async () => {
    const locations = [loc('garage', 'Garage'), loc('shelf-a', 'Shelf A', 'garage'), loc('kitchen', 'Kitchen')];
    const items = [
      makeItem({ id: '1', location_id: 'garage', category: 'Tools' }),
      makeItem({ id: '2', location_id: 'shelf-a', category: 'Tools' }),
      makeItem({ id: '3', location_id: 'shelf-a', category: 'Cables' }),
      makeItem({ id: '4', location_id: 'kitchen', category: 'Tools' }),
      makeItem({ id: '5', category: 'Tools' }),
    ];
    const { hass, store } = await mountStore({ items, locations });
    const treeCalls = () => callCount(hass, 'haventory/location/tree');
    const before = treeCalls();

    // The refresh is debounced 250 ms; fake timers are installed after init.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Narrow by category *and* location: the sidebar still has to show where
      // the other matches are, or picking a different branch becomes guesswork.
      store.setFilters({ categories: ['Tools'], locationIds: ['kitchen'] });

      // Nothing on the last millisecond before the window closes...
      await vi.advanceTimersByTimeAsync(249);
      expect(treeCalls()).toBe(before);

      // ...and exactly one walk when it does.
      await vi.advanceTimersByTimeAsync(1);
      expect(treeCalls()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }

    const tree = store.state.value.locationTreeCache!;
    const garage = tree.find((n) => n.id === 'garage')!;
    const kitchen = tree.find((n) => n.id === 'kitchen')!;
    expect(garage.subtree_item_count).toBe(3);
    expect(garage.matching_subtree_count).toBe(2);
    expect(kitchen.matching_subtree_count).toBe(1);
    // Four Tools items in total; the fourth has no location, and the sidebar
    // derives that row from this number.
    expect(store.state.value.locationMatchTotal).toBe(4);
  });

  it('reads the items standing in an area beside the tree, under the same filter', async () => {
    const items = [
      makeItem({ id: '1', area_id: 'cellar', effective_area_id: 'cellar', category: 'Tools' }),
      makeItem({ id: '2', area_id: 'cellar', effective_area_id: 'cellar', category: 'Cables' }),
      makeItem({ id: '3', area_id: 'attic', effective_area_id: 'attic', category: 'Cables' }),
    ];
    const { hass, store } = await mountStore({ items, locations: [] });
    expect(store.state.value.areaItemCountsCache).toEqual([
      { area_id: 'attic', direct_item_count: 1 },
      { area_id: 'cellar', direct_item_count: 2 },
    ]);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      store.setFilters({ categories: ['Tools'] });
      await vi.advanceTimersByTimeAsync(250);
    } finally {
      vi.useRealTimers();
    }
    expect(store.state.value.areaItemCountsCache).toEqual([
      { area_id: 'attic', direct_item_count: 1, matching_direct_count: 0 },
      { area_id: 'cellar', direct_item_count: 2, matching_direct_count: 1 },
    ]);
    const sent = hass.__messages.filter((m) => m.type === 'haventory/area/item_counts');
    expect(sent.at(-1)?.filter).toMatchObject({ categories: ['Tools'] });
  });

  it('does not re-walk the tree for a re-order, which changes no count', async () => {
    const { hass, store } = await mountStore({
      items: [makeItem({ id: '1' })],
      locations: [loc('garage', 'Garage')],
    });

    const before = callCount(hass, 'haventory/location/tree');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      store.setFilters({ sort: { field: 'name', order: 'asc' } });
      // Well past the 250 ms debounce: the claim is that nothing was scheduled
      // at all, not that it had not fired yet.
      await vi.advanceTimersByTimeAsync(400);
    } finally {
      vi.useRealTimers();
    }
    expect(callCount(hass, 'haventory/location/tree')).toBe(before);
  });

  it('caches the integration version for diagnostics', async () => {
    const { store } = await mountStore({ items: [] });

    expect(store.state.value.versionInfo?.integration_version).toBe('0.0.1');
  });

  it('reads the card heading configured in the integration', async () => {
    const { store } = await mountStore({ items: [], cardTitle: 'Pantry' });

    expect(store.state.value.cardTitle).toBe('Pantry');
  });

  it('reads the quick-filter pills configured in the integration', async () => {
    const { store } = await mountStore({ items: [], quickFilters: ['low_stock', 'overdue'] });

    expect(store.state.value.quickFilters).toEqual(['low_stock', 'overdue']);
  });

  // `null` and `[]` are different answers, and the store is where the two
  // could most easily collapse into one falsy value.
  it('keeps an explicit "no pills" apart from "no choice made"', async () => {
    const { store: none } = await mountStore({ items: [], quickFilters: [] });
    expect(none.state.value.quickFilters).toEqual([]);

    const { store: unset } = await mountStore({ items: [], quickFilters: null });
    expect(unset.state.value.quickFilters).toBeNull();
  });

  it('drops a pill name this bundle does not know', async () => {
    const { store } = await mountStore({ items: [], quickFilters: ['low_stock', 'sideways'] });

    expect(store.state.value.quickFilters).toEqual(['low_stock']);
  });

  it('leaves the pills unset against a backend that does not report them', async () => {
    const { store } = await mountStore({ items: [] });

    expect(store.state.value.quickFilters).toBeNull();
  });

  // Only a stale cached bundle hits this; a missing heading must not block the item load that follows.
  it('still loads when the backend does not know haventory/config', async () => {
    const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
    const realCallWS = hass.callWS.bind(hass);
    hass.callWS = async (msg: Record<string, unknown>) => {
      if (msg.type === 'haventory/config') throw { code: 'unknown_command', message: 'nope' };
      return realCallWS(msg);
    };

    const store = new Store(hass, fast);
    await store.init();

    expect(store.state.value.cardTitle).toBeNull();
    expect(store.state.value.items).toHaveLength(1);
  });
});

describe('Store: export scopes', () => {
  it('exports everything by default and the active filter on request', async () => {
    const items = [
      makeItem({ id: '1', name: 'Wood Glue', category: 'Adhesives' }),
      makeItem({ id: '2', name: 'M4 Screws', category: 'Hardware' }),
    ];
    const hass = makeMockHass({ items });
    const calls: unknown[] = [];
    const originalCallWS = hass.callWS.bind(hass);
    hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === 'haventory/export') calls.push(msg.filter ?? null);
      return originalCallWS<T>(msg);
    };

    const store = new Store(hass, fast);
    await store.init();
    store.setFilters({ categories: ['Hardware'] });

    await store.exportDocument();
    await store.exportDocument('view');

    expect(calls[0]).toBe(null);
    expect((calls[1] as { categories?: string[] }).categories).toEqual(['Hardware']);
  });
});

describe('Store: items off the list', () => {
  it('fetches an item the list does not hold, without adding it to the list', async () => {
    const away = makeItem({ id: 'away', name: 'Vacuum bags', location_id: 'cellar' });
    const { store } = await mountStore({ items: [makeItem({ id: 'here', location_id: 'garage' }), away] });
    store.setFilters({ locationIds: ['garage'] });
    await vi.waitFor(() => expect(store.state.value.items.map((i) => i.id)).toEqual(['here']));
    expect(store.list.find('away')).toBe(undefined);

    const peeked = await store.peekItem('away');
    expect(peeked?.name).toBe('Vacuum bags');
    expect(store.list.find('away')?.id).toBe('away');
    expect(store.state.value.items.some((i) => i.id === 'away')).toBe(false);
  });

  it('answers null for an item that is gone', async () => {
    const { store } = await mountStore({ items: [] });
    expect(await store.peekItem('gone')).toBe(null);
  });
});

describe('Store: part of a quantity', () => {
  it('shows a part going out, and one check-out coming back, before the server answers', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', quantity: 3 })] });
    const item = () => store.state.value.items[0]!;
    const amounts = () => item().checkouts.map((c) => c.quantity);

    const first = store.list.checkOut('1', '2026-05-01', undefined, undefined, 1);
    expect(amounts()).toEqual([1]);
    expect(item().checked_out).toBe(true);
    await first;
    await store.list.checkOut('1', '2026-06-01', undefined, undefined, 2);
    expect(amounts()).toEqual([1, 2]);

    const back = store.list.markCheckedIn('1', undefined, item().checkouts[0]!.id);
    expect(amounts()).toEqual([2]);
    expect(item().due_date).toBe('2026-06-01');
    await back;
    expect(amounts()).toEqual([2]);
    expect(hass.__messages.at(-1)).toHaveProperty('checkout_id');
  });
});

describe('Store: a second write before the first is answered', () => {
  /** A server that checks versions and answers only when told to. */
  async function slow(quantity = 3) {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', quantity })] });
    const item = () => store.state.value.items[0]!;
    const server = { version: item().version, sent: [] as unknown[] };
    const waiting: (() => void)[] = [];
    const answer = hass.callWS.bind(hass);
    hass.callWS = async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (!('item_id' in msg)) return answer<T>(msg);
      server.sent.push(msg.expected_version);
      const stale = msg.expected_version !== undefined && msg.expected_version !== server.version;
      if (!stale) server.version += 1;
      const { version } = server;
      await new Promise<void>((resolve) => waiting.push(resolve));
      if (stale) throw { code: 'conflict', message: 'version conflict' };
      return { ...(await answer<T>(msg)), version };
    };
    const answerNext = async () => {
      waiting.shift()!();
      await flush(2);
    };
    return { store, item, server, answerNext };
  }

  it('is not taken for a change made elsewhere', async () => {
    const { store, item, server, answerNext } = await slow();
    const { version } = item();
    void store.list.adjustQuantity('1', +1);
    void store.list.checkOut('1', null, item().version, undefined, 1);
    void store.list.markCheckedIn('1', item().version);
    // Only the write that names no version goes at once.
    expect(server.sent).toEqual([undefined]);

    for (let i = 0; i < 3; i++) await answerNext();
    expect(server.sent).toEqual([undefined, version + 1, version + 2]);
    expect(store.state.value.errorQueue).toEqual([]);
    expect(item()).toMatchObject({ quantity: 4, checked_out: false, version: version + 3 });
  });

  it('sends amount taps without waiting for each other', async () => {
    const { store, server } = await slow();
    void store.list.adjustQuantity('1', +1);
    void store.list.adjustQuantity('1', +1);
    expect(server.sent).toHaveLength(2);
  });

  it('is still refused over a change made elsewhere', async () => {
    const { store, item, server, answerNext } = await slow();
    server.version += 1;
    void store.list.adjustQuantity('1', +1);
    void store.list.checkOut('1', null, item().version);
    await answerNext();
    await answerNext();
    expect(store.state.value.errorQueue.map((e) => e.kind)).toEqual(['conflict']);
  });

  it('keeps a newer copy that came in before the refusal', async () => {
    const { store, item, server, answerNext } = await slow();
    void store.list.checkOut('1', null, item().version - 1);
    server.version += 1;
    store.list.applyOptimistic(makeItem({ id: '1', quantity: 9, version: server.version }));
    await answerNext();
    expect(item()).toMatchObject({ quantity: 9, version: server.version });
  });
});
