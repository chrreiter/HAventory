import './haventory-panel';
import { loadRuntime } from './runtime-loader';
import { componentCss, makeItem, makeMockHass, mountComponent, q, settle, stubViewport } from './test.utils';
import { COLUMN_PREFS_STORAGE_KEY, DEFAULT_COLUMNS } from './store/columns';
import type { HAventoryPanel } from './haventory-panel';

// A host draws only its placeholder until the lazy runtime is in; `host-placeholder.test.ts` covers the wait.
await loadRuntime();

type Panel = HAventoryPanel & { updateComplete: Promise<unknown> };
type FullView = HTMLElement & {
  store?: unknown;
  heading: string;
  columns: string[];
  quickFilters: string[] | null;
  embedded: boolean;
  open: boolean;
  narrow: boolean;
};

async function mountPanel(
  opts: {
    items?: ReturnType<typeof makeItem>[];
    cardTitle?: string;
    config?: Record<string, unknown> | null;
    narrow?: boolean;
    withHass?: boolean;
    quickFilters?: string[] | null;
  } = {},
) {
  const { el, sr } = await mountComponent<Panel>('haventory-panel', {
    ...(opts.config !== undefined ? { panel: { config: opts.config } } : {}),
    ...(opts.narrow ? { narrow: true } : {}),
    ...(opts.withHass !== false
      ? {
          hass: makeMockHass({
            items: opts.items ?? [],
            cardTitle: opts.cardTitle,
            quickFilters: opts.quickFilters,
          }),
        }
      : {}),
  });
  return { el, sr, view: () => q<FullView>(sr, '[data-testid="panel-full-view"]')! };
}

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

// `haventory-panel`, the card's sibling host for HA's custom-panel loader, with the full view embedded.
describe('haventory-panel: the surface', () => {
  // Home Assistant pads its wrapper by the insets; at full height the bulk bar lands under the navigation bar.
  it('takes the system bars off its height', () => {
    const css = componentCss('haventory-panel');
    expect(css).toMatch(
      /--hv-page-insets: calc\(var\(--safe-area-inset-top, 0px\) \+ var\(--safe-area-inset-bottom, 0px\)\)/,
    );
    expect(css).toContain('height: calc(100dvh - var(--hv-page-insets))');
  });

  it('renders the extended view embedded and already open', async () => {
    const { view } = await mountPanel();
    expect(view()).toBeTruthy();
    expect(view().embedded).toBe(true);
    expect(view().open).toBe(true);
  });

  it.each([
    ['forwards the frontend narrow flag so the view can offer the menu button', { narrow: true }, true],
    ['leaves narrow off by default', {}, false],
  ])('%s', async (_title, opts, narrow) => {
    const { view } = await mountPanel(opts);
    expect(view().narrow).toBe(narrow);
  });
});

// A panel has no Lovelace config, so only the options flow narrows its pills.
describe('haventory-panel: quick-filter pills', () => {
  it.each([
    ['offers every pill while the integration has no opinion', { quickFilters: null }, null],
    [
      'narrows to the pills the integration chose',
      { quickFilters: ['low_stock', 'overdue'] },
      ['low_stock', 'overdue'],
    ],
    ['honours an integration that wants no pills at all', { quickFilters: [] }, []],
    ['offers every pill before the store has answered', { withHass: false }, null],
  ])('%s', async (_title, opts, expected) => {
    const { el, view } = await mountPanel(opts);
    await settle(el);
    expect(view().quickFilters).toEqual(expected);
  });
});

describe('haventory-panel: heading', () => {
  it('takes the title the panel was registered with', async () => {
    const { view } = await mountPanel({ config: { title: 'Garage' }, cardTitle: 'Pantry' });
    expect(view().heading).toBe('Garage');
  });

  it.each([
    ['falls back to the integration name when the panel carries no title', { config: {} }],
    ['falls back when there is no panel object at all', {}],
    ['ignores a title that is not a string', { config: { title: 42 } }],
  ])('%s', async (_title, opts) => {
    const { el, view } = await mountPanel({ ...opts, cardTitle: 'Pantry' });
    await settle(el);
    expect(view().heading).toBe('Pantry');
  });

  it('shows the default before anything has answered', async () => {
    const { view } = await mountPanel({ withHass: false });
    expect(view().heading).toBe('HAventory');
  });
});

