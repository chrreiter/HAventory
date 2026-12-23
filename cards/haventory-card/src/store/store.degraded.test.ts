import { describe, it, expect, vi } from 'vitest';
import { makeMockHass, makeItem, defined, mountStore, mountStoreWith, withFakeTimers } from '../test.utils';
import { Store, subscribeRetryDelayMs } from './store';

/**
 * A backend that goes away, returns or is not up yet, and a socket dropping under an idle surface: retries,
 * waits, messages and when it stops.
 */

/** Let queued microtasks and any zero-delay timers run. */
async function flush(rounds = 1): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Drain the microtasks a rejected `subscribeMessage` takes to reach the store, without firing the scheduled
 * re-subscribe.
 */
async function settleSubscribes(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Store: the backend going away and coming back', () => {
  const UNAVAILABLE = { code: 'storage_error', message: 'repository not initialized; run integration setup' };

  /** What a config-entry teardown puts on every open subscription. */
  function tearDown(hass: ReturnType<typeof makeMockHass>) {
    hass.__emit('items', 'unavailable', {});
    hass.__emit('locations', 'unavailable', {});
    hass.__emit('stats', 'unavailable', {});
  }

  it('re-opens the subscriptions a reload took away', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });
    expect(hass.__subscribeCalls).toHaveLength(4);

    tearDown(hass);
    await flush(3);

    // One more round, and live updates are back without the user touching
    // anything — a reload must not cost a manual refresh.
    expect(hass.__subscribeCalls).toHaveLength(8);
    expect(store.state.value.degraded.liveUpdates).toBe('live');
    expect(store.state.value.degraded.liveUpdatesReason).toBeNull();
    expect(store.state.value.connected.items).toBe(true);
    expect(store.state.value.errorQueue).toEqual([]);
    hass.__emit('items', 'created', { item: makeItem({ id: '9' }) });
    expect(store.state.value.items.map((i) => i.id)).toContain('9');
  });

  it('waits out the window in which the backend is still refusing', async () => {
    const { hass, store } = await mountStore({ items: [] });

    // Setup has not finished, so the first two re-subscribe rounds are refused
    // exactly the way a command is during a reload.
    hass.__failSubscribeNext(6, UNAVAILABLE);
    tearDown(hass);
    await settleSubscribes();
    expect(store.state.value.degraded.liveUpdates).toBe('retrying');
    expect(store.state.value.degraded.liveUpdatesReason).toBe('unavailable');

    await flush(6);

    expect(store.state.value.degraded.liveUpdates).toBe('live');
    expect(store.state.value.degraded.liveUpdatesReason).toBeNull();
    // Nothing reached the user: waiting out a reload is not an error.
    expect(store.state.value.errorQueue).toEqual([]);
  });

  it('re-reads the inventory once the backend answers again', async () => {
    // A backend that went away and came back re-read its store, and every event
    // in between went to a subscription that no longer existed.
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1', name: 'Before' })] });
    expect(store.state.value.items.map((i) => i.name)).toEqual(['Before']);

    hass.__setItems([makeItem({ id: '2', name: 'After' })]);
    tearDown(hass);
    await flush(4);

    expect(store.state.value.items.map((i) => i.name)).toEqual(['After']);
  });

  it('gives up once the budget is spent, and says what stopped', async () => {
    const { hass, store } = await mountStore({ items: [] });

    // Disabled or removed rather than reloading: nothing is coming back.
    hass.__failSubscribe(UNAVAILABLE);
    tearDown(hass);
    await flush(20);

    expect(store.state.value.degraded.liveUpdates).toBe('paused');
    expect(store.state.value.degraded.liveUpdatesReason).toBe('unavailable');
    expect(store.state.value.degraded.nextLiveRetryAt).toBeNull();
    expect(store.state.value.connected.items).toBe(false);
    // Reported once, when retrying is over — not on every attempt.
    expect(store.state.value.errorQueue.map((e) => e.code)).toEqual(['storage_error']);
    // The first round from init plus a bounded seven, four topics each.
    expect(hass.__subscribeCalls).toHaveLength(32);

    // The budget stays spent until something restarts it.
    await flush(6);
    expect(hass.__subscribeCalls).toHaveLength(32);
  });

  it('treats one teardown as one outage, however many topics report it', async () => {
    const { hass } = await mountStore({ items: [] });

    // All four topics carry the same signal; four re-subscribe rounds for one
    // reload would triple the load on a backend that is still starting up.
    tearDown(hass);
    await flush(3);

    expect(hass.__subscribeCalls).toHaveLength(8);
  });

  it('starts a fresh budget for a second teardown', async () => {
    const { hass, store } = await mountStore({ items: [] });

    tearDown(hass);
    await flush(3);
    expect(store.state.value.degraded.liveUpdates).toBe('live');

    // A dashboard open for days sees more than one reload; the second must not
    // inherit an exhausted budget from the first.
    hass.__failSubscribeNext(3, UNAVAILABLE);
    tearDown(hass);
    await flush(4);

    expect(store.state.value.degraded.liveUpdates).toBe('live');
    expect(store.state.value.errorQueue).toEqual([]);
  });
});

