/** The full view and the dialogs the card opens. */
import { makeItem, settle, stubViewport } from '../test.utils';
import { loc, mountShell } from '../test.card-shell';
import type { HVCardShell } from './hv-card-shell';

describe('hv-card-shell: full view', () => {
  const fullView = (sr: ShadowRoot) =>
    sr.querySelector('[data-testid="card-full-view"]') as HTMLElement & { open: boolean };

  it('opens from the expand toggle and from the footer link', async () => {
    for (const testid of ['expand-toggle', 'open-full-view']) {
      const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
      expect(fullView(sr).open).toBe(false);

      (sr.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement).click();
      await settle(el);
      expect(fullView(sr).open, testid).toBe(true);
      el.remove();
    }
  });

  it('closes back to the card', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    (sr.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement).click();
    await settle(el);

    const inner = fullView(sr)
      .shadowRoot?.querySelector('hv-full-app-bar')
      ?.shadowRoot?.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement;
    inner.click();
    await settle(el);
    expect(fullView(sr).open).toBe(false);
  });

  it('keeps the expand toggle on a narrow card, where only "select items" led there', async () => {
    // "mobile" means the card is narrow, not the screen, so the expand toggle still opens the full view.
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    expect(sr.querySelector('[data-testid="open-full-view"]'), 'footer link stays desktop-only').toBe(null);

    (sr.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement).click();
    await settle(el);
    expect(fullView(sr).open).toBe(true);
  });

  // The organize dialog is full-screen; dropping back to the small card to look
  // at the filter it just applied means expanding again straight away.
  it('opens when the organize dialog hands back a filtered view', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', category: 'Tools' })] });
    const organize = sr.querySelector('[data-testid="host-organize"]') as HTMLElement & { open: boolean };
    organize.open = true;
    await settle(el);

    organize.dispatchEvent(new CustomEvent('browse', { bubbles: true, composed: true }));
    await settle(el);

    expect(fullView(sr).open).toBe(true);
  });

  it('opens the full view on a new item filed where Organize asked for one', async () => {
    const { el, store, sr } = await mountShell({
      items: [makeItem({ id: '1', location_id: 'garage' })],
      locations: [loc('garage', 'Garage')],
    });
    const organize = sr.querySelector('[data-testid="host-organize"]') as HTMLElement & { open: boolean };
    organize.open = true;
    await settle(el);

    // Organize narrows the list before it asks; the view files the new item by that.
    store.setFilters({ locationIds: ['garage'] });
    organize.dispatchEvent(
      new CustomEvent('add-item', { detail: { category: 'Camping' }, bubbles: true, composed: true }),
    );
    await settle(el);
    await settle(el);

    expect(fullView(sr).open).toBe(true);
    const editor = fullView(sr).shadowRoot?.querySelector('[data-testid="full-editor"]') as HTMLElement;
    const field = editor.shadowRoot?.querySelector('hv-editor-location') as HTMLElement & {
      value: string | null;
    };
    expect(field.value).toBe('garage');
    expect(editor.shadowRoot?.querySelector('hv-editor-category')?.value).toBe('Camping');
  });

  // The expanded sidebar's Categories and Tags headings each ask for their own
  // tab; the card menu asks for none and gets Locations, as it always did.
  it('opens the organize dialog on the tab that was asked for', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', tags: ['metric'] })] });
    const organize = () =>
      sr.querySelector('[data-testid="host-organize"]') as HTMLElement & { open: boolean; tab: string };

    fullView(sr).dispatchEvent(
      new CustomEvent('menu-action', {
        detail: { id: 'organize', tab: 'tags' },
        bubbles: true,
        composed: true,
      }),
    );
    await settle(el);
    expect(organize().open).toBe(true);
    expect(organize().tab).toBe('tags');

    fullView(sr).dispatchEvent(
      new CustomEvent('menu-action', { detail: { id: 'organize' }, bubbles: true, composed: true }),
    );
    await settle(el);
    expect(organize().tab).toBe('locations');
  });

  // The button and the sidebar heading are new front doors onto the surface the
  // ⋮ already reached; both have to arrive at the dialog, on the tab they name.
  it("opens organize from the expanded view's app bar and Status heading", async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const organize = () =>
      sr.querySelector('[data-testid="host-organize"]') as HTMLElement & { open: boolean; tab: string };

    (sr.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement).click();
    await settle(el);
    const view = fullView(sr);

    (
      view.shadowRoot
        ?.querySelector('hv-full-app-bar')
        ?.shadowRoot?.querySelector('[data-testid="full-organize"]') as HTMLButtonElement
    ).click();
    await settle(el);
    expect(organize().open).toBe(true);
    expect(organize().tab).toBe('locations');

    (
      view.shadowRoot
        ?.querySelector('[data-testid="full-sidebar"]')
        ?.shadowRoot?.querySelector('[data-testid="sidebar-new-status"]') as HTMLButtonElement
    ).click();
    await settle(el);
    expect(organize().tab).toBe('statuses');
  });

  it('answers the full view menu inside the shell, letting nothing escape', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const seen: string[] = [];
    el.addEventListener('menu-action', (e) => seen.push((e as CustomEvent).detail.id));

    (sr.querySelector('[data-testid="expand-toggle"]') as HTMLButtonElement).click();
    await settle(el);

    const columnsBtn = fullView(sr).shadowRoot?.querySelector(
      '[data-testid="columns-expanded"]',
    ) as HTMLButtonElement;
    columnsBtn.click();
    await settle(el);

    expect((sr.querySelector('hv-column-picker') as HTMLElement & { open: boolean }).open).toBe(true);
    expect(seen).toEqual([]);
  });
});

