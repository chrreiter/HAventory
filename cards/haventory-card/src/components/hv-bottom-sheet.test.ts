import './hv-bottom-sheet';
import type { HVBottomSheet } from './hv-bottom-sheet';
import { mountComponent } from '../test.utils';

async function mount(props: Partial<HVBottomSheet> = {}) {
  const { el } = await mountComponent<HVBottomSheet>(
    'hv-bottom-sheet',
    { open: true, ...props },
    { light: '<p>sheet body</p><div slot="footer">footer</div>' },
  );
  return el;
}

/** A live count of the `cancel` events the sheet has raised. */
function cancelCount(el: HVBottomSheet): () => number {
  let n = 0;
  el.addEventListener('cancel', () => {
    n += 1;
  });
  return () => n;
}

describe('hv-bottom-sheet', () => {
  it('renders nothing when closed', async () => {
    const el = await mount({ open: false });
    expect(el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]')).toBe(null);
  });

  it('renders a modal dialog with a drag handle and both slots', async () => {
    const el = await mount({ label: 'AA Batteries' });
    const sr = el.shadowRoot as ShadowRoot;
    const sheet = sr.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;

    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('aria-label')).toBe('AA Batteries');
    expect(sr.querySelector('[data-testid="sheet-handle"]')).toBeTruthy();
    expect(sr.querySelector('slot[name="footer"]')).toBeTruthy();
  });

  it('can hide the handle when the content supplies its own header', async () => {
    const el = await mount({ noHandle: true });
    expect(el.shadowRoot?.querySelector('[data-testid="sheet-handle"]')).toBe(null);
  });

  // The sheet reports a dismissal and leaves the closing to the host, whose
  // state the `open` binding comes from. Closing itself put it out of step with
  // that binding — Lit had committed `true` and would never write it back — so
  // a host that wanted to ask something first had nowhere to put the sheet back.
  it('emits cancel from the scrim and from Escape without closing itself', async () => {
    for (const trigger of ['scrim', 'escape'] as const) {
      const el = await mount();
      const fired = cancelCount(el);
      const sr = el.shadowRoot as ShadowRoot;

      if (trigger === 'scrim') {
        (sr.querySelector('.scrim') as HTMLElement).click();
      } else {
        (sr.querySelector('[data-testid="bottom-sheet"]') as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      }

      expect(fired(), `cancel via ${trigger}`).toBe(1);
      expect(el.open, `still up after ${trigger}`).toBe(true);
      el.remove();
    }
  });

  it('stacks above previously opened surfaces', async () => {
    const first = await mount();
    const second = await mount();
    const zOf = (el: HVBottomSheet) =>
      Number((el.shadowRoot?.querySelector('.scrim') as HTMLElement).style.zIndex);
    expect(zOf(second)).toBeGreaterThan(zOf(first));
  });
});