describe('subscribeRetryDelayMs', () => {
  it('backs off exponentially, and never past the ceiling on one wait', () => {
    const delays = [0, 1, 2, 3].map((attempt) => subscribeRetryDelayMs(attempt, 400));
    expect(delays).toEqual([400, 800, 1600, 3200]);
    // A base delay a host passed in cannot park live updates for hours.
    expect(subscribeRetryDelayMs(3, 60_000)).toBe(30_000);
  });

  it('declares the connection lost after consecutive transport failures', async () => {
    const { hass, store } = await mountStore({ items: [] });

    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    expect(store.state.value.degraded.connectionLost).toBe(false); // one failure is not an outage
    await store.reference.refreshStats().catch(() => undefined);
    expect(store.state.value.degraded.connectionLost).toBe(true);
  });

  it('does not treat a domain error as an outage', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    hass.__failNext(3, { code: 'validation_error', message: 'nope' });
    await store.list.adjustQuantity('1', 1);
    await store.list.adjustQuantity('1', 1);
    await store.list.adjustQuantity('1', 1);

    expect(store.state.value.degraded.connectionLost).toBe(false);
  });

  it('clears the degraded flags on an explicit refresh', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshStats().catch(() => undefined);
    expect(store.state.value.degraded.connectionLost).toBe(true);

    await store.refreshAll();
    expect(store.state.value.degraded.connectionLost).toBe(false);
  });

  it('re-subscribes on a refresh even when the re-read is refused', async () => {
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });
    const subscribesBefore = hass.__subscribeCalls.length;

    hass.__failNext(1, { code: 'storage_error', message: 'disk' });
    await expect(store.refreshAll()).rejects.toBeDefined();

    expect(hass.__subscribeCalls.length).toBeGreaterThan(subscribesBefore);
  });

  it('does not count the taxonomy catch-all toward an outage', async () => {
    // `unknown_error` came over the socket, so it is not an outage.
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    hass.__failNext(3, { code: 'unknown_error', message: 'boom' });
    await store.list.adjustQuantity('1', 1);
    await store.list.adjustQuantity('1', 1);
    await store.list.adjustQuantity('1', 1);

    expect(store.state.value.degraded.connectionLost).toBe(false);
    expect(store.state.value.errorQueue.map((e) => e.message)).toEqual(['boom', 'boom', 'boom']);
  });

  it('names a transport failure rather than borrowing the catch-all', async () => {
    // A call the socket never carried is reported as a connection problem, not "Unknown error".
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    hass.__failNext(1, { type: 'result', success: false, error: { code: 3, message: 'Connection lost' } });
    await store.list.adjustQuantity('1', 1);

    expect(store.state.value.errorQueue).toHaveLength(1);
    expect(store.state.value.errorQueue[0]?.code).toBe('connection_lost');
    expect(store.state.value.errorQueue[0]?.message).toContain('Could not reach Home Assistant');
  });

  it('queues one entry for an outage however many calls fail', async () => {
    // An outage shows one banner, not one per failed call.
    const { hass, store } = await mountStore({ items: [makeItem({ id: '1' })] });

    hass.__failNext(4, new Error('socket closed'));
    await store.list.adjustQuantity('1', 1);
    await store.list.adjustQuantity('1', 1);
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshVersion().catch(() => undefined);

    expect(store.state.value.errorQueue.map((e) => e.code)).toEqual(['connection_lost']);
    expect(store.state.value.degraded.connectionLost).toBe(true);

    // Dismissing it is not a permanent silence: the next failure says so again.
    store.errors.dismiss(defined(store.state.value.errorQueue[0], 'queued error').id);
    hass.__failNext(1, new Error('socket closed'));
    await store.list.adjustQuantity('1', 1);
    expect(store.state.value.errorQueue.map((e) => e.code)).toEqual(['connection_lost']);
  });
});

