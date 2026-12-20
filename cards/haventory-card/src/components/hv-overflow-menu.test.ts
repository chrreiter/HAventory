import './hv-overflow-menu';
import { placeMenu } from './hv-overflow-menu';
import type { HVOverflowMenu } from './hv-overflow-menu';
import { mountComponent, q } from '../test.utils';

async function mount(entries: HVOverflowMenu['entries']) {
  const { el } = await mountComponent<HVOverflowMenu>('hv-overflow-menu', { entries });
  q<HTMLButtonElement>(el, '[data-testid="overflow-trigger"]')!.click();
  await el.updateComplete;
  return el;
}

const item = (el: HVOverflowMenu, id: string) =>
  el.shadowRoot?.querySelector(`[data-testid="overflow-item"][data-id="${id}"]`) as HTMLElement;

// Read children directly; an engine answering `:scope` with null would pass vacuously.
const directChild = (host: HTMLElement, cls: string) =>
  Array.from(host.children).find((c) => c.classList.contains(cls)) ?? null;

describe('hv-overflow-menu', () => {
  it('opens on the trigger and reports the chosen entry once', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    const picked: string[] = [];
    el.addEventListener('select', (e) => picked.push((e as CustomEvent).detail.id));

    item(el, 'refresh').click();
    await el.updateComplete;

    expect(picked).toEqual(['refresh']);
    expect(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]')).toBe(null);
  });

  it('keeps a badge on the entry row, where it is a status not a hint', async () => {
    const el = await mount([{ id: 'diagnostics', label: 'Diagnostics', badge: '2' }]);
    expect(directChild(item(el, 'diagnostics'), 'badge')?.textContent).toContain('2');
  });

  it('ignores a disabled entry', async () => {
    const el = await mount([{ id: 'export-view', label: 'Export current view', disabled: true }]);
    const picked: string[] = [];
    el.addEventListener('select', (e) => picked.push((e as CustomEvent).detail.id));

    item(el, 'export-view').click();
    await el.updateComplete;

    expect(picked).toEqual([]);
  });
});

describe('hv-overflow-menu: narrow screens', () => {
  // The scrim is a sibling, since a ::before would paint over the menu's own background.
  it('paints the scrim behind the sheet, not over its surface', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    const scrim = el.shadowRoot?.querySelector('[data-testid="overflow-scrim"]') as HTMLElement;
    const menu = el.shadowRoot?.querySelector('[data-testid="overflow-menu"]') as HTMLElement;

    // A sibling, so it is outside the menu's stacking context...
    expect(scrim).toBeTruthy();
    expect(menu.contains(scrim)).toBe(false);
    // ...and one layer under it.
    const z = (n: HTMLElement) => Number(/z-index: (\d+)/.exec(n.getAttribute('style') ?? '')?.[1]);
    expect(z(scrim)).toBeLessThan(z(menu));
    // The surface itself is untouched.
    expect(String((customElements.get('hv-overflow-menu') as never as { styles: unknown[] }).styles)).toContain(
      'background: var(--hv-surface)',
    );
  });

  it('still closes on an outside pointerdown once it is a sheet', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    expect(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]')).toBeTruthy();

    // jsdom has no PointerEvent; the handler only reads composedPath().
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    await el.updateComplete;

    expect(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]')).toBe(null);
  });

  it('takes focus when it opens', async () => {
    // The Escape handler is a keydown listener on the menu, so it only fires
    // while focus is already inside it — opening has to move focus there.
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    expect(el.shadowRoot?.activeElement).toBe(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]'));
  });

  it('closes on Escape', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);

    (el.shadowRoot?.querySelector('[data-testid="overflow-menu"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await el.updateComplete;

    expect(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]')).toBe(null);
  });

  it('hands focus back to whatever opened it', async () => {
    // A real pointer click focuses the trigger before the menu opens; jsdom's
    // programmatic click does not, so focus it explicitly to reproduce that.
    const { el } = await mountComponent<HVOverflowMenu>('hv-overflow-menu', {
      entries: [{ id: 'refresh', label: 'Refresh data' }],
    });

    const trigger = q<HTMLButtonElement>(el, '[data-testid="overflow-trigger"]')!;
    trigger.focus();
    trigger.click();
    await el.updateComplete;
    expect(el.shadowRoot?.activeElement).toBe(el.shadowRoot?.querySelector('[data-testid="overflow-menu"]'));

    (el.shadowRoot?.querySelector('[data-testid="overflow-menu"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await el.updateComplete;

    expect(el.shadowRoot?.activeElement).toBe(trigger);
  });
});

