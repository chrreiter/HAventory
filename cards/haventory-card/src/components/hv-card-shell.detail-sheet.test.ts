/** The phone's detail sheet as the card hosts it. */
import type { Store } from '../store/store';
import { all, defined, makeItem, settle } from '../test.utils';
import {
  deletedNotice,
  firstRow,
  mountShell,
  typeInto,
  DELETED_ELSEWHERE,
  DELETED_ELSEWHERE_UNSAVED,
} from '../test.card-shell';
import { deepActiveElement, deepFocusables } from '../ui/dialog-focus';
import type { HVBanner } from './hv-banner';
import type { HVCardShell } from './hv-card-shell';
import type { Item } from '../store/types';

describe('hv-card-shell: mobile detail sheet', () => {
  const sheet = (sr: ShadowRoot) =>
    sr.querySelector('[data-testid="card-detail-sheet"]') as HTMLElement & { open: boolean; item: Item | null };

  /** Open the sheet on the first row, rename the item in the form and save. */
  const editInSheet = async (el: HVCardShell, sr: ShadowRoot) => {
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const editor = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]') as HTMLElement;
    const name = editor.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    name.value = 'New';
    name.dispatchEvent(new Event('input'));
    await settle(el);

    (editor.shadowRoot?.querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
  };

  it('opens the sheet on tap instead of expanding the row', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'AA Batteries' })], mobile: true });
    expect(sheet(sr).open).toBe(false);

    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    expect(sheet(sr).open).toBe(true);
    expect(sheet(sr).item?.id).toBe('1');
    // No inline expander on touch.
    expect((sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelector('hv-item-editor')).toBe(null);
  });

  it('holds the focus through its form, so Escape closes it and gives the focus back', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    const row = firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement;
    const at = () => deepActiveElement()?.dataset.testid;
    const press = async (key: string) => {
      deepActiveElement()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));
      await settle(el);
    };
    row.focus();
    await press('Enter');
    expect(at()).toBe('bottom-sheet');

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-edit"]') as HTMLButtonElement).click();
    await settle(el);
    expect(at()).toBe('editor-name');
    await press('Escape');
    expect(at()).toBe('bottom-sheet');

    await press('Escape');
    expect(sheet(sr).open).toBe(false);
    expect(deepActiveElement()).toBe(row);
  });

  it('is not rendered at all on desktop', async () => {
    const { sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: false });
    expect(sr.querySelector('[data-testid="card-detail-sheet"]')).toBe(null);
  });

  it('drives quantity from the sheet hero', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 5 })], mobile: true });
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-increment"]') as HTMLButtonElement).click();
    await settle(el);
    expect(store.state.value.items[0]?.quantity).toBe(6);
  });

  describe('marking a date done', () => {
    const date = (id: string, day: string, count?: number) => ({
      id,
      date: day,
      anchor: day,
      interval: count === undefined ? null : { unit: 'days' as const, count },
      note: null,
    });
    const inSheet = (sr: ShadowRoot, testid: string) =>
      all<HTMLButtonElement>(sheet(sr), `[data-testid="${testid}"]`);
    const notice = (sr: ShadowRoot) => sheet(sr).querySelector<HVBanner>('[data-testid="done-notice"]');
    const press = async (el: HVCardShell, button: HTMLElement | null | undefined) => {
      button?.click();
      await settle(el);
      await settle(el);
    };
    const open = async (over: Partial<Item>) => {
      const shell = await mountShell({ items: [makeItem({ id: '1', ...over })], mobile: true });
      await press(shell.el, firstRow(shell.sr).shadowRoot?.querySelector('[data-testid="list-row"]'));
      const item = () => defined(shell.store.state.value.items[0]);
      const undo = () => press(shell.el, sheet(shell.sr).querySelector('[data-testid="done-undo"]'));
      return { ...shell, item, undo };
    };

    it('moves a series on once, however often it is tapped, and back again', async () => {
      const { el, sr, item, undo } = await open({ reminders: [date('r1', '2099-01-10', 7)] });

      for (let tap = 0; tap < 3; tap += 1) inSheet(sr, 'sheet-mark-done')[0]?.click();
      await press(el, inSheet(sr, 'sheet-mark-done')[0]);

      expect(item().reminders.map((r) => r.date)).toEqual(['2099-01-17']);
      expect(notice(sr)?.message).toContain('Jan 17, 2099');

      await undo();
      expect(item().reminders.map((r) => r.date)).toEqual(['2099-01-10']);
      expect(notice(sr)).toBe(null);
      expect(inSheet(sr, 'sheet-mark-done')[0]?.disabled).toBe(false);
    });

    it('takes an inspection off the item, and puts it back', async () => {
      const { el, sr, item, undo } = await open({
        inspections: [
          { id: 'n1', date: '2099-01-10', note: 'TÜV' },
          { id: 'n2', date: '2099-03-01', note: null },
        ],
      });

      await press(el, inSheet(sr, 'sheet-mark-done')[0]);
      expect(item().inspections.map((n) => n.id)).toEqual(['n2']);
      expect(notice(sr)?.message).toContain('inspection date is removed');
      // The other one can still be marked done.
      expect(inSheet(sr, 'sheet-mark-done')[0]?.disabled).toBe(false);

      await undo();
      expect(item().inspections.map((n) => [n.id, n.note])).toEqual([
        ['n1', 'TÜV'],
        ['n2', null],
      ]);
    });

    it('says nothing is done when the write is refused', async () => {
      const { el, sr, store, item } = await open({ reminders: [date('r1', '2099-01-10')] });
      store['ws'].updateItem = async () => {
        throw { code: 'storage_error', message: 'disk full' };
      };

      await press(el, inSheet(sr, 'sheet-mark-done')[0]);

      expect(notice(sr)).toBe(null);
      expect(item().reminders).toHaveLength(1);
      expect(inSheet(sr, 'sheet-mark-done')[0]?.disabled).toBe(false);
    });
  });

  it('offers the due-date step inline in the sheet, and honours "no due date"', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 1 })], mobile: true });
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-check-out"]') as HTMLButtonElement).click();
    await settle(el);

    // The step opens inside the sheet — no second dialog.
    const step = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-checkout"]') as HTMLElement;
    expect(step).toBeTruthy();

    (step.shadowRoot?.querySelector('[data-testid="checkout-no-date"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.checked_out).toBe(true);
    expect(store.state.value.items[0]?.due_date).toBe(null);
  });

  it('checks out from the sheet with the suggested due date', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', quantity: 1 })], mobile: true });
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);
    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-check-out"]') as HTMLButtonElement).click();
    await settle(el);

    const step = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-checkout"]') as HTMLElement;
    (step.shadowRoot?.querySelector('[data-testid="checkout-confirm"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(store.state.value.items[0]?.checked_out).toBe(true);
    expect(store.state.value.items[0]?.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('saves an edit made in the sheet', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile: true });
    await editInSheet(el, sr);

    expect(store.state.value.items[0]?.name).toBe('New');
    // A phone has no second surface to report the save on, so the sheet itself
    // is the answer: it stays up and shows what was written.
    expect(sheet(sr).open).toBe(true);
    expect(sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]')).toBe(null);
    expect(sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-name"]')?.textContent).toContain('New');
  });

  // The workspace closes the sheet on a cancel, and the form inside it sends
  // one of its own. Backing out of the form is not a dismissal of the sheet.
  it('keeps the sheet up on its read view when the form is cancelled', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile: true });
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const editor = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]') as HTMLElement;
    (editor.shadowRoot?.querySelector('[data-testid="editor-cancel"]') as HTMLButtonElement).click();
    await settle(el);

    expect(sheet(sr).open).toBe(true);
    expect(sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]')).toBe(null);
    expect(sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-name"]')?.textContent).toContain('Old');
  });

  it('keeps the sheet on the form when the save is refused', async () => {
    const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile: true });
    store['ws'].updateItem = async () => {
      throw { code: 'conflict', message: 'version conflict: expected 4, actual 5' };
    };

    await editInSheet(el, sr);

    const editor = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]') as HTMLElement;
    expect(editor).toBeTruthy();
    const banner = sr.querySelector<HTMLElement>('[data-testid="sheet-banners"] [data-testid="banner-entry"]');
    expect(banner?.shadowRoot?.textContent).toContain('Someone else changed this item');
    const name = editor.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    expect(name.value).toBe('New');
  });

  // The sheet's scrim covers the banners, so a conflict's actions are inside the sheet.
  describe('a conflict about the item it shows', () => {
    const dialog = (sr: ShadowRoot) =>
      sheet(sr)
        .shadowRoot?.querySelector('hv-bottom-sheet')
        ?.shadowRoot?.querySelector('[data-testid="bottom-sheet"]');
    /** The sheet's controls in tab order, by test id. */
    const tabOrder = (sr: ShadowRoot) => deepFocusables(dialog(sr)).map((c) => c.dataset.testid);
    /** Item 1's sheet, whatever order the list puts it in. */
    const openSheet = async (el: HVCardShell, sr: ShadowRoot) => {
      const rows = [
        ...((sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelectorAll('hv-list-row') ?? []),
      ];
      const row = rows.find((r) => (r as HTMLElement & { item: Item }).item.id === '1') as HTMLElement;
      (row.shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
      await settle(el);
    };
    const conflictOn = async (el: HVCardShell, store: Store, itemId: string) => {
      store.errors.push({ code: 'conflict', message: 'version conflict' }, { itemId, changes: { name: 'B' } });
      await settle(el);
    };

    it('offers View latest and Re-apply inside the sheet, after Save', async () => {
      const { el, hass, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Old' })], mobile: true });
      hass.__setConflict(true);
      await editInSheet(el, sr);

      const order = tabOrder(sr);
      expect(order).toContain('banner-view-latest');
      expect(order).toContain('banner-reapply');
      expect(order.indexOf('banner-view-latest')).toBeGreaterThan(order.indexOf('editor-save'));
      // Drawn once: the card's own stack, under the scrim, leaves it out.
      expect(sr.querySelectorAll('[data-testid="banner-entry"]')).toHaveLength(1);
      expect(sr.querySelector('[data-testid="banners"]')).toBe(null);
    });

    // A used banner leaves the footer, and the focus on its button would fall
    // to the page under the scrim, where Escape no longer closes the sheet.
    it.each(['banner-view-latest', 'banner-reapply'])(
      'keeps focus in the sheet once %s is used',
      async (testid) => {
        const { el, store, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'A' })], mobile: true });
        await openSheet(el, sr);
        await conflictOn(el, store, '1');
        const button = defined(deepFocusables(dialog(sr)).find((c) => c.dataset.testid === testid));

        button.focus();
        button.click();
        await settle(el);
        await settle(el);

        expect(sr.querySelector('[data-testid="banner-entry"]')).toBe(null);
        expect(deepActiveElement()).toBe(dialog(sr));
      },
    );

    // A conflict outlives the sheet it was drawn in, and "Someone else changed
    // this item." names the item it is drawn on, so the card keeps the rest.
    it.each([
      {
        when: 'the sheet closes',
        provoke: async (el: HVCardShell, store: Store, sr: ShadowRoot) => {
          await openSheet(el, sr);
          await conflictOn(el, store, '1');
          expect(tabOrder(sr)).toContain('banner-view-latest');
          (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-close"]') as HTMLButtonElement).click();
          await settle(el);
        },
      },
      {
        when: 'it is about another item',
        provoke: async (el: HVCardShell, store: Store, sr: ShadowRoot) => {
          await conflictOn(el, store, '2');
          await openSheet(el, sr);
          expect(tabOrder(sr)).not.toContain('banner-view-latest');
        },
      },
    ])('leaves the conflict to the card when $when', async ({ provoke }) => {
      const { el, store, sr } = await mountShell({
        items: [makeItem({ id: '1', name: 'A' }), makeItem({ id: '2', name: 'B' })],
        mobile: true,
      });
      await provoke(el, store, sr);

      expect(sr.querySelector('[data-testid="banners"] [data-testid="banner-view-latest"]')).toBeTruthy();
    });
  });

  it('deletes through the same confirmation and closes the sheet', async () => {
    const { el, store, sr } = await mountShell({
      items: [makeItem({ id: '1', name: 'Doomed' })],
      mobile: true,
    });
    (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-delete"]') as HTMLButtonElement).click();
    await settle(el);

    const confirm = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(confirm.open).toBe(true);
    (confirm.shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement).click();
    await settle(el);

    expect(store.state.value.items).toHaveLength(0);
    expect(sheet(sr).open).toBe(false);
    expect(deletedNotice(sr)).toBe(null);
  });

  // A sheet whose item was deleted elsewhere closes; the store says whether it was deleted or filtered off.
  it.each([
    { from: 'the expanded view', typed: false, notice: null },
    { from: 'another device', typed: false, notice: DELETED_ELSEWHERE },
    { from: 'another device', typed: true, notice: DELETED_ELSEWHERE_UNSAVED },
  ])(
    'closes the sheet when the item is deleted from $from (typed: $typed)',
    async ({ from, typed, notice }) => {
      const { el, store, hass, sr } = await mountShell({
        items: [makeItem({ id: '1', name: 'Doomed' }), makeItem({ id: '2', name: 'Bystander' })],
        mobile: true,
      });
      (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
      await settle(el);
      expect(sheet(sr).open).toBe(true);
      if (typed) {
        (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-edit"]') as HTMLButtonElement).click();
        await settle(el);
        const editor = sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-editor"]') as HTMLElement;
        typeInto(editor.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement, 'Kept?');
        await settle(el);
      }

      if (from === 'another device') hass.__deleteElsewhere('1');
      else await store.list.deleteItem('1', 1);
      await settle(el);

      expect(sheet(sr).open).toBe(false);
      expect(sheet(sr).item).toBe(null);
      expect(deletedNotice(sr)).toBe(notice);
    },
  );

  // The notice is the card's, drawn after the modal sheet closes, and scrolled into view.
  describe('the deleted-elsewhere notice', () => {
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
    });

    it.each(['dismissed', 'another item opens'])('shows on the card, in view, until %s', async (until) => {
      const { el, hass, sr } = await mountShell({
        items: [makeItem({ id: '1', name: 'Doomed' }), makeItem({ id: '2', name: 'Bystander' })],
        mobile: true,
      });
      (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
      await settle(el);

      hass.__deleteElsewhere('1');
      await settle(el);

      const notice = sr.querySelector('[data-testid="deleted-notice"] hv-banner') as HTMLElement;
      expect(deletedNotice(sr)).toBe(DELETED_ELSEWHERE);
      expect(sheet(sr).shadowRoot?.querySelector('hv-bottom-sheet')?.shadowRoot?.querySelector('.scrim')).toBe(
        null,
      );
      expect(scrolls).toEqual([{ el: notice, options: { block: 'nearest' } }]);

      if (until === 'dismissed') {
        (sr.querySelector('[data-testid="deleted-notice-dismiss"]') as HTMLButtonElement).click();
      } else {
        (firstRow(sr).shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
      }
      await settle(el);

      expect(deletedNotice(sr)).toBe(null);
      expect(scrolls).toHaveLength(1);
    });
  });
});

describe('hv-card-shell: following an item into its box and back, on a phone', () => {
  const sheet = (sr: ShadowRoot) =>
    sr.querySelector('[data-testid="card-detail-sheet"]') as HTMLElement & { item: Item | null };
  const relations = (sr: ShadowRoot) => sheet(sr).shadowRoot?.querySelector('hv-item-relations') as HTMLElement;

  it('opens an item inside from the box, and the back button returns to the box', async () => {
    const box = makeItem({ id: 'box', name: 'Toolbox', content_count: 1 });
    const meter = makeItem({
      id: 'meter',
      name: 'Multimeter',
      container_id: 'box',
      container_path: [{ id: 'box', name: 'Toolbox' }],
    });
    const { el, sr } = await mountShell({ items: [box, meter], mobile: true });
    await settle(el);
    const rows = [
      ...((sr.querySelector('hv-list') as HTMLElement).shadowRoot?.querySelectorAll('hv-list-row') ?? []),
    ];
    const boxRow = rows.find((r) => (r as HTMLElement & { item: Item }).item.id === 'box') as HTMLElement;
    (boxRow.shadowRoot?.querySelector('[data-testid="list-row"]') as HTMLElement).click();
    await settle(el);
    await settle(el);

    (relations(sr).shadowRoot?.querySelector('[data-testid="relation-content"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    expect(sheet(sr).item?.id).toBe('meter');

    (sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-back-to"]') as HTMLButtonElement).click();
    await settle(el);
    expect(sheet(sr).item?.id).toBe('box');
    expect(sheet(sr).shadowRoot?.querySelector('[data-testid="sheet-close"]')).toBeTruthy();
  });
});
