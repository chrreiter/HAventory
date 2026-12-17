import './hv-item-search';
import { all, makeItem, mountComponent, q, settle } from '../test.utils';
import type { HVItemSearch } from './hv-item-search';
import type { Item } from '../store/types';

/** The one match for `sel`; a missing element fails the test where it is looked up. */
function one<T extends Element = HTMLElement>(root: Element | ShadowRoot, sel: string): T {
  const found = q<T>(root, sel);
  if (!found) throw new Error(`no ${sel}`);
  return found;
}

async function mount(found: Item[], props: Partial<HVItemSearch> = {}) {
  const asked: string[] = [];
  const { el, sr } = await mountComponent<HVItemSearch>('hv-item-search', {
    search: (query: string) => {
      asked.push(query);
      return Promise.resolve(found);
    },
    ...props,
  });
  return { el, sr, asked };
}

async function type(el: HVItemSearch, sr: ShadowRoot, value: string) {
  const input = one<HTMLInputElement>(sr, '[data-testid="item-search-input"]');
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await el.run();
  await settle(el);
}

describe('hv-item-search', () => {
  it('asks for the trimmed query and offers what came back with its place', async () => {
    const box = makeItem({
      id: 'box',
      name: 'Toolbox',
      location_path: { id_path: [], name_path: [], display_path: 'Garage / Shelf', sort_key: '' },
    });
    const { el, sr, asked } = await mount([box]);
    await type(el, sr, '  tool ');

    expect(asked).toEqual(['tool']);
    const rows = all(sr, '[data-testid="item-search-result"]');
    expect(rows.map((r) => r.dataset.id)).toEqual(['box']);
    expect(rows[0]?.textContent).toContain('Garage › Shelf');
  });

  it('leaves out excluded items and items the caller rules out', async () => {
    const found = [makeItem({ id: 'self' }), makeItem({ id: 'inner' }), makeItem({ id: 'ok' })];
    const { el, sr } = await mount(found, {
      exclude: new Set(['self']),
      excludeWhere: (it: Item) => it.id === 'inner',
    });
    await type(el, sr, 'x');

    expect(all(sr, '[data-testid="item-search-result"]').map((r) => r.dataset.id)).toEqual(['ok']);
  });

  it('says so when nothing matches, and asks nothing for an empty query', async () => {
    const { el, sr, asked } = await mount([]);
    await type(el, sr, '   ');
    expect(asked).toEqual([]);
    expect(sr.querySelector('[data-testid="item-search-empty"]')).toBe(null);

    await type(el, sr, 'nothing');
    expect(sr.querySelector('[data-testid="item-search-empty"]')).toBeTruthy();
  });

  it('emits pick for a clicked row, and for the first row on Enter', async () => {
    const found = [makeItem({ id: 'a' }), makeItem({ id: 'b' })];
    const { el, sr } = await mount(found);
    const picked: string[] = [];
    el.addEventListener('pick', (e) => picked.push((e as CustomEvent<{ item: Item }>).detail.item.id));
    await type(el, sr, 'x');

    all(sr, '[data-testid="item-search-result"]')[1]?.click();
    await type(el, sr, 'x');
    one(sr, '[data-testid="item-search-input"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(picked).toEqual(['b', 'a']);
  });

  it('clears the query after a pick, so the picked item leaves no no-match line', async () => {
    const a = makeItem({ id: 'a', name: 'Tent' });
    const { el, sr } = await mount([a]);
    el.addEventListener('pick', (e) => {
      el.exclude = new Set([(e as CustomEvent<{ item: Item }>).detail.item.id]);
    });
    await type(el, sr, 'Tent');

    all(sr, '[data-testid="item-search-result"]')[0]?.click();
    await settle(el);

    expect(one<HTMLInputElement>(sr, '[data-testid="item-search-input"]').value).toBe('');
    expect(sr.querySelector('[data-testid="item-search-empty"]')).toBe(null);
    expect(all(sr, '[data-testid="item-search-result"]')).toEqual([]);
  });

  it('drops an answer that arrives after a newer query', async () => {
    let release: (items: Item[]) => void = () => undefined;
    const slow = new Promise<Item[]>((resolve) => {
      release = resolve;
    });
    const answers = [slow, Promise.resolve([makeItem({ id: 'new' })])];
    const { el, sr } = await mount([], { search: () => answers.shift() ?? Promise.resolve([]) });

    const input = one<HTMLInputElement>(sr, '[data-testid="item-search-input"]');
    input.value = 'old';
    input.dispatchEvent(new Event('input'));
    const first = el.run();
    await type(el, sr, 'new');
    release([makeItem({ id: 'stale' })]);
    await first;
    await settle(el);

    expect(all(sr, '[data-testid="item-search-result"]').map((r) => r.dataset.id)).toEqual(['new']);
  });
});
