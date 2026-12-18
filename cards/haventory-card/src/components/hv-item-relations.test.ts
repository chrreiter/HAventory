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

const watchers = new Set<(id: string | null) => void>();
function announce(id: string | null) {
  watchers.forEach((cb) => cb(id));
}

function bindings(opts: { related?: Item[]; contents?: Item[]; byId?: Item[] } = {}): RelationBindings {
  watchers.clear();
  return {
    onItemEvent: (cb) => {
      watchers.add(cb);
      return () => watchers.delete(cb);
    },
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
  // Without these an empty item had no way to take its first content or link
  // from the sheet, and a section would stand over nothing.
  it('offers a first item inside and a first link where an item has neither', async () => {
    const { el, sr } = await mount(makeItem({ id: 'plain' }), bindings());
    expect(sr.querySelector('[data-testid="relation-contents"]')).toBe(null);
    expect(sr.querySelector('[data-testid="relation-related-section"]')).toBe(null);
    let addInside = 0;
    el.addEventListener('add-inside', () => (addInside += 1));

    one(sr, '[data-testid="relation-offer-inside"]').click();
    await settle(el);
    one(sr, '[data-testid="relation-add-new"]').click();
    expect(addInside).toBe(1);
    one(sr, '[data-testid="relation-add-existing"]').click();
    await settle(el);
    expect(q(sr, '[data-testid="relation-put-search"]')).not.toBe(null);

    one(sr, '[data-testid="relation-offer-link"]').click();
    await settle(el);
    expect(q(sr, '[data-testid="relation-put-search"]')).toBe(null);
    const linked: string[] = [];
    el.addEventListener('link', (e) => linked.push((e as CustomEvent<{ item: Item }>).detail.item.id));
    one(sr, '[data-testid="relation-link-search"]').dispatchEvent(
      new CustomEvent('pick', { detail: { item: makeItem({ id: 'bags' }) } }),
    );
    expect(linked).toEqual(['bags']);
  });

  it('offers only the relation an item does not use yet', async () => {
    const box = await mount(makeItem({ id: 'box', content_count: 1 }), bindings({ contents: [makeItem()] }));
    expect(q(box.sr, '[data-testid="relation-offer-inside"]')).toBe(null);
    expect(q(box.sr, '[data-testid="relation-offer-link"]')).not.toBe(null);

    const linked = await mount(makeItem({ id: 'vac', related_ids: ['bags'] }), bindings());
    expect(q(linked.sr, '[data-testid="relation-offer-inside"]')).not.toBe(null);
    expect(q(linked.sr, '[data-testid="relation-offer-link"]')).toBe(null);
  });

  // The form that sets contentsOnly lists the links itself.
  it('offers no link where only the contents are shown', async () => {
    const { el, sr } = await mount(makeItem({ id: 'plain' }), bindings());
    el.contentsOnly = true;
    await settle(el);
    expect(q(sr, '[data-testid="relation-offer-inside"]')).not.toBe(null);
    expect(q(sr, '[data-testid="relation-offer-link"]')).toBe(null);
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
    expect(one(sr, '[data-testid="relation-out-with"]').textContent).not.toContain('(');

    // The note says who has it.
    const lent = { ...box, checkout_note: 'lent to Tom' };
    const noted = await mount(meter, bindings({ byId: [lent] }));
    expect(one(noted.sr, '[data-testid="relation-out-with"]').textContent).toContain(
      'Toolbox is checked out (lent to Tom)',
    );
  });

  it('follows its container going out and coming back while the open item stays the same', async () => {
    const meter = makeItem({
      id: 'meter',
      container_id: 'box',
      container_path: [{ id: 'box', name: 'Toolbox' }],
    });
    const box = makeItem({ id: 'box', name: 'Toolbox' });
    const byId = [box];
    const { sr, el } = await mount(meter, bindings({ byId }));
    expect(sr.querySelector('[data-testid="relation-out-with"]')).toBe(null);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      byId[0] = { ...box, checked_out: true };
      announce('box');
      announce('box');
      await vi.advanceTimersByTimeAsync(500);
      await settle(el);
      expect(one(sr, '[data-testid="relation-out-with"]').textContent).toContain('Toolbox');

      byId[0] = { ...box, checked_out: false };
      announce('box');
      await vi.advanceTimersByTimeAsync(500);
      await settle(el);
      expect(sr.querySelector('[data-testid="relation-out-with"]')).toBe(null);

      announce('unrelated');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reloads a related item whose count changed and a content that was renamed', async () => {
    const bags = makeItem({ id: 'bags', name: 'Vacuum bags', quantity: 3 });
    const hose = makeItem({ id: 'hose', name: 'Hose' });
    let related = [bags];
    let contents = [hose];
    const base = bindings();
    const { sr, el } = await mount(makeItem({ id: 'vac', related_ids: ['bags'], content_count: 1 }), {
      ...base,
      related: () => Promise.resolve(related),
      contents: () => Promise.resolve(contents),
    });
    expect(one(sr, '[data-testid="relation-related"]').textContent).toContain('3');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      related = [{ ...bags, quantity: 9 }];
      contents = [{ ...hose, name: 'Long hose' }];
      announce('bags');
      announce('hose');
      await vi.advanceTimersByTimeAsync(500);
      await settle(el);
      expect(one(sr, '[data-testid="relation-related"]').textContent).toContain('9');
      expect(one(sr, '[data-testid="relation-content"]').textContent).toContain('Long hose');
    } finally {
      vi.useRealTimers();
    }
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