// Fixed dialogs size against the window, not the measured card, so the organize dialog stays a dialog on
// desktop.
describe('hv-card-shell: host dialogs follow the viewport, not the card', () => {
  const HOSTED = ['host-columns', 'host-confirm', 'host-organize', 'host-import', 'host-diagnostics'];

  it.each([
    ['leaves them centred for a narrow card in a wide window', false, true],
    ['gives every one of them the phone form on a phone viewport', true, false],
  ])('%s', async (_title, phoneViewport, narrowCard) => {
    const restore = stubViewport(phoneViewport ? 390 : 1280);
    try {
      const { sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: narrowCard });
      for (const id of HOSTED) {
        expect(sr.querySelector(`[data-testid="${id}"]`)?.hasAttribute('mobile'), id).toBe(phoneViewport);
      }
    } finally {
      restore();
    }
  });

  it('stops listening to the viewport once the card is gone', async () => {
    const removed: string[] = [];
    const original = window.matchMedia;
    window.matchMedia = (media: string) => ({
      matches: true,
      media,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: (type: string) => removed.push(type),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });
    try {
      const { el } = await mountShell({ items: [] });
      el.remove();
      expect(removed).toContain('change');
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('hv-card-shell: diagnostics and import', () => {
  const openMenu = async (el: HVCardShell, sr: ShadowRoot) => {
    const menu = sr.querySelector('[data-testid="card-overflow"]') as HTMLElement;
    // The trigger toggles, so only click it when the menu is actually closed.
    if (!menu.shadowRoot?.querySelector('[data-testid="overflow-menu"]')) {
      (menu.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLButtonElement).click();
      await settle(el);
    }
    return menu;
  };

  it('badges Diagnostics only when there is something wrong', async () => {
    const { el, hass, store, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    let menu = await openMenu(el, sr);
    expect(
      (menu.shadowRoot?.querySelector('[data-id="diagnostics"]') as HTMLElement).textContent,
    ).not.toContain('offline');

    hass.__failNext(2, new Error('socket closed'));
    await store.reference.refreshStats().catch(() => undefined);
    await store.reference.refreshStats().catch(() => undefined);
    await settle(el);
    menu = await openMenu(el, sr);
    expect((menu.shadowRoot?.querySelector('[data-id="diagnostics"]') as HTMLElement).textContent).toContain(
      'offline',
    );
  });

  it('opens the diagnostics panel with live store data', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    const menu = await openMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="diagnostics"]') as HTMLButtonElement).click();
    await settle(el);

    const panel = sr.querySelector('[data-testid="host-diagnostics"]') as HTMLElement & { open: boolean };
    expect(panel.open).toBe(true);
    expect(panel.shadowRoot?.querySelector('[data-testid="diagnostics-version"]')?.textContent).toContain(
      '0.0.1',
    );
  });

  it('runs the import flow end to end', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    const menu = await openMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="import"]') as HTMLButtonElement).click();
    await settle(el);

    const sheet = sr.querySelector('[data-testid="host-import"]') as HTMLElement & { open: boolean };
    expect(sheet.open).toBe(true);

    const text = sheet.shadowRoot?.querySelector('[data-testid="import-text"]') as HTMLTextAreaElement;
    text.value = JSON.stringify({
      haventory_export_version: 1,
      items: [{ id: 'imported-1', name: 'From backup' }],
      locations: [],
    });
    text.dispatchEvent(new Event('input'));
    await settle(el);

    (sheet.shadowRoot?.querySelector('[data-testid="import-preview"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    expect(sheet.shadowRoot?.querySelector('[data-testid="import-execute"]')).toBeTruthy();

    (sheet.shadowRoot?.querySelector('[data-testid="import-execute"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    await settle(el);

    expect(sheet.shadowRoot?.querySelector('[data-testid="import-summary"]')).toBeTruthy();
    expect(store.state.value.items.map((i) => i.name)).toContain('From backup');
  });

  it('shows the structured error list when the backend rejects the document', async () => {
    const { el, store, sr } = await mountShell({ items: [] });
    store.executeImport = async () => {
      throw {
        code: 'validation_error',
        message: 'import document is invalid',
        data: { errors: [{ path: 'items[0].quantity', message: 'must be a number >= 0' }] },
      };
    };

    const menu = await openMenu(el, sr);
    (menu.shadowRoot?.querySelector('[data-id="import"]') as HTMLButtonElement).click();
    await settle(el);

    const sheet = sr.querySelector('[data-testid="host-import"]') as HTMLElement;
    const text = sheet.shadowRoot?.querySelector('[data-testid="import-text"]') as HTMLTextAreaElement;
    text.value = '{"items":[]}';
    text.dispatchEvent(new Event('input'));
    await settle(el);
    (sheet.shadowRoot?.querySelector('[data-testid="import-preview"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);
    (sheet.shadowRoot?.querySelector('[data-testid="import-execute"]') as HTMLButtonElement).click();
    await settle(el);
    await settle(el);

    expect(sheet.shadowRoot?.querySelector('[data-testid="import-error-row"]')?.textContent).toContain(
      'items[0].quantity',
    );
  });
});
