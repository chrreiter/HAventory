/**
 * Initial focus and focus return for modal surfaces. Escape listeners are on the panel, so the panel takes
 * focus (`tabindex="-1"`).
 */

import { html } from 'lit';
import type { TemplateResult } from 'lit';

/** The genuinely focused element, following `activeElement` through shadow roots. */
export function deepActiveElement(): HTMLElement | null {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) {
    el = el.shadowRoot.activeElement as HTMLElement;
  }
  return el;
}

/** Whether focus fell to `<body>` or a detached element; only the surviving surface knows where it belongs. */
export function focusStranded(): boolean {
  const at = deepActiveElement();
  return !at || at === document.body || !at.isConnected;
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Whether the element is drawn (`.focus()` on `visibility: hidden` is a no-op). jsdom has no `checkVisibility`,
 * so all count there.
 */
function isRendered(el: HTMLElement): boolean {
  if (typeof el.checkVisibility !== 'function') return true;
  return el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
}

/**
 * Every focusable control under `root` in tab order, walking the flattened tree through shadow roots and slots.
 */
export function deepFocusables(root: ParentNode | null | undefined): HTMLElement[] {
  const found: HTMLElement[] = [];

  function take(el: HTMLElement) {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
    if (el.hasAttribute('data-focus-edge')) return;
    if (!isRendered(el)) return;
    if (el.matches(FOCUSABLE) && !el.hasAttribute('disabled') && el.getAttribute('tabindex') !== '-1') {
      found.push(el);
    }
    visit(el.shadowRoot ?? el);
  }

  function visit(node: ParentNode) {
    for (const el of Array.from(node.children) as HTMLElement[]) {
      if (el.localName === 'slot') {
        for (const assigned of (el as HTMLSlotElement).assignedElements({ flatten: true })) {
          take(assigned as HTMLElement);
        }
      } else {
        take(el);
      }
    }
  }

  if (root) visit(root);
  return found;
}

/** Focus a dialog's panel, where its Escape listener is, making it focusable first. */
export function focusPanel(el: HTMLElement | null | undefined): void {
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

/** For a backdrop's `mousedown`: focus stays in the panel, which may ask before it closes. */
export const keepFocus = (e: Event): void => e.preventDefault();

/**
 * A modal panel between two tab stops that send focus to its other end, so Tab never reaches the page behind,
 * where the panel's Escape is out of earshot. Stops rather than a key handler, since a date field or a
 * scroll box has tab stops of its own.
 */
export function focusLoop(panel: TemplateResult): TemplateResult {
  const enter = (el: Element | null, end: 0 | -1) => {
    const target = el as HTMLElement | null;
    const control = deepFocusables(target).at(end);
    if (control) control.focus();
    else focusPanel(target);
  };
  return html`<span
      data-focus-edge
      tabindex="0"
      style="position: fixed"
      @focus=${(e: FocusEvent) => enter((e.currentTarget as Element).nextElementSibling, -1)}
    ></span
    >${panel}<span
      data-focus-edge
      tabindex="0"
      style="position: fixed"
      @focus=${(e: FocusEvent) => enter((e.currentTarget as Element).previousElementSibling, 0)}
    ></span>`;
}

/** Focus the nearest thing around `el` that takes it: the row, for a button only drawn while its row has focus. */
function focusAround(el: HTMLElement): void {
  let node: Node | null = el.parentNode;
  while (node && focusStranded()) {
    if (node instanceof HTMLElement && node.matches(FOCUSABLE)) node.focus({ preventScroll: true });
    node = node instanceof ShadowRoot ? node.host : node.parentNode;
  }
}

/**
 * For a form or dialog that has just closed: the second press of a double click on its "Save" must not reach
 * the row that is now under the pointer. `detail` counts the presses of one quick series.
 */
export function endClickSeries(): void {
  const onClick = (e: MouseEvent) => {
    if (e.detail > 1) e.stopPropagation();
    else window.removeEventListener('click', onClick, true);
  };
  window.addEventListener('click', onClick, true);
}

export class DialogFocus {
  /** Where focus came from; also marks "we are currently open". */
  private _returnTo: HTMLElement | null = null;
  private _active = false;

  /**
   * Call from `updated()`; acts only on open/close transitions. `onOpenerGone` handles an opener that can no
   * longer take focus.
   */
  sync(open: boolean, panel: () => HTMLElement | null | undefined, onOpenerGone?: () => void): void {
    if (open) {
      if (this._active) return;
      // Read the opener before focus moves; the panel may appear only on a later update, so wait for it.
      this._returnTo ??= deepActiveElement();
      const el = panel();
      if (!el) return;
      this._active = true;
      focusPanel(el);
      return;
    }
    if (!this._active) {
      // Closed before it ever drew: forget the opener.
      this._returnTo = null;
      return;
    }
    this._active = false;
    endClickSeries();
    const back = this._returnTo;
    this._returnTo = null;
    if (back?.isConnected) {
      back.focus({ preventScroll: true });
      // A hover-revealed opener can be hidden again and silently refuse focus.
      if (deepActiveElement() === back) return;
    }
    // Rescue only a stranded focus, never one the user moved elsewhere.
    if (focusStranded()) onOpenerGone?.();
    if (focusStranded() && back?.isConnected) focusAround(back);
  }
}
