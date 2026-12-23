/** The editor that opens in a row, and what it survives. */
import { makeItem, q, settle } from '../test.utils';
import {
  deletedNotice,
  loc,
  mountShell,
  typeInto,
  DELETED_ELSEWHERE,
  DELETED_ELSEWHERE_UNSAVED,
} from '../test.card-shell';
import type { HVCardShell } from './hv-card-shell';
import type { Item, Location } from '../store/types';

describe('hv-card-shell: inline editing', () => {
  const editor = (sr: ShadowRoot) =>
    (sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelector('hv-item-editor') as
      (HTMLElement & { dirty: boolean }) | null;
  const row = (sr: ShadowRoot, id: string) =>
    [...((sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelectorAll('hv-list-row') ?? [])]
      .map((r) => r as HTMLElement & { item: Item })
      .find((r) => r.item.id === id) ?? null;

  it('expands the row in place instead of opening a dialog', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'AA Batteries' })] });
    expect(editor(sr)).toBe(null);

    const r = row(sr, '1')!;
    (r.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    expect(editor(sr)).toBeTruthy();
    expect(editor(sr)?.shadowRoot?.textContent).toContain('AA Batteries — editing');
    // The collapsed row is replaced by the expander, not duplicated.
    expect(row(sr, '1')).toBe(null);
  });

  it('pins an empty expander at the top for Add item', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    expect(editor(sr)?.shadowRoot?.textContent).toContain('New item');
    // The existing row is still listed underneath.
    expect(row(sr, '1')).toBeTruthy();
  });

  it('saves an edit through the store and collapses', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.name).toBe('New');
    expect(editor(sr)).toBe(null);
  });

  it('asks before a link of Home Assistant takes the page away with something typed', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    q<HTMLButtonElement>(row(sr, '1')!, '[data-testid="row-edit"]')?.click();
    await settle(el);
    typeInto(q<HTMLInputElement>(editor(sr)!, '[data-testid="editor-name"]')!, 'Not saved');
    await settle(el);

    const sidebar = document.createElement('a');
    sidebar.href = '/history';
    document.body.append(sidebar);
    sidebar.click();
    await settle(el);
    sidebar.remove();

    expect(q<HTMLElement & { open: boolean }>(sr, '[data-testid="host-confirm"]')?.open).toBe(true);
    expect(location.pathname).not.toBe('/history');
  });

  it('creates an item from the empty expander', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'Brand new';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items.map((i) => i.name)).toContain('Brand new');
  });

  it('does not count a double click on Save against the row beneath', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 2 })] });
    q<HTMLButtonElement>(sr, '[data-testid="add-item"]')?.click();
    await settle(el);
    typeInto(q<HTMLInputElement>(editor(sr)!, '[data-testid="editor-name"]')!, 'Brand new');
    q<HTMLButtonElement>(editor(sr)!, '[data-testid="editor-save"]')?.click();
    await settle(el);
    await settle(el);

    const plus = q<HTMLButtonElement>(row(sr, '1')!, '[data-testid="row-increment"]')!;
    plus.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 2 }));
    await settle(el);
    expect(store.state.value.items.find((i) => i.id === '1')?.quantity).toBe(2);
  });

  it('keeps the expander open when the save is rejected', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    store['ws'].updateItem = async () => {
      throw { code: 'conflict', message: 'version conflict' };
    };

    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(editor(sr)?.querySelector('[data-testid="banner-entry"]')).toBeTruthy();
  });

  it('closes on cancel', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    expect(editor(sr)).toBe(null);
  });

  it('opens only one expander at a time', async () => {
    const items = [makeItem({ id: '1', name: 'One' }), makeItem({ id: '2', name: 'Two' })];
    const { el, sr } = await mountShell({ items });

    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);
    (row(sr, '2')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const editors = (sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelectorAll('hv-item-editor');
    expect(editors).toHaveLength(1);
    expect(editor(sr)?.shadowRoot?.textContent).toContain('Two — editing');
  });

  it('asks before throwing away unsaved edits', async () => {
    const items = [makeItem({ id: '1', name: 'One' }), makeItem({ id: '2', name: 'Two' })];
    const { el, sr } = await mountShell({ items });

    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'Edited';
    nameInput.dispatchEvent(new Event('input'));
    await settle(el);

    (row(sr, '2')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    // Still on the first item, with a prompt in the way.
    const confirm = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(confirm.open).toBe(true);
    expect(editor(sr)?.shadowRoot?.textContent).toContain('One — editing');

    (confirm.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);
    expect(editor(sr)?.shadowRoot?.textContent).toContain('Two — editing');
  });

  it('deletes from inside the expander, via the same confirmation', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Doomed' })] });
    (row(sr, '1')!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-delete"]') as HTMLButtonElement).click();
    await settle(el);

    const confirm = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(confirm.open).toBe(true);
    (confirm.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);

    expect(store.state.value.items).toHaveLength(0);
    expect(editor(sr)).toBe(null);
  });
});

