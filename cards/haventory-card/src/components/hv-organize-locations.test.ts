/** The Locations tab on its own. How the dialog hosts it is `hv-organize-dialog.test.ts`. */
import './hv-organize-locations';
import { componentCss, defined, makeItem, mountHost, q, settle, stubClipboard } from '../test.utils';
import type { ClipboardStub } from '../test.utils';
import type { HVOrganizeLocations } from './hv-organize-locations';
import type { AreaRef, Item, Location } from '../store/types';

function loc(id: string, name: string, parentId: string | null = null, areaId: string | null = null): Location {
  const display = parentId ? `${parentId} / ${name}` : name;
  return {
    id,
    name,
    parent_id: parentId,
    area_id: areaId,
    path: {
      id_path: parentId ? [parentId, id] : [id],
      name_path: parentId ? [parentId, name] : [name],
      display_path: display,
      sort_key: display.toLowerCase(),
    },
  };
}

/** The registry every area-facing test picks from; empty is its own case. */
const AREAS = [
  { id: 'area-garage', name: 'Garage area' },
  { id: 'area-kitchen', name: 'Kitchen' },
];

async function mount(
  opts: { items?: Item[]; locations?: Location[]; areas?: AreaRef[]; mobile?: boolean } = {},
) {
  return mountHost<HVOrganizeLocations>(
    'hv-organize-locations',
    {
      items: opts.items ?? [],
      locations: opts.locations ?? [],
      areas: opts.areas ?? AREAS,
    },
    { mobile: opts.mobile ?? false },
    { renders: 2 },
  );
}

type MountOpts = Parameters<typeof mount>[0];

/** Mount the tab and hand back its managed tree beside the usual context. */
async function mountTree(opts: MountOpts = {}) {
  const ctx = await mount(opts);
  return { ...ctx, tree: q(ctx.sr, '[data-testid="organize-tree"]') as HTMLElement };
}

/** One row's control in the managed tree, e.g. `rowControl('tree-edit', 'garage')`. */
const rowControl = (testid: string, id: string) => `[data-testid="${testid}"][data-id="${id}"]`;

/** Click inside the managed tree and let the tab settle. */
async function clickTree(ctx: { el: HVOrganizeLocations; tree: HTMLElement }, selector: string) {
  (ctx.tree.shadowRoot?.querySelector(selector) as HTMLButtonElement).click();
  await settle(ctx.el);
}

/** Mount the tab and open the editor for a new location from the toolbar. */
async function newLocation(opts: MountOpts = {}) {
  const ctx = await mount(opts);
  (q(ctx.sr, '[data-testid="organize-new-location"]') as HTMLButtonElement).click();
  await settle(ctx.el);
  return ctx;
}

/** Every `updateLocation` the store is asked for, in order, still passed through. */
function recordUpdates(store: Awaited<ReturnType<typeof mount>>['store']) {
  const calls: { id: string; changes: Record<string, unknown> }[] = [];
  const real = store.reference.updateLocation.bind(store);
  store.reference.updateLocation = (id, changes) => {
    calls.push({ id, changes });
    return real(id, changes);
  };
  return calls;
}

/** Open the editor over an existing location, as ✎ does; `under` must be opened to reach a nested one. */
async function editLocation(id: string, opts: MountOpts & { under?: string } = {}) {
  const { under, ...mountOpts } = opts;
  const ctx = await mountTree(mountOpts);
  if (under) await clickTree(ctx, `[data-testid="tree-row"][data-id="${under}"] [data-testid="tree-twisty"]`);
  await clickTree(ctx, rowControl('tree-edit', id));
  return ctx;
}

