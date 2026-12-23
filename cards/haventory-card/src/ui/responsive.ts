import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** Card element width at or below which the card takes its mobile layout. */
export const MOBILE_BREAKPOINT = 600;

/**
 * Viewport width at or below which fixed overlays take their phone form (they ignore the card's width).
 * Mirrored as `@media` in `hv-full-view` and `hv-overflow-menu`; tests pin them.
 */
export const NARROW_QUERY = '(max-width: 700px)';

/** Viewport width at or below which the full view lists its items as the card does, an upright phone. */
export const LIST_QUERY = `(max-width: ${MOBILE_BREAKPOINT}px)`;

/**
 * Follows a viewport query, `NARROW_QUERY` unless told another, for a component the viewport sizes. Stays
 * `false` without `matchMedia` (jsdom).
 */
export class ViewportNarrow implements ReactiveController {
  private readonly host: ReactiveControllerHost;
  private readonly notify?: (narrow: boolean) => void;
  private readonly media: string;
  private query: MediaQueryList | null = null;
  private matches = false;

  /** `onChange` runs before the host renders at the new width. */
  constructor(host: ReactiveControllerHost, onChange?: (narrow: boolean) => void, media = NARROW_QUERY) {
    this.host = host;
    this.notify = onChange;
    this.media = media;
    host.addController(this);
  }

  /** True while the viewport matches. */
  get narrow(): boolean {
    return this.matches;
  }

  hostConnected(): void {
    this.query ??= window.matchMedia?.(this.media) ?? null;
    if (!this.query) return;
    this.matches = this.query.matches;
    this.query.addEventListener('change', this.onChange);
  }

  hostDisconnected(): void {
    this.query?.removeEventListener('change', this.onChange);
  }

  private readonly onChange = (e: MediaQueryListEvent) => {
    this.matches = e.matches;
    this.notify?.(this.matches);
    this.host.requestUpdate();
  };
}

/**
 * Drives the card's mobile mode from its own width. `ResizeObserver` rather than `@container` so tests can stub
 * it.
 */
export class ResponsiveController implements ReactiveController {
  private readonly host: ReactiveControllerHost & Element;
  private readonly breakpoint: number;
  private observer?: ResizeObserver;
  private width = 0;

  constructor(host: ReactiveControllerHost & Element, breakpoint: number = MOBILE_BREAKPOINT) {
    this.host = host;
    this.breakpoint = breakpoint;
    host.addController(this);
  }

  /** True when the card should render its mobile layout. */
  get mobile(): boolean {
    return this.width > 0 && this.width <= this.breakpoint;
  }

  /** The one way in for a measured width. */
  setWidth(width: number): void {
    const before = this.mobile;
    this.width = width;
    if (this.mobile !== before) this.host.requestUpdate();
  }

  hostConnected(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.observer = new ResizeObserver(([entry]) => {
      if (entry) this.setWidth(entry.contentRect.width);
    });
    this.observer.observe(this.host);
  }

  hostDisconnected(): void {
    this.observer?.disconnect();
    this.observer = undefined;
  }
}
