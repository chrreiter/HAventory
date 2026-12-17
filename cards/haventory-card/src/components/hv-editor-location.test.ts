import './hv-editor-location';
import { componentCss, mountComponent, q } from '../test.utils';
import type { HVEditorLocation } from './hv-editor-location';
import type { Location, LocationTreeNode } from '../store/types';

const garage: Location = {
  id: 'garage',
  name: 'Garage',
  parent_id: null,
  area_id: null,
  path: { id_path: ['garage'], name_path: ['Garage'], display_path: 'Garage', sort_key: 'garage' },
};

const tree: LocationTreeNode[] = [{ ...garage, direct_item_count: 0, subtree_item_count: 0, children: [] }];

/**
 * The field as the editor holds it: every `change` is written back as
 * `.value`, which is what the trigger names and the tree marks.
 */
async function mount(props: Partial<HVEditorLocation> = {}) {
  const { el } = await mountComponent<HVEditorLocation>('hv-editor-location', {
    locations: [garage],
    locationTree: tree,
    ...props,
  });
  const changes: { locationId: string | null; areaId: string | null }[] = [];
  el.addEventListener('change', (e) => {
    const detail = (e as CustomEvent<{ locationId: string | null; areaId: string | null }>).detail;
    changes.push(detail);
    el.value = detail.locationId;
    el.areaValue = detail.areaId;
  });
  return { el, changes };
}

const trigger = (el: HVEditorLocation) => q(el, '[data-testid="editor-location"]') as HTMLButtonElement;
const treeEl = (el: HVEditorLocation) => el.shadowRoot?.querySelector('hv-location-tree') as HTMLElement;

/** Type a name into the empty picker's create row and submit it. */
async function submitCreate(el: HVEditorLocation, name: string) {
  const opened = treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> };
  (opened.shadowRoot?.querySelector('[data-testid="tree-create"]') as HTMLButtonElement).click();
  await opened.updateComplete;
  const input = opened.shadowRoot?.querySelector('[data-testid="tree-create-name"]') as HTMLInputElement;
  input.value = name;
  input.dispatchEvent(new Event('input'));
  await opened.updateComplete;
  (opened.shadowRoot?.querySelector('[data-testid="tree-create-submit"]') as HTMLButtonElement).click();
  for (let i = 0; i < 4; i += 1) await el.updateComplete;
}