describe('hv-organize-locations: locations', () => {
  const locations = [loc('garage', 'Garage', null, 'area-garage'), loc('shelf-a', 'Shelf A', 'garage')];

  it('lists the tree with counts and area chips', async () => {
    const items = [makeItem({ id: '1', location_id: 'shelf-a' })];
    const { tree } = await mountTree({ items, locations });

    // The count names its unit here, exactly as the category and tag rows do.
    expect(tree.shadowRoot?.querySelector('[data-testid="tree-count"]')?.textContent?.trim()).toBe('1 item');
    expect(tree.shadowRoot?.querySelector('[data-testid="tree-edit"]')).toBeTruthy();
  });

  it('edits a location in place and saves name, area and parent in one call', async () => {
    const { el, store, sr } = await editLocation('garage', { locations });

    const editor = q(sr, '[data-testid="location-editor"]') as HTMLElement;
    expect(editor).toBeTruthy();
    const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
    expect(name.value).toBe('Garage');
    name.value = 'Big Garage';
    name.dispatchEvent(new Event('input'));

    (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.locationsFlatCache?.find((l) => l.id === 'garage')?.name).toBe('Big Garage');
    expect(q(sr, '[data-testid="location-editor"]')).toBe(null);
  });

  it('creates one location for a double-click', async () => {
    const { el, store, sr } = await newLocation();
    const create = vi.spyOn(store.reference, 'createLocation');
    const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
    name.value = 'Attic';
    name.dispatchEvent(new Event('input'));

    const save = q(sr, '[data-testid="location-save"]') as HTMLButtonElement;
    save.click();
    save.click();
    await settle(el);

    expect(create).toHaveBeenCalledTimes(1);
  });

  describe('a top-level location whose Home Assistant area was deleted', () => {
    const orphaned = [loc('cellar', 'Cellar', null, 'area-gone'), loc('rack', 'Rack', 'cellar')];

    it('names the removed area in the Area field rather than "No area"', async () => {
      const { sr } = await editLocation('cellar', { locations: orphaned });
      const select = q(sr, '[data-testid="location-area"]') as HTMLSelectElement;

      expect(select.value).toBe('area-gone');
      expect(select.options[select.selectedIndex]?.textContent?.trim()).toBe('Removed area (area-gone)');
    });

    it('saves a rename without re-sending the area, which the backend would refuse', async () => {
      const { el, sr, store } = await editLocation('cellar', { locations: orphaned });
      const calls = recordUpdates(store);
      const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
      name.value = 'Old cellar';
      name.dispatchEvent(new Event('input'));

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls[0]?.changes).toEqual({ name: 'Old cellar' });
    });

    it('still sends an area the person picks', async () => {
      const { el, sr, store } = await editLocation('cellar', { locations: orphaned });
      const calls = recordUpdates(store);
      const select = q(sr, '[data-testid="location-area"]') as HTMLSelectElement;
      select.value = 'area-kitchen';
      select.dispatchEvent(new Event('change'));
      await settle(el);

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls[0]?.changes.areaId).toBe('area-kitchen');
    });
  });

  // Categories and tags each printed "N categories" above their list; locations
  // was the one tab that stated no total at all.
  it('states how many locations there are, counting every depth', async () => {
    const { sr } = await mount({ locations });
    expect(q(sr, '[data-testid="organize-location-count"]')?.textContent?.trim()).toBe('2 locations');
  });

  it('counts against the filter, like the value tabs do', async () => {
    const { el, sr } = await mount({ locations });
    const filter = q(sr, '[data-testid="organize-filter"]') as HTMLInputElement;
    filter.value = 'shelf';
    filter.dispatchEvent(new Event('input'));
    await settle(el);
    expect(q(sr, '[data-testid="organize-location-count"]')?.textContent?.trim()).toBe('1 location');
  });

  it('refuses to save a location with no name', async () => {
    const { el, sr } = await newLocation({ locations });

    (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
    await settle(el);
    expect(q(sr, '[data-testid="location-error"]')?.textContent).toContain('needs a name');
  });

  it('creates a new location from the toolbar', async () => {
    const { el, store, sr } = await newLocation({ locations });

    const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
    name.value = 'Attic';
    name.dispatchEvent(new Event('input'));
    (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.locationsFlatCache?.some((l) => l.name === 'Attic')).toBe(true);
  });

  it('makes a location inside the row it was asked for, on a wide screen and on a phone', async () => {
    for (const mobile of [false, true]) {
      const ctx = await mountTree({ locations, mobile });
      const { el, store, sr, tree } = ctx;
      if (mobile) {
        await clickTree(ctx, rowControl('tree-more', 'garage'));
        (q(sr, '[data-testid="location-sheet-new"]') as HTMLButtonElement).click();
        await settle(el);
        expect(q(sr, '[data-testid="location-sheet"]')).toBe(null);
      } else {
        await clickTree(ctx, rowControl('tree-new-inside', 'garage'));
      }
      expect(q(sr, '[data-testid="location-parent"]')?.textContent).toContain('Garage');

      const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
      name.value = 'Shelf B';
      name.dispatchEvent(new Event('input'));
      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);
      await settle(el);

      const made = store.state.value.locationsFlatCache?.find((l) => l.name === 'Shelf B');
      expect(made?.parent_id).toBe('garage');
      // The garage was collapsed; the new row is in view, ready for the next level.
      const row = tree.shadowRoot?.querySelector(`[data-testid="tree-row"][data-id="${made?.id}"]`);
      expect(row, `mobile: ${mobile}`).toBeTruthy();
      expect(tree.shadowRoot?.activeElement).toBe(row);
      el.remove();
    }
  });

  it('starts at the top level again from the toolbar after a row was used', async () => {
    const ctx = await mountTree({ locations });
    await clickTree(ctx, rowControl('tree-new-inside', 'garage'));
    (q(ctx.sr, '[data-testid="organize-new-location"]') as HTMLButtonElement).click();
    await settle(ctx.el);

    expect(ctx.sr.querySelectorAll('[data-testid="location-editor"]')).toHaveLength(1);
    expect(q(ctx.sr, '[data-testid="location-parent"]')?.textContent).toContain('Top level');
  });

  // The empty area option says what it does: nested locations inherit from the tree root, top-level ones have
  // nothing above.
  describe('area default option', () => {
    const areaDefault = (sr: ShadowRoot) =>
      (q(sr, '[data-testid="location-area"]') as HTMLSelectElement).options[0]?.textContent?.trim();

    it('reads as "No area" for a new location, which starts at the top level', async () => {
      const { sr } = await newLocation({ locations });

      expect(areaDefault(sr)).toBe('No area');
    });

    it('reads as "No area" when editing a location that has no parent', async () => {
      const { sr } = await editLocation('garage', { locations });

      expect(areaDefault(sr)).toBe('No area');
    });

    it('names the location tree, not the immediate parent, once there is a parent', async () => {
      const { sr } = await editLocation('shelf-a', { locations, under: 'garage' });

      expect(areaDefault(sr)).toBe('Inherit from location tree');
    });
  });

  // The area select warns that it rewrites the whole tree.
  describe('area change preview', () => {
    const previewText = (sr: ShadowRoot) =>
      q(sr, '[data-testid="location-area-preview"]')?.textContent?.replace(/\s+/g, ' ').trim();

    const editInGarage = (id: 'garage' | 'shelf-a', opts: { areas?: AreaRef[] } = {}) =>
      editLocation(id, { locations, areas: opts.areas, under: id === 'shelf-a' ? 'garage' : undefined });

    async function pickArea(el: HVOrganizeLocations, sr: ShadowRoot, areaId: string) {
      const select = q(sr, '[data-testid="location-area"]') as HTMLSelectElement;
      select.value = areaId;
      select.dispatchEvent(new Event('change'));
      await settle(el);
    }

    // The Parent location picker below it draws the card's chevron, so the
    // select beside it draws the same one instead of the browser's arrow.
    it('draws the card chevron on the area select', async () => {
      const { sr } = await editInGarage('shelf-a');
      const select = q(sr, '[data-testid="location-area"]') as HTMLSelectElement;

      expect(select.parentElement?.classList.contains('hv-select')).toBe(true);
      expect(
        select.parentElement?.querySelector(':scope > .chevron > svg[data-icon="chevronDown"]'),
      ).toBeTruthy();
    });

    it('says an area picked on a nested location lands on the tree root', async () => {
      const { el, sr } = await editInGarage('shelf-a');
      await pickArea(el, sr, 'area-kitchen');

      const text = previewText(sr);
      expect(text).toContain('Kitchen');
      expect(text).toContain('the whole Garage tree, 2 locations');
      expect(text).toContain('stored on Garage, not on this one');
      // The area name gets the same chip every other surface prints it in.
      expect(q(sr, '[data-testid="location-area-preview"]')?.querySelector('.hv-area-chip')).toBeTruthy();
    });

    it('says clearing the area empties the whole tree, and updates as the select changes', async () => {
      const { el, sr } = await editInGarage('garage');
      expect(previewText(sr)).toBeUndefined();

      await pickArea(el, sr, 'area-kitchen');
      expect(previewText(sr)).toContain('Assigns');

      await pickArea(el, sr, '');
      expect(previewText(sr)).toBe('Removes the area from the whole Garage tree, 2 locations.');
    });

    it('drops the tree wording for a location that is a tree of one', async () => {
      const { el, sr } = await editLocation('attic', { locations: [loc('attic', 'Attic')] });
      await pickArea(el, sr, 'area-kitchen');

      expect(previewText(sr)).toBe('Assigns Area: Kitchen to this location.');
    });

    it('names the area a nested location inherits, which the select cannot show', async () => {
      // "Inherit from location tree" says where the area comes from but never what it is.
      const { sr } = await editInGarage('shelf-a');
      expect(previewText(sr)).toBe('Inherits Area: Garage area from its location tree.');
    });

    it('stays quiet for a selection that changes nothing on save', async () => {
      const { sr } = await editInGarage('garage');
      expect(q(sr, '[data-testid="location-area-preview"]')).toBe(null);
    });

    it('hides the area field altogether when Home Assistant defines no areas', async () => {
      const { sr } = await editInGarage('garage', { areas: [] });
      expect(q(sr, '[data-testid="location-area"]')).toBe(null);
      expect(q(sr, '[data-testid="location-area-preview"]')).toBe(null);
      // With nothing beside it, the name field takes the row rather than half of it.
      expect(q(sr, '[data-testid="location-name"]')?.parentElement?.classList.contains('wide')).toBe(true);
    });
  });

  // aria-expanded on its own says only that something opened; which element it
  // opened was left to whatever happened to follow the picker in reading order.
  it('names the holder each location picker discloses, open or shut', async () => {
    const items = [makeItem({ id: '1', location_id: 'shelf-a' })];
    const { el, sr, tree } = await mountTree({ items, locations });

    for (const [action, picker, holderId] of [
      ['tree-edit', 'location-parent', 'location-parent-tree-holder'],
      ['tree-merge', 'merge-target', 'merge-target-tree-holder'],
    ]) {
      const id = defined(holderId, 'holder id');
      await clickTree({ el, tree }, `[data-testid="${action}"][data-id="garage"]`);
      const control = () => q(sr, `[data-testid="${picker}"]`) as HTMLButtonElement;

      expect(control().getAttribute('aria-controls'), picker).toBe(id);
      expect(control().getAttribute('aria-expanded'), picker).toBe('false');
      // The id has to resolve in both states — a picker pointing at nothing
      // announces as controlling nothing — so the holder outlives the tree.
      const shut = sr.getElementById(id);
      expect(shut, `${picker} shut`).toBeTruthy();
      expect(shut?.querySelector('hv-location-tree'), `${picker}: no tree while shut`).toBe(null);

      control().click();
      await settle(el);

      expect(control().getAttribute('aria-expanded'), picker).toBe('true');
      expect(control().getAttribute('aria-controls'), picker).toBe(id);
      expect(sr.getElementById(id)?.querySelector('hv-location-tree'), `${picker} open`).toBeTruthy();
      // The tree opens below the merge row, not inside it.
      const holder = sr.getElementById(id) as HTMLElement;
      const after = control().parentElement === holder.parentElement ? control() : control().parentElement;
      expect(holder.previousElementSibling, `${picker} placement`).toBe(after);
    }
  });

  it('excludes the location itself from its own parent picker, so no cycle is possible', async () => {
    const { el, sr, tree } = await mountTree({ locations });
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="garage"]');

    (q(sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
    await settle(el);

    const picker = q(sr, '[data-testid="location-parent-tree"]') as HTMLElement;
    const disabled = [...(picker.shadowRoot?.querySelectorAll('[data-testid="tree-row"][disabled]') ?? [])].map(
      (r) => (r as HTMLElement).dataset.id,
    );
    expect(disabled).toContain('garage');
  });

  // A move is sent with the rename only when the parent changed, with an explicit null for top level.
  describe('re-parenting', () => {
    const tree = [loc('garage', 'Garage'), loc('shelf-a', 'Shelf A', 'garage'), loc('attic', 'Attic')];

    async function editShelfA() {
      const ctx = await editLocation('shelf-a', { locations: tree, under: 'garage' });
      return { ...ctx, calls: recordUpdates(ctx.store) };
    }

    async function pickParent(el: HVOrganizeLocations, sr: ShadowRoot, testid: string) {
      (q(sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
      await settle(el);
      const picker = q(sr, '[data-testid="location-parent-tree"]') as HTMLElement;
      (picker.shadowRoot?.querySelector(testid) as HTMLButtonElement).click();
      await settle(el);
    }

    it('leaves the parent out of a rename that did not move anything', async () => {
      const { el, sr, calls } = await editShelfA();
      const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
      name.value = 'Shelf B';
      name.dispatchEvent(new Event('input'));

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls).toHaveLength(1);
      expect(calls[0]?.changes.name).toBe('Shelf B');
      expect('parentId' in defined(calls[0], 'first call').changes).toBe(false);
    });

    it('moves the subtree when a different parent is picked', async () => {
      const { el, sr, calls } = await editShelfA();
      await pickParent(el, sr, '[data-testid="tree-row"][data-id="attic"]');

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls[0]?.changes.parentId).toBe('attic');
    });

    it('sends an explicit null when the location is moved to the top level', async () => {
      const { el, sr, calls } = await editShelfA();
      await pickParent(el, sr, '[data-testid="tree-all"]');

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls[0]?.changes.parentId).toBeNull();
    });
  });

  // Picking an area moves the subtree to the top level of that area in one gesture.
  describe('filing a subtree under an area', () => {
    const tree = [loc('garage', 'Garage', null, 'area-garage'), loc('shelf-a', 'Shelf A', 'garage')];

    async function openParentPicker() {
      const ctx = await editLocation('shelf-a', { locations: tree, under: 'garage' });
      const calls = recordUpdates(ctx.store);
      (q(ctx.sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
      await settle(ctx.el);
      const picker = q(ctx.sr, '[data-testid="location-parent-tree"]') as HTMLElement;
      return { ...ctx, calls, picker };
    }

    it('offers every area, including the one nothing is filed under yet', async () => {
      const { picker } = await openParentPicker();
      const offered = [...(picker.shadowRoot?.querySelectorAll('[data-testid="tree-area-select"]') ?? [])].map(
        (b) => (b as HTMLElement).dataset.area,
      );
      expect(offered).toEqual(['area-garage', 'area-kitchen']);
    });

    it('moves the subtree to the top level of the area picked, in one save', async () => {
      const { el, sr, picker, calls } = await openParentPicker();
      (
        picker.shadowRoot?.querySelector(
          '[data-testid="tree-area-select"][data-area="area-kitchen"]',
        ) as HTMLButtonElement
      ).click();
      await settle(el);

      // Both halves of the move, on both controls that state them.
      expect(q(sr, '[data-testid="location-parent"]')?.textContent).toContain('Top level · Kitchen');
      expect((q(sr, '[data-testid="location-area"]') as HTMLSelectElement).value).toBe('area-kitchen');
      expect(q(sr, '[data-testid="location-area-preview"]')?.textContent).toContain('Kitchen');

      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);

      expect(calls[0]?.changes.parentId).toBeNull();
      expect(calls[0]?.changes.areaId).toBe('area-kitchen');
    });
  });

  // A root moved under another location gives up its area, and no cleared area is sent.
  describe('a top-level location with an area joining another tree', () => {
    const tree = [
      loc('garage', 'Garage', null, 'area-garage'),
      loc('shelf-a', 'Shelf A', 'garage'),
      loc('box', 'Box', null, 'area-kitchen'),
    ];

    async function moveBoxInto(testid: string) {
      const ctx = await editLocation('box', { locations: tree });
      const calls = recordUpdates(ctx.store);
      (q(ctx.sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
      await settle(ctx.el);
      const picker = q(ctx.sr, '[data-testid="location-parent-tree"]') as HTMLElement;
      (picker.shadowRoot?.querySelector(testid) as HTMLElement).click();
      await settle(ctx.el);
      return { ...ctx, calls };
    }

    const save = async (el: HVOrganizeLocations, sr: ShadowRoot) => {
      (q(sr, '[data-testid="location-save"]') as HTMLButtonElement).click();
      await settle(el);
    };

    it('states the area it leaves and the one it takes, and sends no area', async () => {
      const { el, sr, calls } = await moveBoxInto('[data-testid="tree-row"][data-id="garage"]');

      expect((q(sr, '[data-testid="location-area"]') as HTMLSelectElement).value).toBe('');
      const note = q(sr, '[data-testid="location-area-preview"]')?.textContent ?? '';
      expect(note).toContain('Leaves Kitchen');
      expect(note).toContain('Garage');

      await save(el, sr);
      expect(calls[0]?.changes).toEqual({ name: 'Box', parentId: 'garage' });
    });

    it('still sends an area picked during the move, for the whole tree', async () => {
      const { el, sr, calls } = await moveBoxInto('[data-testid="tree-row"][data-id="garage"]');
      const select = q(sr, '[data-testid="location-area"]') as HTMLSelectElement;
      select.value = 'area-kitchen';
      select.dispatchEvent(new Event('change'));
      await settle(el);
      expect(q(sr, '[data-testid="location-area-preview"]')?.textContent).toContain('whole Garage tree');

      await save(el, sr);
      expect(calls[0]?.changes).toEqual({ name: 'Box', parentId: 'garage', areaId: 'area-kitchen' });
    });

    it('gets its own area back when it is put back at the top level', async () => {
      const { el, sr, calls } = await moveBoxInto('[data-testid="tree-row"][data-id="garage"]');
      (q(sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
      await settle(el);
      const picker = q(sr, '[data-testid="location-parent-tree"]') as HTMLElement;
      (picker.shadowRoot?.querySelector('[data-testid="tree-all"]') as HTMLElement).click();
      await settle(el);

      expect((q(sr, '[data-testid="location-area"]') as HTMLSelectElement).value).toBe('area-kitchen');
      await save(el, sr);
      expect(calls[0]?.changes).toEqual({ name: 'Box' });
    });
  });

  it('guards a delete with an inline explanation, never a browser confirm', async () => {
    const items = [makeItem({ id: '1', location_id: 'shelf-a' })];
    const { el, store, sr, tree } = await mountTree({ items, locations });

    await clickTree({ el, tree }, '[data-testid="tree-delete"][data-id="garage"]');

    const guard = q(sr, '[data-testid="location-guard"]');
    expect(guard?.textContent).toContain('still contains');
    expect(guard?.textContent).toContain('1 item');
    expect(guard?.textContent).toContain('1 sub-location');
    // Nothing was deleted.
    expect(store.state.value.locationsFlatCache).toHaveLength(2);
  });

  // The mark sat on `.glyph`, the icon-picker button's class, so a span that
  // does nothing rendered as a 30×26 bordered box under a pointer cursor.
  it('inks the guard mark with warn and gives it nothing a button carries', async () => {
    const items = [makeItem({ id: '1', location_id: 'shelf-a' })];
    const { el, sr, tree } = await mountTree({ items, locations });

    await clickTree({ el, tree }, '[data-testid="tree-delete"][data-id="garage"]');

    const guard = q(sr, '[data-testid="location-guard"]');
    expect(guard?.querySelector('.guard-mark')).not.toBe(null);
    expect(guard?.querySelector('.glyph')).toBe(null);

    /** jsdom lays out no shadow DOM, so geometry is asserted on the stylesheet. */
    const css = componentCss('hv-organize-locations');
    expect(css).toMatch(/\.guard-mark \{[^}]*color: var\(--hv-warn\)/);
    expect(css).toMatch(/\.guard-mark \{[^}]*flex: none/);
  });

  it('deletes an empty location without a guard', async () => {
    const { el, store, sr, tree } = await mountTree({ locations: [loc('spare', 'Spare')] });

    await clickTree({ el, tree }, '[data-testid="tree-delete"][data-id="spare"]');
    await settle(el);

    expect(q(sr, '[data-testid="location-guard"]')).toBe(null);
    expect(store.state.value.locationsFlatCache).toHaveLength(0);
  });

  // A location row's name opens its items, like other Organize rows.
  it('opens the items behind a location from its name or its count', async () => {
    const items = [makeItem({ id: '1', location_id: 'shelf-a' })];
    for (const testid of ['tree-row', 'tree-count']) {
      const { el, store, tree } = await mountTree({ items, locations });
      let browsed = 0;
      el.addEventListener('browse', () => {
        browsed += 1;
      });

      await clickTree({ el, tree }, `[data-testid="${testid}"][data-id="garage"]`);

      expect(store.state.value.filters.locationIds, testid).toEqual(['garage']);
      // Organizing happens full-screen; so should the list it hands back.
      expect(browsed, testid).toBe(1);
      el.remove();
    }
  });

  // Touch has no hover, so the row's icons would be unreachable — the value rows
  // already solved this with a ⋮ and a sheet.
  it('puts a location’s actions in a sheet on touch, like the value rows', async () => {
    const items = [makeItem({ id: '1', location_id: 'garage' })];
    const { el, sr, tree } = await mountTree({ items, locations, mobile: true });
    expect(tree.shadowRoot?.querySelector('[data-testid="tree-edit"]')).toBe(null);

    await clickTree({ el, tree }, '[data-testid="tree-more"][data-id="garage"]');

    const sheet = q(sr, '[data-testid="location-sheet"]') as HTMLElement;
    expect(sheet.querySelector('[data-testid="location-sheet-show"]')?.textContent).toContain('Show 1 item');
    (sheet.querySelector('[data-testid="location-sheet-merge"]') as HTMLButtonElement).click();
    await settle(el);

    expect(q(sr, '[data-testid="location-merge"]')).toBeTruthy();
    expect(q(sr, '[data-testid="location-sheet"]')).toBe(null);
  });

  it('offers "Add item here" in a location’s sheet, narrowing the list to it first', async () => {
    const items = [makeItem({ id: '1', location_id: 'garage' })];
    const { el, store, sr, tree } = await mountTree({ items, locations, mobile: true });
    let added = 0;
    el.addEventListener('add-item', () => {
      added += 1;
    });

    await clickTree({ el, tree }, '[data-testid="tree-more"][data-id="garage"]');
    const sheet = q(sr, '[data-testid="location-sheet"]') as HTMLElement;
    (sheet.querySelector('[data-testid="location-sheet-add"]') as HTMLButtonElement).click();
    await settle(el);

    // The host files the new item by the filter, as the list's own "+" does.
    expect(store.state.value.filters.locationIds).toEqual(['garage']);
    expect(added).toBe(1);
  });

  it('merges a location: items move, children re-parent, the husk is deleted', async () => {
    const items = [makeItem({ id: '1', location_id: 'garage' }), makeItem({ id: '2', location_id: 'garage' })];
    const { el, store, sr, tree } = await mountTree({
      items,
      locations: [...locations, loc('workshop', 'Workshop')],
    });

    await clickTree({ el, tree }, '[data-testid="tree-merge"][data-id="garage"]');
    expect(q(sr, '[data-testid="merge-effect"]')?.textContent).toContain('Pick a location or an area');

    (q(sr, '[data-testid="merge-target"]') as HTMLButtonElement).click();
    await settle(el);
    const picker = q(sr, '[data-testid="merge-target-tree"]') as HTMLElement;
    // The target cannot be inside what is being merged away — neither the
    // location itself nor anything under it.
    const disabled = () =>
      [...(picker.shadowRoot?.querySelectorAll('[data-testid="tree-row"][disabled]') ?? [])].map(
        (r) => (r as HTMLElement).dataset.id,
      );
    expect(disabled()).toContain('garage');
    (picker.shadowRoot?.querySelector('[data-testid="tree-twisty"]') as HTMLButtonElement).click();
    await settle(el);
    expect(disabled()).toEqual(expect.arrayContaining(['garage', 'shelf-a']));

    await clickTree({ el, tree: picker }, '[data-testid="tree-row"][data-id="workshop"]');
    expect(q(sr, '[data-testid="merge-effect"]')?.textContent).toContain('2 items and 1 sub-location');

    (q(sr, '[data-testid="merge-apply"]') as HTMLButtonElement).click();
    for (let i = 0; i < 6; i += 1) await settle(el);

    expect(store.state.value.items.every((i) => i.location_id === 'workshop')).toBe(true);
    expect(store.state.value.locationsFlatCache?.find((l) => l.id === 'shelf-a')?.parent_id).toBe('workshop');
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === 'garage')).toBe(false);
    expect(q(sr, '[data-testid="rewrite-label"]')?.textContent?.trim()).toBe('Merged 2 items');
  });

  // An item can stand directly in an area, so emptying a sub-location into
  // the area above it is a merge like any other.
  it('merges a location into an area: items stand in it, children become its roots', async () => {
    const items = [makeItem({ id: '1', location_id: 'garage' }), makeItem({ id: '2', location_id: 'garage' })];
    const { el, store, hass, sr, tree } = await mountTree({ items, locations });

    await clickTree({ el, tree }, '[data-testid="tree-merge"][data-id="garage"]');
    (q(sr, '[data-testid="merge-target"]') as HTMLButtonElement).click();
    await settle(el);
    const picker = q(sr, '[data-testid="merge-target-tree"]') as HTMLElement;
    // An empty area is a target too.
    await clickTree({ el, tree: picker }, '[data-testid="tree-area-select"][data-area="area-kitchen"]');
    expect(q(sr, '[data-testid="merge-target"]')?.textContent).toContain('Kitchen');
    expect(q(sr, '[data-testid="merge-effect"]')?.textContent).toContain('"Kitchen"');

    (q(sr, '[data-testid="merge-apply"]') as HTMLButtonElement).click();
    for (let i = 0; i < 6; i += 1) await settle(el);

    const bulk = hass.__messages.find((m) => m.type === 'haventory/item/bulk') as {
      operations: { payload: Record<string, unknown> }[];
    };
    expect(bulk.operations.map((o) => o.payload)).toEqual([
      expect.objectContaining({ item_id: '1', area_id: 'area-kitchen' }),
      expect.objectContaining({ item_id: '2', area_id: 'area-kitchen' }),
    ]);
    expect(bulk.operations.some((o) => 'location_id' in o.payload)).toBe(false);
    expect(hass.__messages).toContainEqual(
      expect.objectContaining({
        type: 'haventory/location/update',
        location_id: 'shelf-a',
        parent_id: null,
        area_id: 'area-kitchen',
      }),
    );
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === 'garage')).toBe(false);
  });

  it('merges a box as one item, leaving what it holds inside it', async () => {
    const garagePath = loc('garage', 'Garage').path;
    const items = [
      makeItem({ id: 'box', location_id: 'garage', content_count: 1 }),
      makeItem({
        id: 'drill',
        container_id: 'box',
        container_path: [{ id: 'box', name: 'Box' }],
        location_path: garagePath,
      }),
    ];
    const { el, store, hass, sr, tree } = await mountTree({
      items,
      locations: [...locations, loc('workshop', 'Workshop')],
    });

    await clickTree({ el, tree }, '[data-testid="tree-merge"][data-id="garage"]');
    (q(sr, '[data-testid="merge-target"]') as HTMLButtonElement).click();
    await settle(el);
    const picker = q(sr, '[data-testid="merge-target-tree"]') as HTMLElement;
    await clickTree({ el, tree: picker }, '[data-testid="tree-row"][data-id="workshop"]');
    (q(sr, '[data-testid="merge-apply"]') as HTMLButtonElement).click();
    for (let i = 0; i < 6; i += 1) await settle(el);

    const bulk = hass.__messages.find((m) => m.type === 'haventory/item/bulk') as {
      operations: { payload: Record<string, unknown> }[];
    };
    expect(bulk.operations.map((o) => o.payload.item_id)).toEqual(['box']);
    expect(store.state.value.items.find((i) => i.id === 'drill')?.container_id).toBe('box');
  });

  it('keeps the location when its items could not all be moved', async () => {
    const items = [makeItem({ id: '1', location_id: 'garage' })];
    const { el, store, sr, tree } = await mountTree({
      items,
      locations: [...locations, loc('workshop', 'Workshop')],
    });
    // The batch reports per-operation failures rather than throwing.
    store.bulkExecute = async () => ({
      succeeded: [],
      failed: [
        {
          op: { op_id: 'x', kind: 'item_move', payload: { item_id: '1' } },
          error: { code: 'conflict', message: 'stale' },
          itemId: '1',
        },
      ],
      cancelled: false,
    });
    await clickTree({ el, tree }, '[data-testid="tree-merge"][data-id="garage"]');
    (q(sr, '[data-testid="merge-target"]') as HTMLButtonElement).click();
    await settle(el);
    const picker = q(sr, '[data-testid="merge-target-tree"]') as HTMLElement;
    await clickTree({ el, tree: picker }, '[data-testid="tree-row"][data-id="workshop"]');
    (q(sr, '[data-testid="merge-apply"]') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i += 1) await settle(el);

    // Deleting it would have failed anyway — say why instead.
    expect(store.state.value.locationsFlatCache?.some((l) => l.id === 'garage')).toBe(true);
    expect(q(sr, '[data-testid="rewrite-error"]')?.textContent).toContain('was kept');
  });
});

