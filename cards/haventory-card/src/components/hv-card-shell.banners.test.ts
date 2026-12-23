/** Banners: conflicts and their ways out, and a connection that is lost or paused. */
import type { Store } from '../store/store';
import { all, defined, makeItem, settle } from '../test.utils';
import type { MockHass } from '../test.utils';
import { mountShell } from '../test.card-shell';
import type { HVCardShell } from './hv-card-shell';
import type { Item } from '../store/types';

/** The treatment the first queued entry is drawn with. */
const bannerKind = (sr: ShadowRoot) =>
  (sr.querySelector('[data-testid="banner-entry"]') as HTMLElement).shadowRoot
    ?.querySelector('[data-testid="banner"]')
    ?.getAttribute('data-kind');

describe('hv-card-shell: banners', () => {
  it('offers both recovery paths on a conflict', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'A' })] });
    store.errors.push(
      { code: 'conflict', message: 'version conflict' },
      { itemId: '1', changes: { name: 'B' } },
    );
    await settle(el);

    const banner = sr.querySelector('[data-testid="banner-entry"]') as HTMLElement;
    expect(banner.dataset.code).toBe('conflict');
    expect(sr.querySelector('[data-testid="banner-view-latest"]')).toBeTruthy();
    expect(sr.querySelector('[data-testid="banner-reapply"]')).toBeTruthy();

    (sr.querySelector('[data-testid="banner-dismiss"]') as HTMLButtonElement).click();
    await settle(el);
    expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
  });

  // A conflict shows the translated heading, not the backend's English version message.
  it('frames a refused save in words rather than in version numbers', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'A' })] });
    store.errors.push(
      { code: 'conflict', message: 'version conflict: expected 4, actual 5' },
      { itemId: '1', changes: { name: 'B' } },
    );
    await settle(el);

    const banner = (sr.querySelector('[data-testid="banner-entry"]') as HTMLElement).shadowRoot;
    expect(banner?.textContent).toContain('Someone else changed this item');
    expect(banner?.querySelector('[data-testid="banner-message"]')?.textContent).toBe('');
    expect(bannerKind(sr)).toBe('warning');
    expect(sr.querySelector('[data-testid="banner-view-latest"]')).toBeTruthy();
  });

  // A ± conflict has no item to re-apply against, and the banner still frames it.
  it('frames a refused quantity the same way, with no way back offered', async () => {
    const { el, store, sr } = await mountShell({
      items: [makeItem({ id: '1', name: 'A', quantity: 3 })],
    });
    store['ws'].adjustQuantity = async () => {
      throw { code: 'conflict', message: 'version conflict: expected 4, actual 5' };
    };

    await store.list.adjustQuantity('1', 1);
    await settle(el);

    const entry = sr.querySelector('[data-testid="banner-entry"]') as HTMLElement;
    expect(entry.dataset.code).toBe('conflict');
    expect(entry.shadowRoot?.textContent).toContain('Someone else changed this item');
    expect(entry.shadowRoot?.querySelector('[data-testid="banner-message"]')?.textContent).toBe('');
    // Down to the tone: one event, one treatment, whether or not the row it
    // happened on can be named.
    expect(bannerKind(sr)).toBe('warning');
    expect(sr.querySelector('[data-testid="banner-view-latest"]')).toBe(null);
    // The queue still carries the backend's sentence; only the banner drops it.
    expect(store.state.value.errorQueue[0]?.message).toBe('version conflict: expected 4, actual 5');
  });

  it('re-applies the rejected change against the newer server version', async () => {
    // Re-apply sends no expectedVersion, so it lands on top of the other client's write.
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'A' })] });
    store.errors.push(
      { code: 'conflict', message: 'version conflict' },
      { itemId: '1', changes: { name: 'B' } },
    );
    await settle(el);

    hass.__setConflict(false);
    (sr.querySelector('[data-testid="banner-reapply"]') as HTMLButtonElement).click();
    await settle(el);

    expect(store.state.value.items.find((i) => i.id === '1')?.name).toBe('B');
    expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
  });

  it('re-reads the item behind a conflict when asked for the latest', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'A' })] });
    store.errors.push(
      { code: 'conflict', message: 'version conflict' },
      { itemId: '1', changes: { name: 'B' } },
    );
    await settle(el);
    const before = hass.__calls.length;

    (sr.querySelector('[data-testid="banner-view-latest"]') as HTMLButtonElement).click();
    await settle(el);

    expect(hass.__calls.slice(before)).toContain('haventory/item/get');
    expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
  });

  it('renders a code it does not know as the ordinary failure', async () => {
    // An unhandled code from an older backend (`rate_limited`) still reaches the user.
    const { el, store, sr } = await mountShell({ items: [] });
    store.errors.push({ code: 'rate_limited', message: 'rate limit exceeded; retry later' });
    await settle(el);

    const entry = sr.querySelector('[data-testid="banner-entry"]') as HTMLElement;
    expect(entry.dataset.code).toBe('rate_limited');
    expect(entry.shadowRoot?.textContent).toContain('rate limit exceeded; retry later');
    // Nothing about it reads as a state of the card itself.
    expect(sr.querySelector('[data-testid="degraded-banners"]')).toBe(null);
  });

  it('renders a plain error without the conflict actions', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    store.errors.push({ code: 'storage_error', message: 'disk full' });
    await settle(el);

    expect((sr.querySelector('[data-testid="banner-entry"]') as HTMLElement).dataset.code).toBe(
      'storage_error',
    );
    expect(sr.querySelector('[data-testid="banner-view-latest"]')).toBe(null);
  });
});