describe('hv-editor-location: placing an item in an area', () => {
  const areas = [
    { id: 'area-garage', name: 'Garage' },
    { id: 'area-cellar', name: 'Cellar' },
  ];
  const inGarage: Location = { ...garage, area_id: 'area-garage' };
  const garageTree: LocationTreeNode[] = [{ ...tree[0]!, area_id: 'area-garage' }];

  const bandOf = (el: HVEditorLocation, area: string) =>
    treeEl(el).shadowRoot?.querySelector<HTMLButtonElement>(
      `[data-testid="tree-area-select"][data-area="${area}"]`,
    );

  it('picking an area band places the item in the area and clears the location', async () => {
    const { el, changes } = await mount({
      value: 'garage',
      locations: [inGarage],
      locationTree: garageTree,
      areas,
    });
    trigger(el).click();
    await el.updateComplete;
    bandOf(el, 'area-garage')?.click();
    await el.updateComplete;
    expect(changes).toEqual([{ locationId: null, areaId: 'area-garage', container: null }]);
    expect(trigger(el).textContent).toContain('Garage');
    expect(trigger(el).textContent).not.toContain('No location');
  });

  it('picking a location row clears the area', async () => {
    const { el, changes } = await mount({
      areaValue: 'area-garage',
      locations: [inGarage],
      locationTree: garageTree,
      areas,
    });
    trigger(el).click();
    await el.updateComplete;
    treeEl(el)
      .shadowRoot?.querySelector<HTMLButtonElement>('[data-testid="tree-row"][data-id="garage"]')
      ?.click();
    await el.updateComplete;
    expect(changes).toEqual([{ locationId: 'garage', areaId: null, container: null }]);
  });

  it('shows an area that holds an item with no location, and the area the form is in', async () => {
    const { el } = await mount({
      locations: [],
      locationTree: [],
      areas,
      areaItemCounts: [{ area_id: 'area-cellar', direct_item_count: 1 }],
      areaValue: 'area-garage',
    });
    trigger(el).click();
    await el.updateComplete;
    const heads = [...(treeEl(el).shadowRoot?.querySelectorAll('[data-testid="tree-area-head"]') ?? [])];
    expect(heads.map((h) => h.getAttribute('data-area'))).toEqual(['area-cellar', 'area-garage']);
  });

  it('hides an area that holds nothing', async () => {
    const { el } = await mount({ locations: [], locationTree: [], areas });
    trigger(el).click();
    await el.updateComplete;
    expect(treeEl(el).shadowRoot?.querySelector('[data-testid="tree-area-head"]')).toBe(null);
  });

  it('places the item in an area nothing is in yet, from the new-location field', async () => {
    const { el, changes } = await mount({
      locations: [],
      locationTree: [],
      areas,
      createLocation: async () => {
        throw new Error('no location is created');
      },
    });
    trigger(el).click();
    await el.updateComplete;
    const opened = treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> };
    const inTree = (id: string) => opened.shadowRoot?.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    inTree('tree-create')?.click();
    await opened.updateComplete;
    expect(inTree('tree-place-here')?.hasAttribute('disabled')).toBe(true);
    const select = inTree('tree-create-area') as unknown as HTMLSelectElement;
    select.value = 'area-cellar';
    select.dispatchEvent(new Event('change'));
    await opened.updateComplete;
    inTree('tree-place-here')?.click();
    await el.updateComplete;
    expect(changes).toEqual([{ locationId: null, areaId: 'area-cellar', container: null }]);
    expect(trigger(el).textContent).toContain('Cellar');
  });
});