// A dialog a choice opens remembers the focused element as its opener, and the entry is about to go.
it('hv-overflow-menu: has focus back on the trigger when it reports a choice', async () => {
  const { el } = await mountComponent<HVOverflowMenu>('hv-overflow-menu', {
    entries: [{ id: 'delete', label: 'Delete' }],
  });
  const trigger = q<HTMLButtonElement>(el, '[data-testid="overflow-trigger"]')!;
  trigger.click();
  await el.updateComplete;

  let focused: Element | null | undefined;
  el.addEventListener('select', () => (focused = el.shadowRoot?.activeElement));
  q<HTMLButtonElement>(el, '[data-testid="overflow-item"]')!.click();
  expect(focused).toBe(trigger);
});

// The menu is viewport-fixed so a short row scroller cannot clip it.
describe('hv-overflow-menu: escaping ancestor clips', () => {
  it('carries live placement coordinates while open', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    // jsdom has no layout — every rect is zero — so both axes clamp to the
    // 8px viewport margin; what matters is that the coordinates are set.
    expect(el.style.getPropertyValue('--hv-menu-top')).toBe('8px');
    expect(el.style.getPropertyValue('--hv-menu-left')).toBe('8px');
  });

  it('follows the trigger when a composed ancestor scrolls', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    const trigger = el.shadowRoot?.querySelector('[data-testid="overflow-trigger"]') as HTMLElement;
    trigger.getBoundingClientRect = () => ({ top: 100, right: 600, bottom: 124 }) as DOMRect;

    document.body.dispatchEvent(new Event('scroll'));

    expect(el.style.getPropertyValue('--hv-menu-top')).toBe('130px');
    expect(el.style.getPropertyValue('--hv-menu-left')).toBe('600px');
  });

  it('releases its reflow listeners when it closes', async () => {
    const el = await mount([{ id: 'refresh', label: 'Refresh data' }]);
    // The body is one of the composed ancestors the open menu listens on.
    const removed = vi.spyOn(document.body, 'removeEventListener');
    el.close();
    expect(removed.mock.calls.some(([type]) => type === 'scroll')).toBe(true);
  });
});

describe('placeMenu', () => {
  const menu = { width: 250, height: 137 };
  const viewport = { width: 1280, height: 900 };

  it('hangs just under the trigger, right edges aligned, when there is room below', () => {
    expect(placeMenu({ top: 210, right: 1200, bottom: 244 }, menu, viewport)).toEqual({
      top: 250,
      left: 950,
    });
  });

  it('flips above the trigger when the room below runs out', () => {
    expect(placeMenu({ top: 800, right: 1200, bottom: 834 }, menu, viewport)).toEqual({
      top: 657,
      left: 950,
    });
  });

  it('pins to the viewport margin when neither side could hold it whole', () => {
    // 120px of viewport against a 137px menu: below overflows, above is
    // negative — the clamp keeps the top edge and the first entries on-screen.
    expect(placeMenu({ top: 60, right: 400, bottom: 84 }, menu, { width: 1280, height: 120 })).toEqual({
      top: 8,
      left: 150,
    });
  });

  it('keeps the menu inside the left viewport edge', () => {
    expect(placeMenu({ top: 210, right: 200, bottom: 244 }, menu, viewport).left).toBe(8);
  });
});