// "View latest" shows the other member's copy in the open form; "Re-apply" keeps the typing and clears the
// failure.
describe("hv-card-shell: a conflict's ways out, in the open form", () => {
  const list = (sr: ShadowRoot) => sr.querySelector('hv-list') as HTMLElement;
  const sheet = (sr: ShadowRoot) => sr.querySelector('[data-testid="card-detail-sheet"]') as HTMLElement;
  /** Item 1's row, whatever order the list puts it in. */
  const rowOne = (sr: ShadowRoot) =>
    [...(list(sr).shadowRoot?.querySelectorAll('hv-list-row') ?? [])].find(
      (r) => (r as HTMLElement & { item: Item }).item.id === '1',
    ) as HTMLElement;
  const field = <T extends HTMLElement = HTMLInputElement>(form: HTMLElement | null, testid: string) =>
    (form?.shadowRoot?.querySelector(`[data-testid="${testid}"]`) as T | null) ?? null;

  /** The card's two forms on an item: the row's expander, and the phone's sheet. */
  const hosts = [
    {
      host: 'the wide inline editor',
      mobile: false,
      open: async (el: HVCardShell, sr: ShadowRoot) => {
        (rowOne(sr).shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
        await settle(el);
      },
      form: (sr: ShadowRoot) => list(sr).shadowRoot?.querySelector('hv-item-editor') as HTMLElement | null,
    },
    {
      host: 'the phone edit sheet',
      mobile: true,
      open: async (el: HVCardShell, sr: ShadowRoot) => {
        (rowOne(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
        await settle(el);
        (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-edit"]') as HTMLButtonElement).click();
        await settle(el);
      },
      form: (sr: ShadowRoot) =>
        sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]') as HTMLElement | null,
    },
  ];
  const [inline] = hosts as [(typeof hosts)[number]];

  const typeName = async (el: HVCardShell, form: HTMLElement | null, value: string) => {
    const name = field(form, 'editor-name')!;
    name.value = value;
    name.dispatchEvent(new Event('input'));
    await settle(el);
  };

  const save = async (el: HVCardShell, form: HTMLElement | null) => {
    field<HTMLButtonElement>(form, 'editor-save')!.click();
    await settle(el);
    await settle(el);
  };

  /** Wherever banners are drawn: on the page or in the sheet's footer, then in the inline form. */
  const drawn = (sr: ShadowRoot, testid: string) =>
    [sr, list(sr)].flatMap((root) => all(root, `[data-testid="${testid}"]`));
  const press = (sr: ShadowRoot, testid: string) => defined(drawn(sr, testid)[0]).click();

  /** The conflict is said once, by the banner with its ways out, and not again in the form's own line. */
  const expectSaidOnce = (sr: ShadowRoot, form: HTMLElement | null) => {
    const entries = drawn(sr, 'banner-entry');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.shadowRoot?.textContent).toContain('Someone else changed this item');
    expect(field(form, 'editor-error')).toBe(null);
  };

  const viewLatest = async (el: HVCardShell, sr: ShadowRoot) => {
    press(sr, 'banner-view-latest');
    await settle(el);
    await settle(el);
  };

  it.each(hosts)('shows the newer version in $host, with no error', async ({ mobile, open, form }) => {
    const { el, hass, sr } = await mountShell({
      items: [makeItem({ id: '1', name: 'Old', version: 4 })],
      mobile,
    });
    await open(el, sr);
    await typeName(el, form(sr), 'Mine');
    hass.__setConflict(true);
    await save(el, form(sr));
    expectSaidOnce(sr, form(sr));

    // What the other member saved, which reached the server but not this card.
    hass.__setConflict(false);
    hass.__setItems([makeItem({ id: '1', name: 'Theirs', version: 5 })]);
    await viewLatest(el, sr);

    expect(field(form(sr), 'editor-name')?.value).toBe('Theirs');
    expect(field(form(sr), 'editor-error')).toBe(null);
  });

  // The typing goes only in exchange for something newer to show.
  it.each([
    {
      when: 'the re-read fails',
      provoke: async (el: HVCardShell, store: Store, hass: MockHass, sr: ShadowRoot) => {
        hass.__setConflict(true);
        await save(el, inline.form(sr));
        store['ws'].getItem = async () => {
          throw new Error('socket closed');
        };
      },
    },
    {
      when: 'the banner is about another item',
      provoke: async (el: HVCardShell, store: Store) => {
        store.errors.push(
          { code: 'conflict', message: 'version conflict' },
          { itemId: '2', changes: { name: 'B' } },
        );
        await settle(el);
      },
    },
  ])('keeps the typing when $when', async ({ provoke }) => {
    const { el, store, hass, sr } = await mountShell({
      items: [makeItem({ id: '1', name: 'Old' }), makeItem({ id: '2', name: 'Other' })],
    });
    await inline.open(el, sr);
    await typeName(el, inline.form(sr), 'Mine');
    await provoke(el, store, hass, sr);

    await viewLatest(el, sr);

    expect(field(inline.form(sr), 'editor-name')?.value).toBe('Mine');
  });

  const reapply = async (el: HVCardShell, sr: ShadowRoot) => {
    press(sr, 'banner-reapply');
    await settle(el);
    await settle(el);
  };

  it.each(hosts)('says one conflict in $host however often Save is pressed', async ({ mobile, open, form }) => {
    const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile });
    await open(el, sr);
    await typeName(el, form(sr), 'Mine');
    hass.__setConflict(true);
    await save(el, form(sr));
    await save(el, form(sr));

    expectSaidOnce(sr, form(sr));
  });

  it.each(hosts)('leaves nothing in $host once the conflict is dismissed', async ({ mobile, open, form }) => {
    const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile });
    await open(el, sr);
    await typeName(el, form(sr), 'Mine');
    hass.__setConflict(true);
    await save(el, form(sr));

    press(sr, 'banner-dismiss');
    await settle(el);

    expect(drawn(sr, 'banner-entry')).toHaveLength(0);
    expect(field(form(sr), 'editor-error')).toBe(null);
    expect(field(form(sr), 'editor-name')?.value).toBe('Mine');
  });

  it.each(hosts)(
    'drops the refusal in $host once Re-apply lands, and only then',
    async ({ mobile, open, form }) => {
      const { el, store, hass, sr } = await mountShell({
        items: [makeItem({ id: '1', name: 'Old', version: 4 })],
        mobile,
      });
      await open(el, sr);
      await typeName(el, form(sr), 'Mine');
      hass.__setConflict(true);
      await save(el, form(sr));
      // Typed after the refusal: the retry does not carry it, and the form keeps it.
      await typeName(el, form(sr), 'Mine, and more');
      const expected: (number | undefined)[] = [];
      let land!: (item: Item) => void;
      store['ws'].updateItem = (_id, _changes, expectedVersion) => {
        expected.push(expectedVersion);
        return new Promise<Item>((resolve) => (land = resolve));
      };

      await reapply(el, sr);
      // Sent, not landed: the save still has not gone through.
      expect(field(form(sr), 'editor-error')?.textContent).toContain('Someone else changed this item');

      land(makeItem({ id: '1', name: 'Mine', version: 6 }));
      await settle(el);
      await settle(el);
      expect(field(form(sr), 'editor-error')).toBe(null);
      expect(field(form(sr), 'editor-name')?.value).toBe('Mine, and more');

      // Checked against the version the retry made, or the form conflicts with itself.
      store['ws'].updateItem = async (id, _changes, expectedVersion) => {
        expected.push(expectedVersion);
        return makeItem({ id, name: 'Mine, and more', version: 7 });
      };
      await save(el, form(sr));
      expect(expected).toEqual([undefined, 6]);
    },
  );

  it.each([
    {
      when: 'it is refused again',
      provoke: async (_el: HVCardShell, store: Store) => {
        store['ws'].updateItem = async () => {
          throw { code: 'storage_error', message: 'disk full' };
        };
      },
      sent: (store: Store) =>
        expect(store.state.value.errorQueue.map((e) => e.code)).toEqual(['storage_error']),
    },
    {
      when: 'it lands on another item',
      provoke: async (el: HVCardShell, store: Store, hass: MockHass) => {
        hass.__setConflict(false);
        // The other item's banner is the only one left to press.
        store.errors.dismiss(defined(store.state.value.errorQueue[0]).id);
        store.errors.push(
          { code: 'conflict', message: 'version conflict' },
          { itemId: '2', changes: { name: 'B' } },
        );
        await settle(el);
      },
      sent: (store: Store) => expect(store.state.value.items.find((i) => i.id === '2')?.name).toBe('B'),
    },
  ])('keeps the refusal in the form when Re-apply $when', async ({ provoke, sent }) => {
    const { el, store, hass, sr } = await mountShell({
      items: [makeItem({ id: '1', name: 'Old' }), makeItem({ id: '2', name: 'Other' })],
    });
    await inline.open(el, sr);
    await typeName(el, inline.form(sr), 'Mine');
    hass.__setConflict(true);
    await save(el, inline.form(sr));
    await provoke(el, store, hass);

    await reapply(el, sr);

    sent(store);
    expect(field(inline.form(sr), 'editor-error')?.textContent).toContain('Someone else changed this item');
  });
});

