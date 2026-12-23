import { html, render } from 'lit';
import {
  FilterSurface,
  SEARCH_DEBOUNCE_MS,
  renderSearch,
  searchDebounce,
  searchDraftFor,
} from './filter-chrome';
import { defaultFilters } from '../store/store';
import type { Store } from '../store/store';
import type { StoreFilters } from '../store/types';

/** Just enough store for the two debounced writers to act on. */
function fakeStore(count: number | null = 7) {
  const patches: Partial<StoreFilters>[] = [];
  const priced: StoreFilters[] = [];
  const store = {
    state: { value: { filters: defaultFilters() } },
    setFilters: (patch: Partial<StoreFilters>) => patches.push(patch),
    list: {
      countMatching: (filters: StoreFilters) => {
        priced.push(filters);
        return Promise.resolve(count);
      },
    },
  };
  return { patches, priced, store: store as unknown as Store };
}

function draw(template: unknown) {
  const host = document.createElement('div');
  render(html`${template}`, host);
  return host;
}

describe('searchDebounce', () => {
  it('waits for the typing to stop before it touches the store', async () => {
    const { patches, store } = fakeStore();
    const emit = searchDebounce(() => store);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      emit('gl');
      emit('glu');
      emit('glue');
      // Still nothing on the last millisecond of the window...
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
      expect(patches).toEqual([]);

      // ...and one write, of the last thing typed, on the next one.
      await vi.advanceTimersByTimeAsync(1);
      expect(patches).toEqual([{ q: 'glue' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  // What a host reads to decide whether its draft or the store's query shows.
  it('is pending from the first keystroke until its write has gone out', async () => {
    const { patches, store } = fakeStore();
    const emit = searchDebounce(() => store);
    expect(emit.pending).toBe(false);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      emit('glue');
      expect(emit.pending).toBe(true);
      expect(searchDraftFor('glue', '', emit)).toBe('glue');

      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      expect(patches).toEqual([{ q: 'glue' }]);
      expect(emit.pending).toBe(false);
      expect(searchDraftFor('glue', '', emit)).toBe('');
      // Before a store is attached there is no query to follow.
      expect(searchDraftFor('glue', undefined, emit)).toBe('glue');
    } finally {
      vi.useRealTimers();
    }
  });

  // A debouncer built in a field initializer runs before HA supplies a store, so it must read the store lazily.
  it('reads the store per call rather than capturing it', async () => {
    let attached: Store | undefined;
    const emit = searchDebounce(() => attached);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { patches, store } = fakeStore();
      emit('glue');
      attached = store;
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      expect(patches).toEqual([{ q: 'glue' }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('renderSearch', () => {
  const box = (total: number | null, onInput: (q: string) => void = () => undefined) =>
    draw(renderSearch({ testid: 'search-input', draft: 'glue', total, onInput }));

  it('offers the whole inventory in the placeholder, and says so once counted', () => {
    expect((box(null).querySelector('input') as HTMLInputElement).placeholder).toBe('Search items');
    expect((box(3).querySelector('input') as HTMLInputElement).placeholder).toBe('Search all 3 items');
    expect((box(1).querySelector('input') as HTMLInputElement).placeholder).toBe('Search 1 item');
  });

  // "Search all 0 items" invites a search of nothing; an empty inventory gets
  // the plain wording, the same as a count that is not known yet.
  it('keeps the plain placeholder for an inventory with nothing in it', () => {
    expect((box(0).querySelector('input') as HTMLInputElement).placeholder).toBe('Search items');
  });

  it('shows the draft it is handed and reports every keystroke back', () => {
    const typed: string[] = [];
    const host = box(3, (q) => typed.push(q));
    const input = host.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('glue');
    expect(input.dataset.testid).toBe('search-input');

    input.value = 'wood';
    input.dispatchEvent(new Event('input'));
    expect(typed).toEqual(['wood']);
  });

  // The glyph carries no name, so the field has one that is not drawn.
  it('names the field for a reader who cannot see the magnifier', () => {
    expect(box(null).querySelector('.hv-sr-only')?.textContent).toBe('Search items');
  });
});

describe('FilterSurface', () => {
  const lowStock = { ...defaultFilters(), lowStockOnly: true };

  /** A phone surface over a panel that records what is asked of it. */
  function phone(count: number | null = 7) {
    const calls: string[] = [];
    const { patches, priced, store } = fakeStore(count);
    let panel: object | null = null;
    const host = {
      addController: () => undefined,
      removeController: () => undefined,
      requestUpdate: () => undefined,
      updateComplete: Promise.resolve(true),
      renderRoot: { querySelector: () => panel } as unknown as ParentNode,
    };
    const filters = new FilterSurface(
      host,
      () => store,
      () => calls.push('closed'),
    );
    const drawPanel = () => {
      panel = {
        clearAll: () => calls.push('clearAll'),
        apply: () => calls.push('apply'),
        resetDraft: () => calls.push('resetDraft'),
      };
    };
    const head = () => draw(filters.renderHead({ rowClass: 'sheet-head', testids: { clear: 'clear' } }));
    const foot = () =>
      draw(
        filters.renderFooter({
          prefix: 'sheet',
          rowClass: 'sheet-footer',
          slot: 'footer',
          cancelClass: 'cancel',
          applyClass: 'hv-pill large apply',
        }),
      );
    const panelEvent = (name: string, detail: unknown) =>
      draw(filters.renderPanel({ mobile: true })).firstElementChild?.dispatchEvent(
        new CustomEvent(name, { detail }),
      );
    return { filters, patches, priced, calls, drawPanel, head, foot, panelEvent };
  }

  const press = (host: HTMLElement, testid: string) =>
    (host.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
  const applyText = (host: HTMLElement) =>
    host.querySelector('[data-testid="sheet-apply"]')?.textContent?.trim();

  it('counts the staged set once the edits have stopped landing', async () => {
    const { filters, priced, head, foot, panelEvent } = phone(2);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      filters.startStaging();
      expect(head().textContent).toContain('0 active');
      panelEvent('stage', { filters: lowStock });
      expect(head().textContent).toContain('1 active');
      expect(priced).toEqual([]);
      expect(applyText(foot())).toBe('Show items');

      await vi.advanceTimersByTimeAsync(150);
      expect(priced).toEqual([lowStock]);
      expect(applyText(foot())).toBe('Show 2 items');
    } finally {
      vi.useRealTimers();
    }
  });

  // A store that cannot answer leaves the button on its uncounted wording
  // rather than claiming a number.
  it('claims no count the store could not give', async () => {
    const { filters, priced, foot } = phone(null);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      filters.startStaging();
      await vi.advanceTimersByTimeAsync(150);
      expect(priced).toHaveLength(1);
      expect(applyText(foot())).toBe('Show items');
    } finally {
      vi.useRealTimers();
    }
  });

  // The panel does not exist on the render that first draws these rows, so a
  // reference captured there would leave the buttons doing nothing.
  it('resolves the panel its buttons act on per click', () => {
    const { calls, drawPanel, head, foot } = phone();
    const rows = { head: head(), foot: foot() };
    drawPanel();

    press(rows.head, 'clear');
    press(rows.foot, 'sheet-apply');
    press(rows.foot, 'sheet-cancel');

    expect(calls).toEqual(['clearAll', 'apply', 'resetDraft', 'closed']);
  });

  it('writes an applied set, forgets the staged one and closes', () => {
    const { filters, patches, calls, head, panelEvent } = phone();
    filters.startStaging();
    panelEvent('stage', { filters: lowStock });
    panelEvent('apply', lowStock);

    expect(patches).toEqual([lowStock]);
    expect(calls).toEqual(['closed']);
    expect(head().textContent).toContain('0 active');
  });

  it('names and dresses each surface the way that surface asked', () => {
    const { filters, foot, head } = phone();
    const row = foot().firstElementChild as HTMLElement;
    expect(row.getAttribute('slot')).toBe('footer');
    expect([...row.classList]).toEqual(['sheet-footer']);
    expect(row.hasAttribute('data-testid')).toBe(false);

    const sheet = head().firstElementChild as HTMLElement;
    expect([...sheet.classList]).toEqual(['hv-sheet-head', 'filters', 'sheet-head']);
    expect(sheet.hasAttribute('data-testid')).toBe(false);
    const panel = draw(
      filters.renderHead({ rowClass: 'panel-head', testids: { row: 'row', count: 'count', clear: 'clear' } }),
    );
    expect(panel.querySelector('[data-testid="row"] [data-testid="count"]')?.textContent).toBe('0 active');
  });
});
