import './hv-editor-related';
import { all, makeItem, mountComponent, q, settle } from '../test.utils';
import type { HVEditorRelated } from './hv-editor-related';
import type { HVItemSearch } from './hv-item-search';
import type { RelationBindings } from '../ui/relations';
import type { Item } from '../store/types';

/** The one match for `sel`; a missing element fails the test where it is looked up. */
function one<T extends Element = HTMLElement>(root: Element | ShadowRoot, sel: string): T {
  const found = q<T>(root, sel);
  if (!found) throw new Error(`no ${sel}`);
  return found;
}

function bindings(related: Item[] = [], found: Item[] = []): RelationBindings {
  return {
    search: () => Promise.resolve(found),
    related: () => Promise.resolve(related),
    contents: () => Promise.resolve([]),
    get: () => Promise.resolve(null),
    onItemEvent: () => () => undefined,
  };
}

function changes(el: HTMLElement): string[][] {
  const seen: string[][] = [];
  el.addEventListener('change', (e) => seen.push((e as CustomEvent<{ related: string[] }>).detail.related));
  return seen;
}

describe('hv-editor-related', () => {
  it('is one folded button while the item links to nothing', async () => {
    const { sr } = await mountComponent<HVEditorRelated>('hv-editor-related', { relations: bindings() });
    expect(all(sr, '[data-testid="editor-related-open"]')).toHaveLength(1);
    expect(sr.querySelector('[data-testid="editor-related-chips"]')).toBe(null);
    expect(sr.querySelector('hv-item-search')).toBe(null);
  });

  it('names the linked items by what the backend says they are called', async () => {
    const bags = makeItem({ id: 'bags', name: 'Vacuum bags' });
    const { el, sr } = await mountComponent<HVEditorRelated>('hv-editor-related', {
      relations: bindings([bags]),
      itemId: 'vacuum',
      value: ['bags'],
    });
    await settle(el);
    expect(one(sr, '[data-testid="editor-related-chip"]').textContent).toContain('Vacuum bags');
  });

  it('adds a picked item to the links, once, and never the item itself', async () => {
    const bags = makeItem({ id: 'bags', name: 'Vacuum bags' });
    const { el, sr } = await mountComponent<HVEditorRelated>('hv-editor-related', {
      relations: bindings([], [bags]),
      itemId: 'vacuum',
    });
    const seen = changes(el);
    one(sr, '[data-testid="editor-related-open"]').click();
    await settle(el);
    const search = one<HVItemSearch>(sr, 'hv-item-search');
    expect(search.exclude.has('vacuum')).toBe(true);

    search.dispatchEvent(new CustomEvent('pick', { detail: { item: bags } }));
    el.value = ['bags'];
    await settle(el);
    search.dispatchEvent(new CustomEvent('pick', { detail: { item: bags } }));

    expect(seen).toEqual([['bags']]);
    expect(one(sr, '[data-testid="editor-related-chip"]').textContent).toContain('Vacuum bags');
  });

  it('drops a link from its chip', async () => {
    const { el, sr } = await mountComponent<HVEditorRelated>('hv-editor-related', {
      relations: bindings(),
      itemId: 'vacuum',
      value: ['bags', 'hose'],
    });
    const seen = changes(el);
    all(sr, '[data-testid="editor-related-remove"]')[0]?.click();
    expect(seen).toEqual([['hose']]);
  });
});
