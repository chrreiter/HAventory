import { html } from 'lit';
import './hv-list';
import { LIST_ROW_ESTIMATE_PX } from './hv-list';
import type { HVList } from './hv-list';
import { makeItem, mountComponent } from '../test.utils';

async function mount(props: Partial<HVList> = {}) {
  const { el } = await mountComponent<HVList>('hv-list', {
    items: [makeItem({ id: 'a', name: 'A' }), makeItem({ id: 'b', name: 'B' })],
    ...props,
  });
  return el;
}

const many = (n: number) => Array.from({ length: n }, (_, i) => makeItem({ id: `i${i}`, name: `Item ${i}` }));

/** jsdom lays nothing out, so the test supplies the scroller's position and height. */
async function scrollTo(el: HVList, top: number, height = 600) {
  const scroller = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => height });
  scroller.dispatchEvent(new Event('scroll'));
  await el.updateComplete;
}

afterEach(() => {
  document.body.innerHTML = '';
});

// Infinite scroll on the standard card hangs off this one event: the list
// reports how far down the scroller is and the shell decides whether to fetch
// the next page. Nothing else in the card asserts the ratio it reports.
describe('hv-list: paging', () => {
  it('reports how far down the rows the viewport reaches', async () => {
    const el = await mount({ items: many(200) });
    const ratios: number[] = [];
    el.addEventListener('near-end', (e) => ratios.push((e as CustomEvent).detail.ratio));

    await scrollTo(el, 0);
    await scrollTo(el, 200 * LIST_ROW_ESTIMATE_PX - 600);

    expect(ratios[0]).toBeLessThan(0.7);
    expect(ratios[1]).toBe(1);
  });
});

// Every loaded row in the DOM made a wall tablet's card stutter after a few
// pages of scrolling.
describe('hv-list: the row window', () => {
  const rowIds = (el: HVList) =>
    [...(el.shadowRoot?.querySelectorAll('hv-list-row') ?? [])].map((r) => (r as HTMLElement).dataset.itemId);

  it('renders only the rows near the viewport of a long list', async () => {
    const el = await mount({ items: many(10_000) });
    const ids = rowIds(el);
    expect(ids.length).toBeGreaterThan(5);
    expect(ids.length).toBeLessThan(100);

    await scrollTo(el, 5_000 * LIST_ROW_ESTIMATE_PX);
    expect(rowIds(el)).toContain('i5000');
    expect(rowIds(el).length).toBeLessThan(100);
  });

  // The form holds what the user typed; rebuilding it would throw that away.
  it('keeps an open editor, and what was typed into it, through a scroll away and back', async () => {
    const el = await mount({
      items: many(10_000),
      editingItemId: 'i3',
      editorTemplate: (id) => html`<input data-testid="stub-editor" data-for=${String(id)} />`,
    });
    const input = el.shadowRoot?.querySelector('[data-testid="stub-editor"]') as HTMLInputElement;
    // Focus pins the row too, so the editor is held twice over while the user types.
    input.focus();
    input.value = 'half-typed note';

    await scrollTo(el, 5_000 * LIST_ROW_ESTIMATE_PX);
    expect(rowIds(el)).toContain('i5000');
    expect(el.shadowRoot?.querySelectorAll('[data-testid="stub-editor"]')).toHaveLength(1);
    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')).toBe(input);
    expect(el.shadowRoot?.activeElement).toBe(input);

    await scrollTo(el, 0);
    expect(el.shadowRoot?.activeElement).toBe(input);
    const editors = el.shadowRoot?.querySelectorAll('[data-testid="stub-editor"]');
    expect(editors).toHaveLength(1);
    expect(editors?.[0]).toBe(input);
    expect(input.value).toBe('half-typed note');
  });

  it('drops the divider above the first row of the list only, wherever the window starts', async () => {
    const el = await mount({ items: many(10_000) });
    const first = () =>
      [...(el.shadowRoot?.querySelectorAll('hv-list-row[first]') ?? [])].map(
        (r) => (r as HTMLElement).dataset.itemId,
      );
    expect(first()).toEqual(['i0']);

    await scrollTo(el, 5_000 * LIST_ROW_ESTIMATE_PX);
    expect(first()).toEqual([]);

    // Under an editor open on the top row, the next row is the first drawn as a row.
    await scrollTo(el, 0);
    el.editorTemplate = () => html`<div data-testid="stub-editor"></div>`;
    el.editingItemId = 'i0';
    await el.updateComplete;
    expect(first()).toEqual(['i1']);
  });
});

// Three rows can end flush with the card's frame, which reads as the whole
// list. The fades are the cue that more sit past an end.
describe('hv-list: more past an end', () => {
  function geometry(scroller: HTMLElement, top: number) {
    Object.defineProperty(scroller, 'scrollTop', { value: top, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 200, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true });
    scroller.dispatchEvent(new Event('scroll'));
  }

  it('fades the end while rows sit below it, and not once scrolled to the bottom', async () => {
    const el = await mount();
    const scroller = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;

    geometry(scroller, 0);
    expect(el.hasAttribute('more-below')).toBe(true);

    geometry(scroller, 800);
    expect(el.hasAttribute('more-below')).toBe(false);
  });

  it('fades the top once scrolled past the first row, and not at the top', async () => {
    const el = await mount();
    const scroller = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;

    geometry(scroller, 0);
    expect(el.hasAttribute('more-above')).toBe(false);

    geometry(scroller, 800);
    expect(el.hasAttribute('more-above')).toBe(true);
  });

  it('keeps the fade through a re-render', async () => {
    const el = await mount();
    const scroller = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;
    geometry(scroller, 0);

    el.items = [...el.items, makeItem({ id: 'c', name: 'C' })];
    await el.updateComplete;

    expect(el.hasAttribute('more-below')).toBe(true);
  });
});