describe('hv-bottom-sheet: drag to dismiss', () => {
  /**
   * jsdom has no PointerEvent, and the handlers only read clientY, timeStamp
   * and pointerId — MouseEvent carries the first two and the third is only
   * passed straight to setPointerCapture, which is stubbed.
   */
  async function grip(el: HVBottomSheet) {
    const node = el.shadowRoot?.querySelector('[data-testid="sheet-grip"]') as HTMLElement;
    node.setPointerCapture = () => {};
    return {
      node,
      async drag(from: number, to: number) {
        for (const [type, clientY] of [
          ['pointerdown', from],
          ['pointermove', to],
          ['pointerup', to],
        ] as const) {
          node.dispatchEvent(new MouseEvent(type, { clientY, bubbles: true }));
        }
        await el.updateComplete;
      },
    };
  }

  // The handle is the universal "drag me down" affordance, and it did nothing
  // at all: a 260px touch-drag left the sheet exactly where it was.
  it('dismisses when the sheet is dragged well down', async () => {
    const el = await mount();
    const cancelled = cancelCount(el);

    await (await grip(el)).drag(100, 400);

    expect(cancelled()).toBe(1);
    // Reported, not acted on: the host closes, so a dirty form can be asked about.
    expect(el.open).toBe(true);
  });

  it('springs back from a drag too short to mean it', async () => {
    const el = await mount();
    const cancelled = cancelCount(el);

    await (await grip(el)).drag(100, 120);

    expect(cancelled()).toBe(0);
    expect(el.open).toBe(true);
    // No leftover offset once the finger is up.
    const sheet = el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    expect(sheet.style.transform).toBe('');
  });

  it('ignores an upward drag rather than lifting off the bottom edge', async () => {
    const el = await mount();
    const { node } = await grip(el);
    node.dispatchEvent(new MouseEvent('pointerdown', { clientY: 300, bubbles: true }));
    node.dispatchEvent(new MouseEvent('pointermove', { clientY: 100, bubbles: true }));
    await el.updateComplete;

    const sheet = el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    expect(sheet.style.transform).toBe('');
    expect(el.open).toBe(true);
  });

  it('follows the finger while the drag is in flight', async () => {
    const el = await mount();
    const { node } = await grip(el);
    node.dispatchEvent(new MouseEvent('pointerdown', { clientY: 100, bubbles: true }));
    node.dispatchEvent(new MouseEvent('pointermove', { clientY: 160, bubbles: true }));
    await el.updateComplete;

    const sheet = el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    expect(sheet.style.transform).toBe('translateY(60px)');
  });

  it('does not react to a move that no pointerdown started', async () => {
    const el = await mount();
    const { node } = await grip(el);
    node.dispatchEvent(new MouseEvent('pointermove', { clientY: 900, bubbles: true }));
    node.dispatchEvent(new MouseEvent('pointerup', { clientY: 900, bubbles: true }));
    await el.updateComplete;

    expect(el.open).toBe(true);
  });

  // Pinning current behaviour, not endorsing it: unlike the six surfaces that use
  // `ui/dialog-focus`, this sheet never moves focus into itself. Its Escape
  // handler therefore only fires once focus is already inside — which it is in
  // practice, because the sheet's own content takes it. Changing this is a
  // behaviour change and belongs in its own commit.
  it('leaves focus where it was when it opens', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const el = await mount();

    expect(document.activeElement).toBe(opener);
    expect(el.shadowRoot?.activeElement).toBe(null);
    opener.remove();
  });

  it('reports Escape raised from inside the sheet', async () => {
    const el = await mount();
    const cancels = cancelCount(el);

    (el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await el.updateComplete;

    expect(cancels()).toBe(1);
    expect(el.open).toBe(true);
  });

  // The whole point of not self-closing: a host can hold the sheet up while it
  // asks a question, and the binding it holds it with still agrees with the DOM.
  it('stays up when the host declines to close it, and goes down when it does', async () => {
    const el = await mount();
    let allow = false;
    el.addEventListener('cancel', () => {
      if (allow) el.open = false;
    });
    const scrim = () => (el.shadowRoot?.querySelector('.scrim') as HTMLElement | null)?.click();

    scrim();
    await el.updateComplete;
    expect(el.open).toBe(true);
    expect(el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]')).toBeTruthy();

    allow = true;
    scrim();
    await el.updateComplete;
    expect(el.open).toBe(false);
    expect(el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]')).toBe(null);
  });
});

// An Android keyboard can cover the page without the page getting shorter:
// Chrome shrinks only the visual viewport, and the Home Assistant app's WebView
// sometimes misses the resize. A sheet pinned to the page's bottom then hides
// its Save row under the keyboard.
describe('hv-bottom-sheet: on-screen keyboard', () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });

  beforeEach(() => {
    vi.stubGlobal('innerHeight', 800);
    viewport.height = 800;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'visualViewport');
  });

  it('rises above a keyboard the page did not shrink for, and settles once it closes', async () => {
    const el = await mount();
    const sheet = () => el.shadowRoot?.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    expect(sheet().style.getPropertyValue('--hv-keyboard-inset')).toBe('');

    viewport.height = 500;
    viewport.dispatchEvent(new Event('resize'));
    await el.updateComplete;
    expect(sheet().style.getPropertyValue('--hv-keyboard-inset')).toBe('300px');
    expect(sheet().style.getPropertyValue('--hv-visible-height')).toBe('500px');

    viewport.height = 800;
    viewport.dispatchEvent(new Event('resize'));
    await el.updateComplete;
    expect(sheet().style.getPropertyValue('--hv-keyboard-inset')).toBe('');
  });
});