// A disclosure opened near the bottom of the scrolling `.body` scrolls into view.
describe('hv-organize-locations: disclosures come into view', () => {
  const locations = [loc('garage', 'Garage', null, 'area-garage'), loc('shelf-a', 'Shelf A', 'garage')];
  const items = [
    makeItem({ id: '1', location_id: 'shelf-a', tags: ['battery'], category: 'Tools' }),
    makeItem({ id: '2', tags: ['aa'], category: 'Consumables', status: 'missing' }),
  ];

  // jsdom has no layout or `scrollIntoView`, so pin the call and its options.
  type Scrollable = { scrollIntoView?: (options?: unknown) => void };
  let scrolls: { el: Element; options: unknown }[] = [];
  beforeEach(() => {
    scrolls = [];
    (Element.prototype as Scrollable).scrollIntoView = function (this: Element, options?: unknown) {
      scrolls.push({ el: this, options });
    };
  });
  afterEach(() => {
    delete (Element.prototype as Scrollable).scrollIntoView;
    document.body.innerHTML = '';
  });

  const scrolled = () => scrolls.map((s) => s.el);

  it('brings the location delete guard into view', async () => {
    const { el, sr, tree } = await mountTree({ items, locations });
    await clickTree({ el, tree }, '[data-testid="tree-delete"][data-id="garage"]');

    expect(scrolled()).toEqual([q(sr, '[data-testid="location-guard"]')]);
    expect(q(sr, '[data-testid="location-guard"]')?.contains(sr.activeElement)).toBe(false);
  });

  it('brings the location editor into view and puts the caret in its name field', async () => {
    const { el, sr, tree } = await mountTree({ locations });
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="garage"]');

    expect(scrolled()).toEqual([q(sr, '[data-testid="location-editor"]')]);
    expect(sr.activeElement).toBe(q(sr, '[data-testid="location-name"]'));
  });

  // The pane must not jump while the household is typing in the form it just
  // opened, nor when anything else re-renders the tab.
  it('scrolls once per open, not on the re-renders that follow', async () => {
    const { el, sr, tree } = await mountTree({ locations });
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="garage"]');
    expect(scrolls).toHaveLength(1);

    const name = q(sr, '[data-testid="location-name"]') as HTMLInputElement;
    name.value = 'Big Garage';
    name.dispatchEvent(new Event('input'));
    await settle(el);

    el.requestUpdate();
    await settle(el);

    expect(scrolls).toHaveLength(1);
  });

  // Slotted there, not appended: below a long tree nothing says which row it is about.
  it('opens each disclosure under the row it belongs to', async () => {
    for (const [mobile, control, testid] of [
      [true, 'tree-more', 'location-sheet'],
      [false, 'tree-edit', 'location-editor'],
      [false, 'tree-new-inside', 'location-editor'],
      [false, 'tree-merge', 'location-merge'],
      [false, 'tree-delete', 'location-guard'],
    ] as const) {
      const { el, sr, tree } = await mountTree({ items, locations, mobile });
      await clickTree({ el, tree }, rowControl(control, 'garage'));

      const disclosure = q(sr, `[data-testid="${testid}"]`);
      const slot = disclosure?.parentElement?.assignedSlot;
      expect(slot?.previousElementSibling?.getAttribute('data-id'), testid).toBe('garage');
      expect(scrolled(), testid).toEqual([disclosure]);
      el.remove();
      scrolls = [];
    }
  });

  it('keeps a pick or a text selection inside the form from browsing the list', async () => {
    const { el, sr, tree, store } = await mountTree({ locations: [...locations, loc('attic', 'Attic')] });
    let browsed = 0;
    el.addEventListener('browse', () => (browsed += 1));
    await clickTree({ el, tree }, rowControl('tree-edit', 'garage'));

    q(sr, '[data-testid="location-name"]')?.dispatchEvent(new Event('select', { bubbles: true }));
    (q(sr, '[data-testid="location-parent"]') as HTMLButtonElement).click();
    await settle(el);
    const parents = q(sr, '[data-testid="location-parent-tree"]') as HTMLElement;
    await clickTree({ el, tree: parents }, '[data-testid="tree-row"][data-id="attic"]');

    expect(q(sr, '[data-testid="location-parent"]')?.textContent).toContain('Attic');
    expect(store.state.value.filters.locationIds).toEqual([]);
    expect(browsed).toBe(0);
  });

  it('takes back an open parent list on Escape first, then the form, never the dialog', async () => {
    const { el, sr, tree } = await mountTree({ locations });
    const behind = vi.fn();
    el.addEventListener('keydown', behind);
    await clickTree({ el, tree }, rowControl('tree-edit', 'garage'));
    const parent = q(sr, '[data-testid="location-parent"]') as HTMLButtonElement;
    parent.focus();
    parent.click();
    await settle(el);
    const escape = async () => {
      parent.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
      await settle(el);
    };

    await escape();
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(sr.activeElement).toBe(parent);

    await escape();
    expect(q(sr, '[data-testid="location-editor"]')).toBe(null);
    expect(behind).not.toHaveBeenCalled();
  });

  it('scrolls again when a second row opens the same kind of disclosure', async () => {
    const { el, sr, tree } = await mountTree({ locations: [loc('garage', 'Garage'), loc('attic', 'Attic')] });
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="garage"]');
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="attic"]');

    expect(scrolls).toHaveLength(2);
    expect(scrolls[1]?.el).toBe(q(sr, '[data-testid="location-editor"]'));
  });

  // On a phone the ⋮ sheet is the only way to the row's actions, so it scrolls into view.
  it('brings the location ⋮ sheet into view', async () => {
    const { el, sr, tree } = await mountTree({ items, locations, mobile: true });
    await clickTree({ el, tree }, '[data-testid="tree-more"][data-id="garage"]');

    expect(scrolled()).toEqual([q(sr, '[data-testid="location-sheet"]')]);
    expect(scrolls[0]?.options).toEqual({ block: 'nearest' });
    // A menu of what the row can do, not a form: it claims no field, so the
    // caret stays where the tap left it.
    expect(q(sr, '[data-testid="location-sheet"]')?.contains(sr.activeElement)).toBe(false);
  });

  // The sheet closes as the editor it launched opens, and it is the editor the
  // household is now looking at.
  it('follows the ⋮ sheet to the editor it opens', async () => {
    const { el, sr, tree } = await mountTree({ items, locations, mobile: true });
    await clickTree({ el, tree }, '[data-testid="tree-more"][data-id="garage"]');
    (q(sr, '[data-testid="location-sheet-edit"]') as HTMLButtonElement).click();
    await settle(el);

    expect(q(sr, '[data-testid="location-sheet"]')).toBe(null);
    expect(scrolls).toHaveLength(2);
    expect(scrolls[1]?.el).toBe(q(sr, '[data-testid="location-editor"]'));
    expect(sr.activeElement).toBe(q(sr, '[data-testid="location-name"]'));
  });
});