// Search, filter and sort changes must not blank the list, which would rebuild the open form and lose the
// typing.
describe('hv-card-shell: the open editor survives a refetch', () => {
  const list = (sr: ShadowRoot) => sr.querySelector('hv-list') as HTMLElement;
  const editor = (sr: ShadowRoot) =>
    (list(sr).shadowRoot?.querySelector('hv-item-editor') as HTMLElement | null) ?? null;
  const nameField = (sr: ShadowRoot) =>
    editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;

  const openAndType = async (el: HVCardShell, sr: ShadowRoot, id: string, typed: string) => {
    const row = [...(list(sr).shadowRoot?.querySelectorAll('hv-list-row') ?? [])]
      .map((r) => r as HTMLElement & { item: Item })
      .find((r) => r.item.id === id)!;
    (row.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);
    const field = nameField(sr);
    field.value = typed;
    field.dispatchEvent(new Event('input'));
    await settle(el);
    return editor(sr)!;
  };

  const twoItems = () => [
    makeItem({ id: '1', name: 'Target', quantity: 9, low_stock_threshold: 1 }),
    makeItem({ id: '2', name: 'Decoy', quantity: 0, low_stock_threshold: 4 }),
  ];

  it.each([
    ['survives typing in the search box', { q: 'Tar' }],
    ['survives a filter toggle', { lowStockOnly: true }],
    // A sort change skips the tree refresh, so it moves no editor-epoch input.
    ['survives a sort change', { sort: { field: 'name', order: 'desc' } }],
  ] as const)('%s', async (_title, patch) => {
    const { el, store, sr } = await mountShell({ items: twoItems() });
    const before = await openAndType(el, sr, '1', 'Target EDITED');

    store.setFilters(patch);
    await settle(el);
    await settle(el);

    expect(editor(sr)).toBe(before);
    expect(nameField(sr).value).toBe('Target EDITED');
  });

  it('pins the row, and says so, when the filter stops matching it', async () => {
    const { el, store, sr } = await mountShell({ items: twoItems() });
    const before = await openAndType(el, sr, '1', 'Target EDITED');

    // Item 1 has stock to spare, so "low stock only" excludes exactly it.
    store.setFilters({ lowStockOnly: true });
    await settle(el);
    await settle(el);

    expect(store.state.value.items.map((i) => i.id)).toEqual(['2']);
    expect(editor(sr)).toBe(before);
    expect(nameField(sr).value).toBe('Target EDITED');
    expect(list(sr).shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')?.textContent).toContain(
      'No longer matches the current filters',
    );
  });

  it('releases the pin on cancel', async () => {
    const { el, store, sr } = await mountShell({ items: twoItems() });
    await openAndType(el, sr, '1', 'Target EDITED');
    store.setFilters({ lowStockOnly: true });
    await settle(el);
    await settle(el);

    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    // Typed edits are on the form, so Cancel asks; the pin survives the question
    // and is released by the answer.
    const guard = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & {
      open: boolean;
    };
    expect(guard.open).toBe(true);
    (guard.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);

    expect(editor(sr)).toBe(null);
    expect(list(sr).shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')).toBe(null);
  });

  it('releases the pin on save', async () => {
    const { el, store, sr } = await mountShell({ items: twoItems() });
    await openAndType(el, sr, '1', 'Target EDITED');
    store.setFilters({ lowStockOnly: true });
    await settle(el);
    await settle(el);

    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items.find((i) => i.id === '1')?.name).toBe('Target EDITED');
    expect(editor(sr)).toBe(null);
    expect(list(sr).shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')).toBe(null);
  });

  // A row deleted elsewhere closes its form with a notice, mentioning lost typing only when there was some.
  it.each([
    { from: 'this card', typed: 'Target EDITED', notice: null },
    { from: 'another device', typed: 'Target EDITED', notice: DELETED_ELSEWHERE_UNSAVED },
    { from: 'another device', typed: null, notice: DELETED_ELSEWHERE },
  ])(
    'closes rather than pins when the item is deleted from $from (typed: $typed)',
    async ({ from, typed, notice }) => {
      const { el, store, hass, sr } = await mountShell({ items: twoItems() });
      if (typed) {
        await openAndType(el, sr, '1', typed);
      } else {
        const row = [...(list(sr).shadowRoot?.querySelectorAll('hv-list-row') ?? [])].find(
          (r) => (r as HTMLElement & { item: Item }).item.id === '1',
        );
        (row?.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
        await settle(el);
      }
      expect(editor(sr)).toBeTruthy();

      if (from === 'this card') await store.list.deleteItem('1', 1);
      else hass.__deleteElsewhere('1');
      await settle(el);

      expect(editor(sr)).toBe(null);
      expect(list(sr).shadowRoot?.querySelector('[data-testid="pinned-editor-hint"]')).toBe(null);
      expect(deletedNotice(sr)).toBe(notice);
    },
  );
});

// The inline expander renders the editor through `hv-list`'s template callback, so it is the one surface where
// shell state can stop at the host.
describe('hv-card-shell: inline editor reactivity', () => {
  type EditorProps = {
    locations: Location[] | null;
    locationTree: { id: string }[];
    tagSuggestions: string[];
    busy: boolean;
    errorMessage: string | null;
  };
  const list = (sr: ShadowRoot) => sr.querySelector('hv-list') as HTMLElement & { editorEpoch: unknown };
  const editor = (sr: ShadowRoot) =>
    list(sr).shadowRoot?.querySelector('hv-item-editor') as (HTMLElement & EditorProps) | null;
  const row = (sr: ShadowRoot, id: string) =>
    [...(list(sr).shadowRoot?.querySelectorAll('hv-list-row') ?? [])]
      .map((r) => r as HTMLElement & { item: Item })
      .find((r) => r.item.id === id) ?? null;
  const openEditor = async (el: HVCardShell, sr: ShadowRoot, id: string) => {
    (row(sr, id)!.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);
  };

  it('delivers a location created elsewhere into the open expander', async () => {
    const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Drill' })] });
    await openEditor(el, sr, '1');
    expect(editor(sr)?.locations ?? []).toHaveLength(0);

    hass.__setLocations([loc('L1', 'Garage')]);
    hass.__emit('locations', 'created', { location_id: 'L1' });
    await settle(el);
    await settle(el);

    expect(editor(sr)?.locations?.map((l) => l.name)).toEqual(['Garage']);
    expect(editor(sr)?.locationTree.map((n) => n.id)).toEqual(['L1']);
  });

  it('delivers a newly named tag into the open expander’s suggestions', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Drill' })] });
    await openEditor(el, sr, '1');
    expect(editor(sr)?.tagSuggestions).toEqual([]);

    store.facets.addDraftValue('tag', 'power-tools');
    await settle(el);

    expect(editor(sr)?.tagSuggestions).toEqual(['power-tools']);
  });

  it('carries the save busy state into the open expander', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    let land!: (item: Item) => void;
    store['ws'].updateItem = () => new Promise<Item>((resolve) => (land = resolve));

    await openEditor(el, sr, '1');
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);

    const save = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement;
    expect(editor(sr)?.busy).toBe(true);
    expect(save.textContent?.trim()).toBe('Saving…');
    expect(save.disabled).toBe(true);

    land(makeItem({ id: '1', name: 'New', version: 2 }));
    await settle(el);
  });

  // The expander can be scrolled well past the card's banner list, so a save
  // that did not land has to say so inside the form the user is still looking at.
  it('shows a rejected save inside the open expander and clears the busy state', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    store['ws'].updateItem = async () => {
      throw { code: 'storage_error', message: 'the store is read-only' };
    };

    await openEditor(el, sr, '1');
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    const banner = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-error"]');
    expect(banner?.textContent).toContain('the store is read-only');
    expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
    expect(editor(sr)?.busy).toBe(false);
    expect(
      (
        editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement
      ).textContent?.trim(),
    ).toBe('Save');
  });

  it('makes one item however often Ctrl+Enter is pressed', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    const create = vi.spyOn(store.list, 'createItem');
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);
    const form = editor(sr)?.shadowRoot;
    const nameInput = form?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'Drill';
    nameInput.dispatchEvent(new Event('input'));
    for (let i = 0; i < 3; i += 1) {
      nameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    }
    await settle(el);

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('says a conflict in the same words the card banner uses', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    store['ws'].updateItem = async () => {
      throw { code: 'conflict', message: 'version conflict: expected 1, actual 2' };
    };

    await openEditor(el, sr, '1');
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    const banners = editor(sr)?.querySelectorAll<HTMLElement>('[data-testid="banner-entry"]') ?? [];
    expect(banners).toHaveLength(1);
    expect(banners[0]?.shadowRoot?.textContent).toContain('Someone else changed this item');
    expect(banners[0]?.querySelector('[data-testid="banner-reapply"]')).toBeTruthy();
    expect(editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-error"]')).toBe(null);
    expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
  });

  it('drops the error again when the next edit opens', async () => {
    const items = [makeItem({ id: '1', name: 'Old' }), makeItem({ id: '2', name: 'Other' })];
    const { el, store, sr } = await mountShell({ items });
    store['ws'].updateItem = async () => {
      throw { code: 'storage_error', message: 'the store is read-only' };
    };

    await openEditor(el, sr, '1');
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    expect(editor(sr)?.errorMessage).toBe('the store is read-only');

    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    await openEditor(el, sr, '2');
    expect(editor(sr)?.errorMessage).toBe(null);
  });

  // The queue keeps one entry for a whole outage, so a refused save need not add one.
  it('keeps the typing when a save meets an outage the card already reports', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })] });
    store.errors.push(new Error('socket closed'));
    store['ws'].updateItem = async () => {
      throw new Error('socket closed');
    };

    await openEditor(el, sr, '1');
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(editor(sr)?.shadowRoot?.querySelector<HTMLInputElement>('[data-testid="editor-name"]')?.value).toBe(
      'New',
    );
    expect(editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-error"]')).toBeTruthy();
  });

  it('keeps a new item typed during an outage the card already reports', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    store.errors.push(new Error('socket closed'));
    store['ws'].createItem = async () => {
      throw new Error('socket closed');
    };
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);
    const nameInput = editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    nameInput.value = 'New';
    nameInput.dispatchEvent(new Event('input'));
    (editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(editor(sr)?.shadowRoot?.querySelector('[data-testid="editor-error"]')).toBeTruthy();
  });

  // The location tree is state the form renders, so replacing it (as a filter change does) must redraw the
  // list.
  it('moves the epoch when the location tree the open form reads is replaced', async () => {
    const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Drill' })] });
    await openEditor(el, sr, '1');
    const before = list(sr).editorEpoch;

    hass.__setLocations([loc('L1', 'Garage')]);
    hass.__emit('locations', 'created', { location_id: 'L1' });
    await settle(el);
    await settle(el);

    expect(list(sr).editorEpoch).not.toBe(before);
    expect(editor(sr)?.locationTree.map((n) => n.id)).toEqual(['L1']);
  });
});