describe('haventory-panel: store lifecycle', () => {
  it('builds the store from hass and hands it to the view', async () => {
    const { view } = await mountPanel({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    expect(view().store).toBeTruthy();
  });

  it('renders without a store until hass arrives', async () => {
    const { el, view } = await mountPanel({ withHass: false });
    expect(view().store).toBeUndefined();

    el.hass = makeMockHass({ items: [] });
    await settle(el);
    expect(view().store).toBeTruthy();
  });

  // Home Assistant hands a fresh `hass` object down on every state change; a
  // store rebuilt each time would drop the subscriptions and the loaded page.
  it('keeps the same store across hass updates', async () => {
    const { el } = await mountPanel();
    const first = (el as unknown as { store: unknown }).store;

    el.hass = makeMockHass({ items: [makeItem({ id: '2' })] });
    await settle(el);

    expect((el as unknown as { store: unknown }).store).toBe(first);
  });

  it('drops its state subscription when it leaves the DOM, and takes it back', async () => {
    const { el } = await mountPanel();
    el.remove();
    await el.updateComplete;
    expect((el as unknown as { _storeUnsub?: unknown })._storeUnsub).toBeUndefined();

    document.body.appendChild(el);
    await el.updateComplete;
    expect((el as unknown as { _storeUnsub?: unknown })._storeUnsub).toBeTruthy();
  });
});

describe('haventory-panel: host-owned surfaces', () => {
  const raise = (view: FullView, id: string) =>
    view.dispatchEvent(new CustomEvent('menu-action', { detail: { id }, bubbles: true, composed: true }));

  it('opens the column picker when the view asks for it, and persists the choice', async () => {
    const { el, sr, view } = await mountPanel();
    const picker = () => sr.querySelector('hv-column-picker') as HTMLElement & { open: boolean };
    expect(picker().open).toBe(false);

    raise(view(), 'columns');
    await settle(el);
    expect(picker().open).toBe(true);

    picker().dispatchEvent(
      new CustomEvent('change', { detail: { columns: ['location'] }, bubbles: true, composed: true }),
    );
    await settle(el);

    expect(view().columns).toEqual(['location']);
    expect(JSON.parse(localStorage.getItem(COLUMN_PREFS_STORAGE_KEY) ?? '{}')).toEqual({
      expanded: ['location'],
    });
  });

  it('starts the table from the columns saved last time', async () => {
    localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, JSON.stringify({ expanded: ['category'] }));
    const { view } = await mountPanel();
    expect(view().columns).toEqual(['category']);
  });

  it('closes the picker on cancel without changing anything', async () => {
    const { el, sr, view } = await mountPanel();
    raise(view(), 'columns');
    await settle(el);

    sr.querySelector('hv-column-picker')!.dispatchEvent(
      new CustomEvent('cancel', { bubbles: true, composed: true }),
    );
    await settle(el);

    expect((sr.querySelector('hv-column-picker') as HTMLElement & { open: boolean }).open).toBe(false);
    expect(view().columns).toEqual([...DEFAULT_COLUMNS]);
  });

  it('downloads an export for the scope the menu asked for', async () => {
    for (const [id, scope, name] of [
      ['export-all', 'all', /^HAventory-backup-\d{4}-\d\d-\d\dT\d{6}\.json$/],
      ['export-view', 'view', /^HAventory-view-\d{4}-\d\d-\d\dT\d{6}\.json$/],
    ] as const) {
      const { el, view } = await mountPanel({ items: [makeItem({ id: '1' })] });
      const downloads: { filename: string; text: string }[] = [];
      el.surfaces.download = (filename, text) => {
        downloads.push({ filename, text });
      };
      const scopes: unknown[] = [];
      const store = (el as unknown as { store: { exportDocument: (s: unknown) => Promise<unknown> } }).store;
      const real = store.exportDocument.bind(store);
      store.exportDocument = (s: unknown) => {
        scopes.push(s);
        return real(s);
      };

      raise(view(), id);
      await settle(el);
      await settle(el);

      expect(scopes, id).toEqual([scope]);
      expect(downloads, id).toHaveLength(1);
      expect(downloads[0]?.filename, id).toMatch(name);
      document.body.innerHTML = '';
    }
  });

  // An Android app without the bridge is told about the click and then fetches the address itself.
  it('keeps an export readable after the click, and releases it later', async () => {
    const { el } = await mountPanel();
    const revoked: string[] = [];
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:export',
      revokeObjectURL: (url: string) => revoked.push(url),
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      el.surfaces.download('haventory-export.json', '{}');
      vi.advanceTimersByTime(10_000);
      expect(click).toHaveBeenCalledTimes(1);
      expect(revoked).toEqual([]);
      vi.runAllTimers();
      expect(revoked).toEqual(['blob:export']);
    } finally {
      vi.useRealTimers();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('hands the Android app the file and its name instead of clicking a link', async () => {
    const { el } = await mountPanel();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const message = await new Promise<string>((resolve) => {
        window.externalAppV2 = { postMessage: resolve };
        el.surfaces.download('HAventory-backup.json', '{"name":"Küche"}');
      });
      const { type, payload } = JSON.parse(message);
      expect(type).toBe('externalBus');
      expect(payload).toMatchObject({ type: 'handleBlob', filename: 'HAventory-backup.json' });
      const [head, body] = payload.data.split(',');
      expect(head).toBe('data:application/json;base64');
      expect(Buffer.from(body, 'base64').toString('utf8')).toBe('{"name":"Küche"}');
      expect(click).not.toHaveBeenCalled();
    } finally {
      delete window.externalAppV2;
      click.mockRestore();
    }
  });

  it('says so when an export fails', async () => {
    const { el, view } = await mountPanel();
    const store = (el as unknown as { store: { exportDocument: () => Promise<unknown> } }).store;
    store.exportDocument = () => Promise.reject(new Error('storage_error'));

    raise(view(), 'export-all');
    await settle(el);
    await settle(el);

    expect(view().shadowRoot?.querySelector('[data-testid="banner-entry"]')).toBeTruthy();
  });

  it('refreshes the caches when the menu asks', async () => {
    const { el, view } = await mountPanel();
    const store = (el as unknown as { store: { refreshAll: () => Promise<unknown> } }).store;
    let refreshes = 0;
    store.refreshAll = () => {
      refreshes += 1;
      return Promise.resolve();
    };

    raise(view(), 'refresh');
    await settle(el);

    expect(refreshes).toBe(1);
  });

  it('does nothing for an action no surface here owns', async () => {
    const { el, sr, view } = await mountPanel();
    raise(view(), 'not-a-surface');
    await settle(el);

    expect((sr.querySelector('hv-column-picker') as HTMLElement & { open: boolean }).open).toBe(false);
    expect(view()).toBeTruthy();
  });
});

describe('haventory-panel: the shared dialog surfaces', () => {
  const raise = (view: FullView, detail: Record<string, unknown>) =>
    view.dispatchEvent(new CustomEvent('menu-action', { detail, bubbles: true, composed: true }));
  const dialog = (sr: ShadowRoot, testid: string) =>
    sr.querySelector(`[data-testid="${testid}"]`) as HTMLElement & { open: boolean; tab?: string };

  it('confirms a delete raised by the view, then sends the version-checked delete', async () => {
    const { el, sr, view } = await mountPanel({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    await settle(el);
    const deletes: unknown[][] = [];
    const store = (el as unknown as { store: { list: { deleteItem: (...args: unknown[]) => Promise<void> } } })
      .store;
    store.list.deleteItem = (...args: unknown[]) => {
      deletes.push(args);
      return Promise.resolve();
    };

    view().dispatchEvent(
      new CustomEvent('request-delete', { detail: { itemId: '1' }, bubbles: true, composed: true }),
    );
    await settle(el);

    const confirm = dialog(sr, 'host-confirm');
    expect(confirm.open).toBe(true);
    expect((confirm as unknown as { heading: string }).heading).toContain('Hammer');
    expect(deletes).toEqual([]);

    confirm.dispatchEvent(
      new CustomEvent('confirm', { detail: { choice: null }, bubbles: true, composed: true }),
    );
    await settle(el);

    expect(deletes).toEqual([['1', 1, undefined]]);
    expect(dialog(sr, 'host-confirm').open).toBe(false);
  });

  it('asks what happens to what a box holds, and sends that with the delete', async () => {
    const { el, sr, view } = await mountPanel({
      items: [makeItem({ id: 'box', name: 'Toolbox', content_count: 2 })],
    });
    await settle(el);
    const deletes: unknown[][] = [];
    const store = (el as unknown as { store: { list: { deleteItem: (...args: unknown[]) => Promise<void> } } })
      .store;
    store.list.deleteItem = (...args: unknown[]) => {
      deletes.push(args);
      return Promise.resolve();
    };

    view().dispatchEvent(
      new CustomEvent('request-delete', { detail: { itemId: 'box' }, bubbles: true, composed: true }),
    );
    await settle(el);
    const confirm = dialog(sr, 'host-confirm') as unknown as HTMLElement & {
      message: string;
      choices: { value: string }[];
    };
    expect(confirm.message).toContain('2 items');
    expect(confirm.choices.map((c) => c.value)).toEqual(['release', 'delete']);

    confirm.dispatchEvent(
      new CustomEvent('confirm', { detail: { choice: 'delete' }, bubbles: true, composed: true }),
    );
    await settle(el);

    expect(deletes).toEqual([['box', 1, 'delete']]);
  });

  it('lets a cancelled delete change nothing', async () => {
    const { el, sr, view } = await mountPanel({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    await settle(el);
    const deletes: unknown[] = [];
    const store = (el as unknown as { store: { list: { deleteItem: (...args: unknown[]) => Promise<void> } } })
      .store;
    store.list.deleteItem = (...args: unknown[]) => {
      deletes.push(args);
      return Promise.resolve();
    };

    view().dispatchEvent(
      new CustomEvent('request-delete', { detail: { itemId: '1' }, bubbles: true, composed: true }),
    );
    await settle(el);
    dialog(sr, 'host-confirm').dispatchEvent(new CustomEvent('cancel', { bubbles: true, composed: true }));
    await settle(el);

    expect(dialog(sr, 'host-confirm').open).toBe(false);
    expect(deletes).toEqual([]);
  });

  it('ignores a delete for an item that is already gone', async () => {
    const { el, sr, view } = await mountPanel();
    view().dispatchEvent(
      new CustomEvent('request-delete', { detail: { itemId: 'ghost' }, bubbles: true, composed: true }),
    );
    await settle(el);
    expect(dialog(sr, 'host-confirm').open).toBe(false);
  });

  // The sidebar's "+" beside Categories and Tags names this action with a tab.
  it('opens the organize dialog on the tab that was asked for', async () => {
    const { el, sr, view } = await mountPanel({ items: [makeItem({ id: '1', tags: ['metric'] })] });
    raise(view(), { id: 'organize', tab: 'tags' });
    await settle(el);
    expect(dialog(sr, 'host-organize').open).toBe(true);
    expect(dialog(sr, 'host-organize').tab).toBe('tags');
  });

  // The panel is itself the view a browse opens, so the new item opens in place.
  it('opens a new item in the view when Organize asks for one', async () => {
    const { el, sr, view } = await mountPanel({ items: [makeItem({ id: '1' })] });
    await settle(el);
    expect(view().shadowRoot?.querySelector('[data-testid="full-editor"]')).toBe(null);

    dialog(sr, 'host-organize').dispatchEvent(
      new CustomEvent('add-item', { detail: { tags: ['summer'] }, bubbles: true, composed: true }),
    );
    await settle(el);

    const editor = view().shadowRoot?.querySelector('[data-testid="full-editor"]');
    expect(editor?.shadowRoot?.querySelector('hv-chip-input')?.values).toEqual(['summer']);
  });

  it('defaults the organize dialog to Locations when no tab is named', async () => {
    const { el, sr, view } = await mountPanel();
    raise(view(), { id: 'organize' });
    await settle(el);
    expect(dialog(sr, 'host-organize').tab).toBe('locations');
  });

  it('opens the import sheet from the fresh-install empty state', async () => {
    const { el, sr, view } = await mountPanel({ items: [] });
    await settle(el);

    // The offer is real UI inside the view, not a synthetic event: what a fresh
    // install sees first has to actually work here.
    const offer = view().shadowRoot?.querySelector(
      '[data-testid="empty-action"][data-id="import"]',
    ) as HTMLButtonElement;
    expect(offer).toBeTruthy();
    offer.click();
    await settle(el);

    expect(dialog(sr, 'host-import').open).toBe(true);
  });

  it('opens diagnostics from the menu', async () => {
    const { el, sr, view } = await mountPanel();
    raise(view(), { id: 'diagnostics' });
    await settle(el);
    expect(dialog(sr, 'host-diagnostics').open).toBe(true);
  });

  // The panel shares the surfaces' one `matchMedia` subscription.
  it.each([
    ['hands every dialog the phone form on a phone viewport', true],
    ['keeps them centred on a desktop viewport', false],
  ])('%s', async (_title, phone) => {
    const restore = stubViewport(phone ? 390 : 1280);
    try {
      const { sr } = await mountPanel();
      for (const id of ['host-columns', 'host-confirm', 'host-organize', 'host-import', 'host-diagnostics']) {
        expect(dialog(sr, id).hasAttribute('mobile'), id).toBe(phone);
      }
    } finally {
      restore();
    }
  });
});

describe('haventory-panel: the ⋮ menu', () => {
  const ids = (view: FullView) =>
    ((view as unknown as { menuEntries: { id?: string }[] }).menuEntries ?? [])
      .map((e) => e.id)
      .filter(Boolean);

  // One builder serves the card's full view and the panel, so the two hosts
  // cannot drift apart on what the menu offers.
  it('offers the same entries as the card full view', async () => {
    const { view } = await mountPanel();
    expect(ids(view())).toEqual([
      'select-items',
      'organize',
      'columns',
      'refresh',
      'diagnostics',
      'export-all',
      'import',
    ]);
  });

  // A phone's toolbar drops its column-picker button, so this menu entry must stay.
  it('keeps the columns entry on a phone held sideways, where the toolbar button is gone', async () => {
    const restore = stubViewport(667);
    try {
      const { sr, view } = await mountPanel();
      expect(ids(view())).toContain('columns');
      expect(view().shadowRoot?.querySelector('[data-testid="columns-expanded"]')).toBe(null);
      expect(sr.querySelector('[data-testid="host-columns"]')).toBeTruthy();
    } finally {
      restore();
    }
  });

  // The filtered export would be the whole inventory again, so it is not offered
  // until a filter is on — same rule the card's menu follows.
  it('offers the filtered export only once something is filtered', async () => {
    const { el, view } = await mountPanel({ items: [makeItem({ id: '1', name: 'Hammer' })] });
    await settle(el);
    const entry = () =>
      (view() as unknown as { menuEntries: { id?: string; disabled?: boolean }[] }).menuEntries.find(
        (e) => e.id === 'export-view',
      );
    expect(entry()).toBeUndefined();

    const store = (el as unknown as { store: { setFilters: (p: unknown) => void } }).store;
    store.setFilters({ q: 'hammer' });
    await settle(el);

    expect(entry()).toBeTruthy();
    expect(entry()?.disabled).toBeUndefined();
  });
});

// The panel renders nothing but the embedded full view, so a failure that is
// invisible there is invisible on the whole sidebar page.
describe('haventory-panel: failures reach the page', () => {
  it('shows a refused operation on the page itself', async () => {
    const { el, view } = await mountPanel({ items: [makeItem({ id: '1' })] });
    const store = view().store as { errors: { push: (e: { code: string; message: string }) => void } };
    store.errors.push({ code: 'storage_error', message: 'disk full' });
    await settle(el);

    const entry = view().shadowRoot?.querySelector('[data-testid="banner-entry"]') as HTMLElement | null;
    expect(entry?.shadowRoot?.textContent).toContain('disk full');
    // What the banner's actions do is pinned in hv-full-view's own suite; what
    // matters here is that the panel has them at all.
    expect(view().shadowRoot?.querySelector('[data-testid="banner-dismiss"]')).toBeTruthy();
  });
});
