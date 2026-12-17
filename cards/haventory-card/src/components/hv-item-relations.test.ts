import './hv-item-relations';
import { all, makeItem, mountComponent, q, settle } from '../test.utils';
import type { HVItemRelations } from './hv-item-relations';
import type { HVItemSearch } from './hv-item-search';
import type { RelationBindings } from '../ui/relations';
import type { Item } from '../store/types';

/** The one match for `sel`; a missing element fails the test where it is looked up. */
function one<T extends Element = HTMLElement>(root: Element | ShadowRoot, sel: string): T {
  const found = q<T>(root, sel);
  if (!found) throw new Error(`no ${sel}`);
  return found;
}

function bindings(opts: { related?: Item[]; contents?: Item[]; byId?: Item[] } = {}): RelationBindings {
  return {
    search: () => Promise.resolve([]),
    related: () => Promise.resolve(opts.related ?? []),
    contents: () => Promise.resolve(opts.contents ?? []),
    get: (id: string) => Promise.resolve((opts.byId ?? []).find((i) => i.id === id) ?? null),
  };
}

async function mount(item: Item, relations: RelationBindings) {
  const mounted = await mountComponent<HVItemRelations>('hv-item-relations', { item, relations });
  await settle(mounted.el);
  return mounted;
}

describe('hv-item-relations', () => {
  it('draws nothing for an item that holds nothing and links to nothing', async () => {
    const { sr } = await mount(makeItem({ id: 'plain' }), bindings());
    expect(sr.querySelector('section')).toBe(null);
    expect(sr.querySelector('[data-testid="relation-out-with"]')).toBe(null);
  });

  it('lists what a box holds, and what an item links to with where it is', async () => {
    const meter = makeItem({ id: 'meter', name: 'Multimeter' });
    const bags = makeItem({
      id: 'bags',
      name: 'Vacuum bags',
      location_path: { id_path: [], name_path: [], display_path: 'Cellar / Shelf', sort_key: '' },
    });
    const box = makeItem({ id: 'box', name: 'Toolbox', content_count: 1, related_ids: ['bags'] });
    const { sr } = await mount(box, bindings({ contents: [meter], related: [bags] }));

    expect(all(sr, '[data-testid="relation-content"]').map((r) => r.dataset.id)).toEqual(['meter']);
    const related = one(sr, '[data-testid="relation-related"]');
    expect(related.dataset.id).toBe('bags');
    expect(related.textContent).toContain('Cellar › Shelf');
  });

  it('opens a listed item', async () => {
    const meter = makeItem({ id: 'meter' });
    const { el, sr } = await mount(makeItem({ id: 'box', content_count: 1 }), bindings({ contents: [meter] }));
    const opened: string[] = [];
    el.addEventListener('open-item', (e) => opened.push((e as CustomEvent<{ itemId: string }>).detail.itemId));
    one(sr, '[data-testid="relation-content"]').click();
    expect(opened).toEqual(['meter']);
  });

  it('warns when the box an item is in went out with someone', async () => {
    const box = makeItem({ id: 'box', name: 'Toolbox', checked_out: true });
    const meter = makeItem({
      id: 'meter',
      container_id: 'box',
      container_path: [{ id: 'box', name: 'Toolbox' }],
    });
    const { sr } = await mount(meter, bindings({ byId: [box] }));
    expect(one(sr, '[data-testid="relation-out-with"]').textContent).toContain('Toolbox');
  });

  it('offers a new item inside, or a search that never offers the box or what holds it', async () => {
    const crate = makeItem({ id: 'crate' });
    const box = makeItem({
      id: 'box',
      content_count: 1,
      container_id: 'crate',
      container_path: [{ id: 'crate', name: 'Crate' }],
    });
    const { el, sr } = await mount(
      box,
      bindings({ contents: [makeItem({ id: 'meter', container_id: 'box' })] }),
    );
    let addInside = 0;
    el.addEventListener('add-inside', () => (addInside += 1));

    one(sr, '[data-testid="relation-add"]').click();
    await settle(el);
    one(sr, '[data-testid="relation-add-new"]').click();
    expect(addInside).toBe(1);

    one(sr, '[data-testid="relation-add-existing"]').click();
    await settle(el);
    const search = one<HVItemSearch>(sr, '[data-testid="relation-put-search"]');
    const rule = search.excludeWhere as (it: Item) => boolean;
    expect(rule(crate)).toBe(true);
    expect(rule(box)).toBe(true);
    expect(rule(makeItem({ id: 'pliers' }))).toBe(false);

    const put: string[] = [];
    el.addEventListener('put-inside', (e) => put.push((e as CustomEvent<{ item: Item }>).detail.item.id));
    search.dispatchEvent(new CustomEvent('pick', { detail: { item: makeItem({ id: 'pliers' }) } }));
    expect(put).toEqual(['pliers']);
  });
});