describe('hv-editor-location', () => {
  it('names an empty location the way the editor reads it', async () => {
    const { el } = await mount();
    expect(trigger(el).textContent).toContain('No location');
  });

  it('picks a location from a tree inside the field, never a second dialog', async () => {
    const { el, changes } = await mount({ value: null });
    expect(q(el, '[data-testid="editor-location-tree"]')).toBe(null);

    trigger(el).click();
    await el.updateComplete;
    treeEl(el)
      .shadowRoot?.querySelector<HTMLButtonElement>('[data-testid="tree-row"][data-id="garage"]')
      ?.click();
    await el.updateComplete;

    expect(changes).toEqual([{ locationId: 'garage', areaId: null, container: null }]);
    // Picked in place, and the tree closed again.
    expect(trigger(el).textContent).toContain('Garage');
    expect(treeEl(el)).toBeNull();
    expect(el.open).toBe(false);
  });

  // aria-expanded on its own says only that something opened; which element it
  // opened was left to whatever happened to follow the button in reading order.
  it('names the holder the location field discloses, open or shut', async () => {
    const { el } = await mount();
    const id = 'editor-location-tree-holder';

    expect(trigger(el).getAttribute('aria-controls')).toBe(id);
    expect(trigger(el).getAttribute('aria-expanded')).toBe('false');
    // The id has to resolve in both states — a button pointing at nothing
    // announces as controlling nothing — so the holder outlives the tree in it.
    const shut = el.shadowRoot?.getElementById(id);
    expect(shut, 'holder shut').toBeTruthy();
    expect(shut?.querySelector('hv-location-tree'), 'no tree while shut').toBe(null);

    trigger(el).click();
    await el.updateComplete;

    expect(trigger(el).getAttribute('aria-expanded')).toBe('true');
    expect(trigger(el).getAttribute('aria-controls')).toBe(id);
    expect(el.shadowRoot?.getElementById(id)?.querySelector('hv-location-tree')).toBeTruthy();
  });

  // The modal had a dedicated Clear button next to the location field; here the
  // same job belongs to the tree's own clear row, and it has to reach the form
  // as a null rather than being quietly dropped.
  //
  // That row is called "All items" in the sidebar, where clearing the location
  // does show every item. In a picker it assigns one, so the same wording
  // promised a set of items and produced an empty field instead.
  it('puts an item back to no location at all', async () => {
    const { el, changes } = await mount({ value: 'garage' });

    trigger(el).click();
    await el.updateComplete;
    const clearRow = treeEl(el).shadowRoot?.querySelector('[data-testid="tree-all"]') as HTMLButtonElement;
    expect(clearRow.textContent).toContain('No location');
    expect(clearRow.textContent).not.toContain('All items');
    clearRow.click();
    await el.updateComplete;

    expect(trigger(el).textContent).toContain('No location');
    expect(changes).toEqual([{ locationId: null, areaId: null, container: null }]);
  });

  it('marks the area behind the chosen location, apart from the path itself', async () => {
    const { el } = await mount({
      value: 'garage',
      locations: [{ ...garage, area_id: 'area-kitchen' }],
      areas: [{ id: 'area-kitchen', name: 'Kitchen' }],
    });
    expect(trigger(el).querySelector('.hv-area-chip')?.textContent).toContain('Kitchen');
    expect(trigger(el).querySelector('.value')?.textContent).toBe('Garage');
  });

  // Naming a root after the room it stands in is the ordinary thing a household
  // does, and the field then printed the same word twice with a chip's edge
  // between them. Same rule as the rows, the table cell and the sheet's crumb —
  // the picker elides too, and the pairing survives in the button's title.
  it('drops the area mark when the chosen path already opens with that name', async () => {
    const kitchen = { id: 'kitchen', name: 'Kitchen', parent_id: null, area_id: 'area-kitchen' };
    for (const path of ['Kitchen', 'Kitchen / Pantry']) {
      const { el } = await mount({
        value: 'kitchen',
        locations: [
          {
            ...kitchen,
            path: { id_path: ['kitchen'], name_path: [], display_path: path, sort_key: '' },
          },
        ],
        areas: [{ id: 'area-kitchen', name: 'Kitchen' }],
      });
      const pretty = path.replace(' / ', ' › ');
      expect(trigger(el).querySelector('.hv-area-chip'), path).toBe(null);
      expect(trigger(el).querySelector('.value')?.textContent, path).toBe(pretty);
      expect(trigger(el).getAttribute('title'), path).toBe(`Area: Kitchen · ${pretty}`);
      el.remove();
    }
  });

  it('keeps the mark when the area only reappears further down the path', async () => {
    const { el } = await mount({
      value: 'kitchen',
      locations: [
        {
          id: 'kitchen',
          name: 'Kitchen',
          parent_id: null,
          area_id: 'area-kitchen',
          path: {
            id_path: ['kitchen'],
            name_path: [],
            display_path: 'Cellar / Kitchen',
            sort_key: '',
          },
        },
      ],
      areas: [{ id: 'area-kitchen', name: 'Kitchen' }],
    });
    expect(trigger(el).querySelector('.hv-area-chip')?.textContent).toContain('Kitchen');
    expect(trigger(el).querySelector('.value')?.textContent).toBe('Cellar › Kitchen');
  });

  it('shows no area chip for a location in no area', async () => {
    const { el } = await mount({ value: 'garage', areas: [{ id: 'area-kitchen', name: 'Kitchen' }] });
    expect(trigger(el).querySelector('.hv-area-chip')).toBeNull();
    expect(trigger(el).querySelector('.value')?.textContent).toBe('Garage');
  });

  it('closes the picker, clears its error and puts focus back on the trigger', async () => {
    const { el } = await mount({
      createLocation: async () => {
        throw new Error('A location called Shed already exists');
      },
      locations: [],
      locationTree: [],
    });
    trigger(el).click();
    await el.updateComplete;
    expect(el.open).toBe(true);

    await submitCreate(el, 'Shed');
    expect(q(el, '[data-testid="editor-location-error"]')).toBeTruthy();

    el.close();
    await el.updateComplete;

    expect(el.open).toBe(false);
    expect(treeEl(el)).toBeNull();
    expect(q(el, '[data-testid="editor-location-error"]')).toBe(null);
    expect(el.shadowRoot?.activeElement).toBe(trigger(el));
  });

  it('gives the trigger a finger-sized height on a phone', async () => {
    expect(componentCss('hv-editor-location')).toMatch(
      /:host\(\[mobile\]\) \.hv-input,\s*:host\(\[mobile\]\) \.field-button \{[^}]*min-height: 48px/,
    );
  });
});