describe('hv-card-shell: degraded states', () => {
  const banner = (sr: ShadowRoot, testid: string) => sr.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

  it('shows nothing while everything is fine', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    expect(sr.querySelector('[data-testid="degraded-banners"]')).toBe(null);
  });

  it('says the connection is lost, and offers to reconnect', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshStats().catch(() => undefined);
    await settle(el);

    expect(banner(sr, 'degraded-offline')).toBeTruthy();
    (banner(sr, 'degraded-reconnect') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    expect(store.state.value.degraded.connectionLost).toBe(false);
  });

  it('says live updates are paused while a refused subscribe is being retried', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    // One round refused, so the store is mid-backoff when the card renders.
    hass.__failSubscribeNext(3, { code: 'storage_error', message: 'repository not initialized' });
    store.subscriptions.subscribeTopics();
    await el.updateComplete;
    await Promise.resolve();
    await Promise.resolve();
    await el.updateComplete;

    const paused = banner(sr, 'degraded-live-updates');
    expect(paused).toBeTruthy();
    expect(paused?.shadowRoot?.textContent).toContain('Live updates paused');
    expect(paused?.shadowRoot?.textContent).toContain('Retrying automatically');
    // Non-blocking: the list is still there and there is nothing to dismiss.
    expect(sr.querySelector('[data-testid="card-list"], [data-testid="card-table"]')).toBeTruthy();

    // The retry succeeds, so the indicator goes away on its own.
    await settle(el);
    await settle(el);
    expect(store.state.value.degraded.liveUpdates).toBe('live');
    expect(banner(sr, 'degraded-live-updates')).toBe(null);
  });

  it('offers a refresh once the automatic retries are spent', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    hass.__failSubscribe({ code: 'storage_error', message: 'repository not initialized' });
    store.subscriptions.subscribeTopics();
    for (let i = 0; i < 20; i++) await settle(el);

    expect(store.state.value.degraded.liveUpdates).toBe('paused');
    const paused = banner(sr, 'degraded-live-updates');
    expect(paused?.shadowRoot?.textContent).toContain('may be out of date until you refresh');

    hass.__failSubscribe(null);
    (banner(sr, 'degraded-live-refresh') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.degraded.liveUpdates).toBe('live');
    expect(banner(sr, 'degraded-live-updates')).toBe(null);
  });

  it('names the backend when HAventory itself went away', async () => {
    const { el, store, hass, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    hass.__failSubscribe({ code: 'storage_error', message: 'repository not initialized' });
    hass.__emit('items', 'unavailable', {});
    for (let i = 0; i < 20; i++) await settle(el);

    expect(store.state.value.degraded.liveUpdates).toBe('paused');
    const paused = banner(sr, 'degraded-live-updates');
    expect(paused?.shadowRoot?.textContent).toContain('HAventory is not available');
  });

  it('announces a wholesale reload after an import', async () => {
    const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    hass.__emit('items', 'reloaded', {});
    // The banner lives only while the refetch is in flight, so sample the first
    // render after the event, before the refetch settles.
    await el.updateComplete;
    expect(banner(sr, 'degraded-reloading')).toBeTruthy();
    await settle(el);
    expect(banner(sr, 'degraded-reloading')).toBeFalsy();
  });
});