describe('hv-list: editing', () => {
  // The template is a stable callback, so Lit re-runs it only when one of this
  // component's own properties changes. The token is how a host says its editor
  // needs redrawing for a reason nothing here binds.
  it('re-runs the editor template when the opaque token changes', async () => {
    let runs = 0;
    const el = await mount({
      editingItemId: 'a',
      editorTemplate: () => {
        runs += 1;
        return html`<div data-testid="stub-editor">${runs}</div>`;
      },
    });
    expect(runs).toBe(1);

    el.editorEpoch = 2;
    await el.updateComplete;
    expect(runs).toBe(2);
    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')?.textContent).toBe('2');
  });
});

// The three render branches are mutually exclusive and only the row branch was
// covered. The third is the subtle one: an "add item" expander over an empty
// list must not also draw the empty state telling the user there is nothing yet.
describe('hv-list: which branch renders', () => {
  it('draws skeletons while the first page is still loading', async () => {
    const el = await mount({ items: [], loading: true });
    expect(el.shadowRoot?.querySelector('[data-testid="list-skeleton"]')).toBeTruthy();
    expect(el.shadowRoot?.querySelector('[data-testid="empty-state"]')).toBe(null);
    expect(el.shadowRoot?.querySelector('[data-testid="list-rows"]')).toBe(null);
  });

  it('keeps the rows while a refresh is in flight', async () => {
    // `loading` alone is not enough — the skeletons only replace an empty list.
    const el = await mount({ loading: true });
    expect(el.shadowRoot?.querySelector('[data-testid="list-rows"]')).toBeTruthy();
    expect(el.shadowRoot?.querySelector('[data-testid="list-skeleton"]')).toBe(null);
  });

  // The kept rows are the honest display only if they are labelled as stale.
  it('marks the kept rows busy and shows the refresh signal', async () => {
    const el = await mount({ loading: true });
    const rows = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;
    expect(rows.getAttribute('aria-busy')).toBe('true');
    expect(el.shadowRoot?.querySelector('[data-testid="list-refreshing"]')).toBeTruthy();
  });

  it('drops the busy marks once the refresh lands', async () => {
    const el = await mount({ loading: false });
    const rows = el.shadowRoot?.querySelector('[data-testid="list-rows"]') as HTMLElement;
    expect(rows.getAttribute('aria-busy')).toBe('false');
    expect(el.shadowRoot?.querySelector('[data-testid="list-refreshing"]')).toBe(null);
  });

  // A filter can legitimately exclude the row being edited. Unmounting the form
  // there discards whatever was typed into it, so the row is pinned instead.
  it('pins the edited row when the list stops carrying it', async () => {
    const pinned = makeItem({ id: 'a', name: 'A' });
    const el = await mount({
      editingItemId: 'a',
      pinnedItem: pinned,
      editorTemplate: (id) => html`<div data-testid="stub-editor">${id}</div>`,
    });
    el.items = [makeItem({ id: 'b', name: 'B' })];
    await el.updateComplete;

    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')?.textContent).toBe('a');
    expect(el.shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')?.textContent).toContain(
      'No longer matches the current filters',
    );
  });

  it('draws no pin hint while the edited row is still listed', async () => {
    const el = await mount({
      editingItemId: 'a',
      editorTemplate: (id) => html`<div data-testid="stub-editor">${id}</div>`,
    });
    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')).toBeTruthy();
    expect(el.shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')).toBe(null);
  });

  it.each([
    ['keeps a pinned editor instead of falling back to the empty state', false, 'empty-state'],
    ['keeps a pinned editor instead of falling back to the skeleton', true, 'list-skeleton'],
  ])('%s', async (_title, loading, fallback) => {
    const el = await mount({
      items: [],
      loading,
      editingItemId: 'a',
      pinnedItem: makeItem({ id: 'a', name: 'A' }),
      editorTemplate: (id) => html`<div data-testid="stub-editor">${id}</div>`,
    });
    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')).toBeTruthy();
    expect(el.shadowRoot?.querySelector(`[data-testid="${fallback}"]`)).toBe(null);
  });

  it('names the empty situation once loading has finished', async () => {
    const el = await mount({ items: [], loading: false, emptyKind: 'no-matches' });
    const empty = el.shadowRoot?.querySelector('[data-testid="empty-state"]') as HTMLElement;
    expect(empty).toBeTruthy();
    expect(empty.dataset.kind).toBe('no-matches');
  });

  it('suppresses the empty state while the add-item expander is open', async () => {
    const el = await mount({
      items: [],
      loading: false,
      addingNew: true,
      editorTemplate: () => html`<div data-testid="stub-editor"></div>`,
    });

    expect(el.shadowRoot?.querySelector('[data-testid="stub-editor"]')).toBeTruthy();
    expect(el.shadowRoot?.querySelector('[data-testid="empty-state"]')).toBe(null);
  });

  it('passes the empty state a location name to say where nothing is filed', async () => {
    const el = await mount({
      items: [],
      loading: false,
      emptyKind: 'empty-location',
      emptyLocationName: 'Garage',
    });
    expect(el.shadowRoot?.querySelector('[data-testid="empty-state"]')?.textContent).toContain('Garage');
  });
});
