/** Adding an item on a phone, and the question before a half-filled form is dropped. */
import { makeItem, settle } from '../test.utils';
import { loc, mountShell } from '../test.card-shell';
import { discardPrompt } from '../ui/discard';

describe('hv-card-shell: adding an item on a phone', () => {
  const addSheet = (sr: ShadowRoot) =>
    sr.querySelector<HTMLElement & { open: boolean }>('[data-testid="add-sheet"]');

  // The add form opens as a sheet on mobile, like filters and item detail.
  it('opens a sheet rather than expanding the list', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    expect(addSheet(sr)?.open).toBe(false);

    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    expect(addSheet(sr)?.open).toBe(true);
    // The list must not also be holding an expander open.
    const list = sr.querySelector('hv-list') as HTMLElement & { addingNew: boolean };
    expect(list.addingNew).toBe(false);
  });

  it('lets the sheet draw the title instead of the editor', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    // The editor's own header leads with an expander chevron, which means
    // nothing once the form is not an expander.
    const editor = sr.querySelector('hv-item-editor') as HTMLElement;
    expect(editor.hasAttribute('noHeader') || editor.hasAttribute('noheader')).toBe(true);
  });

  it('closes the sheet from its own close button', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    (sr.querySelector('[data-testid="add-sheet-close"]') as HTMLButtonElement).click();
    await settle(el);

    expect(addSheet(sr)?.open).toBe(false);
  });

  it('files a new item in the one location the list is narrowed to', async () => {
    const { el, store, sr } = await mountShell({
      items: [makeItem({ id: '1', location_id: 'garage' })],
      locations: [loc('garage', 'Garage')],
    });
    store.setFilters({ locationIds: ['garage'] });
    await settle(el);
    await settle(el);

    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    const list = sr.querySelector('hv-list') as HTMLElement;
    const editor = list.shadowRoot?.querySelector('hv-item-editor') as HTMLElement & { dirty: boolean };
    const field = editor.shadowRoot?.querySelector('hv-editor-location') as HTMLElement & {
      value: string | null;
    };
    expect(field.value).toBe('garage');
    expect(editor.dirty).toBe(false);
  });

  it('still expands the row inline on desktop', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1' })] });
    (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
    await settle(el);

    expect(sr.querySelector('[data-testid="add-sheet"]')).toBe(null);
    const list = sr.querySelector('hv-list') as HTMLElement & { addingNew: boolean };
    expect(list.addingNew).toBe(true);
  });

  // The sheet's scrim, its swipe and its ✕ all threw a half-typed new item away
  // without a word, while switching rows on the same shell had always asked.
  describe('a half-filled new item is asked about before it goes', () => {
    async function dirtyAddSheet() {
      const mounted = await mountShell({ items: [makeItem({ id: '1' })], mobile: true });
      const { el, sr } = mounted;
      (sr.querySelector('[data-testid="add-item"]') as HTMLButtonElement).click();
      await settle(el);
      const form = sr.querySelector('hv-item-editor') as HTMLElement;
      const name = form.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
      name.value = 'Half typed';
      name.dispatchEvent(new Event('input'));
      await settle(el);
      return mounted;
    }

    const hostGuard = (sr: ShadowRoot) =>
      sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    const typed = (sr: ShadowRoot) =>
      (
        sr
          .querySelector('hv-item-editor')
          ?.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement | null
      )?.value;

    const dismiss = {
      'close button': (sr: ShadowRoot) =>
        (sr.querySelector('[data-testid="add-sheet-close"]') as HTMLButtonElement).click(),
      scrim: (sr: ShadowRoot) => (addSheet(sr)?.shadowRoot?.querySelector('.scrim') as HTMLElement).click(),
    } as const;

    it.each(Object.keys(dismiss) as (keyof typeof dismiss)[])(
      '%s asks, and the sheet stays up with the typing in it',
      async (how) => {
        const { el, sr } = await dirtyAddSheet();

        dismiss[how](sr);
        await settle(el);

        expect(hostGuard(sr).open).toBe(true);
        expect(addSheet(sr)?.open).toBe(true);
        expect(typed(sr)).toBe('Half typed');

        (
          hostGuard(sr).shadowRoot?.querySelector('[data-testid="confirm-accept"]') as HTMLButtonElement
        ).click();
        await settle(el);
        expect(addSheet(sr)?.open).toBe(false);
      },
    );

    it('asks the same question every other surface asks', async () => {
      const { el, sr } = await dirtyAddSheet();
      dismiss.scrim(sr);
      await settle(el);

      const panel = hostGuard(sr).shadowRoot as ShadowRoot;
      expect(panel.querySelector('[data-testid="confirm-dialog"]')?.getAttribute('aria-label')).toBe(
        discardPrompt().heading,
      );
      expect(panel.querySelector('[data-testid="confirm-message"]')?.textContent).toContain(
        discardPrompt().message,
      );
      expect(panel.querySelector('[data-testid="confirm-accept"]')?.textContent).toContain(
        discardPrompt().confirmLabel,
      );
    });

    // One discard asker for every form on this host.
    it('hands the same asker to every surface that hosts a form', async () => {
      const { sr } = await dirtyAddSheet();
      const asker = (sr.querySelector('hv-item-editor') as HTMLElement & { confirmDiscard: unknown })
        .confirmDiscard;

      expect(asker).toBeTypeOf('function');
      for (const testid of ['card-detail-sheet', 'card-full-view']) {
        const surface = sr.querySelector(`[data-testid="${testid}"]`) as HTMLElement & {
          confirmDiscard: unknown;
        };
        expect(surface.confirmDiscard, testid).toBe(asker);
      }
    });
  });
});

// Declining the prompt returns focus to the form.
describe('hv-card-shell: declining the question puts focus back in the form', () => {
  it('refocuses the form the answer kept', async () => {
    const { el, sr } = await mountShell({ items: [makeItem({ id: '1', name: 'Target' })] });
    const list = sr.querySelector('hv-list') as HTMLElement;
    const row = list.shadowRoot?.querySelector('hv-list-row') as HTMLElement;
    (row.shadowRoot?.querySelector('[data-testid="row-edit"]') as HTMLButtonElement).click();
    await settle(el);

    const form = list.shadowRoot?.querySelector('hv-item-editor') as HTMLElement;
    const name = form.shadowRoot?.querySelector('[data-testid="editor-name"]') as HTMLInputElement;
    name.value = 'Target EDITED';
    name.dispatchEvent(new Event('input'));
    await settle(el);

    (form.shadowRoot?.querySelector('[data-testid="editor-cancel"]') as HTMLButtonElement).click();
    await settle(el);
    const guard = sr.querySelector('[data-testid="host-confirm"]') as HTMLElement & { open: boolean };
    expect(guard.open).toBe(true);

    (guard.shadowRoot?.querySelector('[data-testid="confirm-cancel"]') as HTMLButtonElement).click();
    await settle(el);

    // The dialog's own return-focus, which reaches back through the form's
    // shadow root to the control the question was raised from.
    expect(form.shadowRoot?.activeElement).toBe(name);
    expect(name.value).toBe('Target EDITED');
  });
});