describe('Store: an idle surface going offline', () => {
  const backoff = { retryBaseMs: 10 };

  it(
    'says the connection is lost when the socket closes and stays closed',
    withFakeTimers(async () => {
      // An idle surface learns of an outage from the socket event.
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, backoff);

      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(5000);

      expect(store.state.value.degraded.connectionLost).toBe(true);
      // The degraded stack carries this one; nothing was refused, so nothing
      // belongs in the queue of refused operations.
      expect(store.state.value.errorQueue).toEqual([]);
    }),
  );

  it(
    'sits out a reconnect that lands inside the grace period',
    withFakeTimers(async () => {
      // Home Assistant reconnects by itself and a blip is over before anyone could
      // act on it. Announcing it at once would flash a banner and withdraw it.
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, backoff);

      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(500);
      expect(store.state.value.degraded.connectionLost).toBe(false);

      hass.__connectionReady();
      await vi.advanceTimersByTimeAsync(5000);

      expect(store.state.value.degraded.connectionLost).toBe(false);
    }),
  );

  it(
    'sits out a reconnect that lands on the three-second retry rung',
    withFakeTimers(async () => {
      // The grace period covers HA's retry ladder (0, +1, +3, +6 s), so a Wi-Fi roam shows no banner.
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, backoff);

      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(3_100);
      expect(store.state.value.degraded.connectionLost).toBe(false);

      hass.__connectionReady();
      await vi.advanceTimersByTimeAsync(5_000);

      expect(store.state.value.degraded.connectionLost).toBe(false);
    }),
  );

  it(
    'takes the banner back down when the socket returns',
    withFakeTimers(async () => {
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, backoff);

      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(5000);
      expect(store.state.value.degraded.connectionLost).toBe(true);

      hass.__connectionReady();
      await vi.advanceTimersByTimeAsync(300);

      expect(store.state.value.degraded.connectionLost).toBe(false);
    }),
  );

  it(
    'stops watching the socket once the store is disposed',
    withFakeTimers(async () => {
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, backoff);

      store.dispose();
      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(5000);

      expect(store.state.value.degraded.connectionLost).toBe(false);
    }),
  );
});