// Mid-form, the item's place is a shelf nobody has entered yet: the field
// makes it inside the location the + was on and files the item there.
describe('hv-editor-location: creating a location inside another', () => {
  const shelf: Location = {
    id: 'loc-shelf',
    name: 'Shelf',
    parent_id: 'garage',
    area_id: null,
    path: {
      id_path: ['garage', 'loc-shelf'],
      name_path: ['Garage', 'Shelf'],
      display_path: 'Garage › Shelf',
      sort_key: 'garage/shelf',
    },
  };

  it('creates it where the picker put it, files the item in it and lists it under its parent', async () => {
    const calls: [string, string | null, string | null][] = [];
    const { el, changes } = await mount({
      createLocation: async (name, parentId, areaId) => {
        calls.push([name, parentId, areaId]);
        return shelf;
      },
    });
    trigger(el).click();
    await el.updateComplete;
    const opened = treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> };
    await opened.updateComplete;
    (
      opened.shadowRoot?.querySelector(
        '[data-testid="tree-add"][data-target="loc:garage"]',
      ) as HTMLButtonElement
    ).click();
    await opened.updateComplete;
    const input = opened.shadowRoot?.querySelector('[data-testid="tree-create-name"]') as HTMLInputElement;
    input.value = 'Shelf';
    input.dispatchEvent(new Event('input'));
    await opened.updateComplete;
    (opened.shadowRoot?.querySelector('[data-testid="tree-create-submit"]') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i += 1) await el.updateComplete;

    expect(calls).toEqual([['Shelf', 'garage', null]]);
    expect(changes).toEqual([{ locationId: 'loc-shelf', areaId: null, container: null }]);
    expect(trigger(el).querySelector('.value')?.textContent).toBe('Garage › Shelf');

    // The host tree has not caught up; reopened, the shelf is a child of the
    // garage rather than a second root.
    trigger(el).click();
    await el.updateComplete;
    const reopened = treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> };
    await reopened.updateComplete;
    (reopened.shadowRoot?.querySelector('[data-testid="tree-twisty"]') as HTMLButtonElement).click();
    await reopened.updateComplete;
    const row = reopened.shadowRoot?.querySelector('[data-testid="tree-row"][data-id="loc-shelf"]');
    expect(row?.getAttribute('aria-level')).toBe('2');
  });
});