describe('hv-organize-locations: the id an automation names', () => {
  const locations = [loc('garage', 'Garage', null, 'area-garage'), loc('shelf-a', 'Shelf A', 'garage')];
  let clipboard: ClipboardStub;

  beforeEach(() => {
    clipboard = stubClipboard();
  });

  afterEach(() => clipboard());

  // `CopyFlash` is specced in `ui/clipboard.test.ts`; here, the wiring and the reset on the next open.
  it('shows a location its id, copies it, and forgets it on the next open', async () => {
    const { el, sr } = await editLocation('garage', { locations });
    expect(q(sr, '[data-testid="location-id"]')?.textContent?.trim()).toBe('garage');

    const button = q<HTMLButtonElement>(sr, '[data-testid="location-copy-id"]')!;
    expect(button.textContent?.trim()).toBe('Copy');
    button.click();
    await settle(el);

    expect(clipboard.writes).toEqual(['garage']);
    expect(q(sr, '[data-testid="location-copy-id"]')?.textContent?.trim()).toBe('Copied');

    (q(sr, '[data-testid="location-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    const tree = q(sr, '[data-testid="organize-tree"]') as HTMLElement;
    await clickTree({ el, tree }, '[data-testid="tree-edit"][data-id="garage"]');

    expect(q(sr, '[data-testid="location-copy-id"]')?.textContent?.trim()).toBe('Copy');
  });

  it('offers no id on the editor for a location that does not exist yet', async () => {
    const { sr } = await newLocation({ locations });

    expect(q(sr, '[data-testid="location-editor"]')).toBeTruthy();
    expect(q(sr, '[data-testid="location-id"]')).toBe(null);
    expect(q(sr, '[data-testid="location-copy-id"]')).toBe(null);
  });
});