describe('Store: a card that stays open while Home Assistant restarts', () => {
  // HA re-issues the subscriptions itself on reconnect, and keeps it to itself when they are refused.
  it(
    'opens its subscriptions again once the integration answers',
    withFakeTimers(async () => {
      const { hass, store } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, { retryBaseMs: 10 });
      const REFUSED = { code: 'unknown_command', message: 'Unknown command.' };
      const before = hass.__subscribeCalls.length;

      hass.__failNext(6, REFUSED);
      hass.__failSubscribeNext(4, REFUSED);
      hass.__setItems([makeItem({ id: '1' }), makeItem({ id: '2' })]);
      hass.__reconnect();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(hass.__subscribeCalls.length).toBeGreaterThan(before);
      expect(store.state.value.degraded.liveUpdates).toBe('live');
      expect(store.state.value.items.map((i) => i.id).sort()).toEqual(['1', '2']);
      expect(store.state.value.errorQueue).toEqual([]);
    }),
  );

  it(
    'keeps the subscriptions Home Assistant restored after a dropped connection',
    withFakeTimers(async () => {
      const { hass } = await mountStoreWith({ items: [makeItem({ id: '1' })] }, { retryBaseMs: 10 });
      const before = hass.__subscribeCalls.length;

      hass.__reconnect();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(hass.__subscribeCalls.length).toBe(before);
    }),
  );
});

describe('Store: a card built while the backend cannot answer', () => {
  const backoff = { retryBaseMs: 10 };
  // On reconnect a restarting instance refuses every command, so the first load fails and the recovery routes
  // must still open.
  const REFUSED = { code: 'unknown_command', message: 'Unknown command.' };

  it(
    'still watches the socket after a first load that failed',
    withFakeTimers(async () => {
      const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
      hass.__failNext(50, REFUSED);
      const store = new Store(hass, backoff);
      await store.init().catch(() => undefined);

      // Driving the watch is the only honest proof it was attached.
      hass.__disconnect();
      await vi.advanceTimersByTimeAsync(6_000);

      expect(store.state.value.degraded.connectionLost).toBe(true);
    }),
  );

  it(
    'still opens the subscriptions after a first load that failed',
    withFakeTimers(async () => {
      const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
      hass.__failNext(50, REFUSED);
      const store = new Store(hass, backoff);
      await store.init().catch(() => undefined);

      expect(hass.__subscribeCalls).toContain('items');
    }),
  );

  it(
    'waits out a subscribe refused because the command is not registered yet',
    withFakeTimers(async () => {
      const hass = makeMockHass({ items: [makeItem({ id: '1' })] });
      hass.__failSubscribeNext(4, REFUSED);
      const store = new Store(hass, backoff);
      await store.init();

      // Retrying, not paused: an unregistered command says the backend is early,
      // and pausing would ask the user to act on something that fixes itself.
      expect(store.state.value.degraded.liveUpdates).toBe('retrying');
      expect(store.state.value.degraded.liveUpdatesReason).toBe('unavailable');
      expect(store.state.value.errorQueue).toEqual([]);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(store.state.value.degraded.liveUpdates).toBe('live');
    }),
  );

  it(
    'reads the inventory once the backend starts answering',
    withFakeTimers(async () => {
      // The refused subscribe retries on its own and re-reads everything, area names included (the registry
      // watch never catches up itself).
      const hass = makeMockHass({
        items: [makeItem({ id: '1' })],
        areas: [{ id: 'kitchen', name: 'Kitchen' }],
      });
      // Exactly the commands `init` sends at once; the empty-list assertion below catches this going stale.
      hass.__failNext(9, REFUSED);
      // The subscribe is refused the same way the commands were: a restarting
      // instance has no `haventory/subscribe` registered yet either.
      hass.__failSubscribeNext(4, REFUSED);
      const store = new Store(hass, backoff);
      await store.init().catch(() => undefined);
      expect(store.state.value.items).toEqual([]);
      expect(store.state.value.areasCache).toBeNull();
      // Still loading and silent: a restart is waited out, not shown as an error over an empty inventory.
      expect(store.state.value.loading).toBe(true);
      expect(store.state.value.errorQueue).toEqual([]);

      await vi.advanceTimersByTimeAsync(60_000);

      expect(store.state.value.items.map((i) => i.id)).toEqual(['1']);
      expect(store.state.value.areasCache?.[0]?.name).toBe('Kitchen');
      expect(store.state.value.degraded.liveUpdates).toBe('live');
    }),
  );
});
