import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { discardPrompt } from './discard';
import type { ConfirmDiscard } from './discard';

/**
 * Asks before the page around a form throws its typing away. A click on a link that Home Assistant follows, such
 * as its sidebar, waits for the discard question; a reload or a closed tab gets the browser's own.
 */
export class LeaveGuard implements ReactiveController {
  constructor(
    host: ReactiveControllerHost,
    private readonly dirty: () => boolean,
    private readonly confirmDiscard: () => ConfirmDiscard | null,
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    // Capture: Home Assistant navigates from a listener further in.
    window.addEventListener('click', this.onClick, true);
    window.addEventListener('beforeunload', this.onUnload);
  }

  hostDisconnected(): void {
    window.removeEventListener('click', this.onClick, true);
    window.removeEventListener('beforeunload', this.onUnload);
  }

  private readonly onUnload = (e: BeforeUnloadEvent): void => {
    if (this.dirty()) e.preventDefault();
  };

  private readonly onClick = (e: MouseEvent): void => {
    const path = followedPath(e);
    const ask = this.confirmDiscard();
    if (path === null || !ask || !this.dirty()) return;
    // On a narrow screen Home Assistant's sidebar is a `<dialog>`, which covers anything the card can draw.
    const covered = e.composedPath().some((node) => node instanceof HTMLDialogElement);
    const { heading, message } = discardPrompt();
    if (covered && window.confirm(`${heading}\n\n${message}`)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (covered) return;
    ask(() => {
      history.pushState(null, '', path);
      window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } }));
    });
  };
}

/** The path of the link Home Assistant would follow for this click, or null for a click that stays on the page. */
function followedPath(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return null;
  const link = e.composedPath().find((node) => node instanceof HTMLAnchorElement);
  if (!link?.href || link.target || link.hasAttribute('download') || link.rel === 'external') return null;
  const url = new URL(link.href);
  if (url.origin !== location.origin || url.pathname === location.pathname) return null;
  return url.pathname + url.search + url.hash;
}