// The first minute of a fresh install: an item form whose most important field
// cannot be satisfied, and no way in sight to make it satisfiable.
describe('hv-editor-location: creating the first location from the picker', () => {
  const empty = { locationTree: [] as LocationTreeNode[], locations: [] as Location[] };

  const created: Location = {
    id: 'loc-new',
    name: 'Shed',
    parent_id: null,
    area_id: null,
    path: { id_path: ['loc-new'], name_path: ['Shed'], display_path: 'Shed', sort_key: 'shed' },
  };

  async function openTree(el: HVEditorLocation) {
    trigger(el).click();
    await el.updateComplete;
    const opened = treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> };
    await opened.updateComplete;
    return opened;
  }

  it('offers no create affordance when the host cannot run the command', async () => {
    const { el } = await mount(empty);
    const opened = await openTree(el);

    expect(opened.shadowRoot?.querySelector('[data-testid="tree-empty"]')).toBeTruthy();
    expect(opened.shadowRoot?.querySelector('[data-testid="tree-create"]')).toBe(null);
  });

  it('creates the location and files the item in it', async () => {
    const names: string[] = [];
    const { el, changes } = await mount({
      ...empty,
      createLocation: async (name: string) => {
        names.push(name);
        return created;
      },
    });
    const leaked: Event[] = [];
    el.addEventListener('create-location', (e) => leaked.push(e));
    await openTree(el);
    await submitCreate(el, 'Shed');

    expect(names).toEqual(['Shed']);
    expect(leaked, "the tree's create request stops here").toEqual([]);
    expect(changes).toEqual([{ locationId: 'loc-new', areaId: null, container: null }]);
    // Picked, and the picker closed behind it — the same shape as picking an
    // existing location.
    expect(treeEl(el)).toBeNull();
  });

  // The inline expander reaches this form through a template callback `hv-list`
  // re-invokes only when one of its own properties changes. A location create
  // changes none of them, so `locations` can stay empty for as long as the form
  // is open — and the field would name nothing it had just filled.
  it('names the location it created even when the host list never catches up', async () => {
    const { el } = await mount({ ...empty, createLocation: async () => created });
    await openTree(el);
    await submitCreate(el, 'Shed');

    expect(el.locations).toEqual([]);
    expect(trigger(el).textContent).toContain('Shed');
  });

  it('lists what it created when the picker is reopened', async () => {
    const { el } = await mount({ ...empty, createLocation: async () => created });
    await openTree(el);
    await submitCreate(el, 'Shed');
    const reopened = await openTree(el);

    // Still the empty state would offer to create the same name a second time.
    expect(reopened.shadowRoot?.querySelector('[data-testid="tree-empty"]')).toBe(null);
    expect(reopened.shadowRoot?.textContent).toContain('Shed');
  });

  it('does not double the row once the host list carries it too', async () => {
    const { el } = await mount({ ...empty, createLocation: async () => created });
    await openTree(el);
    await submitCreate(el, 'Shed');

    el.locations = [created];
    el.locationTree = [{ ...created, direct_item_count: 0, subtree_item_count: 0, children: [] }];
    await el.updateComplete;
    const reopened = await openTree(el);

    const rows = [...(reopened.shadowRoot?.querySelectorAll('[data-testid="tree-row"]') ?? [])];
    expect(rows.filter((r) => r.textContent?.includes('Shed'))).toHaveLength(1);
  });

  it('reports a refused name against the field instead of swallowing it', async () => {
    const { el, changes } = await mount({
      ...empty,
      createLocation: async () => {
        throw new Error('A location called Shed already exists');
      },
    });
    await openTree(el);
    await submitCreate(el, 'Shed');

    expect(q(el, '[data-testid="editor-location-error"]')?.textContent).toContain('already exists');
    expect(changes).toEqual([]);
    // The picker stays open so the name can be corrected where it was typed.
    expect(treeEl(el)).toBeTruthy();
  });
});

describe('hv-editor-location: which row the picker marks as current', () => {
  const allRow = (el: HVEditorLocation) =>
    treeEl(el).shadowRoot?.querySelector<HTMLElement>('[data-testid="tree-all"]');

  it('marks "No location" for an item with no placement at all', async () => {
    const { el } = await mount();
    trigger(el).click();
    await el.updateComplete;
    await (treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(allRow(el)?.classList.contains('selected')).toBe(true);
  });

  it('does not mark "No location" for an item inside another item', async () => {
    const { el } = await mount({ containerValue: { id: 'box', name: 'Toolbox', path: 'Garage' } });
    trigger(el).click();
    await el.updateComplete;
    await (treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(allRow(el)?.classList.contains('selected')).toBe(false);
  });

  it('does not mark "No location" for an item placed directly in an area', async () => {
    const { el } = await mount({ areaValue: 'area-garage', areas: [{ id: 'area-garage', name: 'Garage' }] });
    trigger(el).click();
    await el.updateComplete;
    await (treeEl(el) as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(allRow(el)?.classList.contains('selected')).toBe(false);
  });
});
