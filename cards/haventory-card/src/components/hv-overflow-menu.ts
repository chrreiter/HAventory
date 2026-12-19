import { t } from '../i18n';
import { emitter } from '../events';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { onEscape } from '../ui/keyboard';
import { icon } from '../ui/icons';
import type { IconName } from '../ui/icons';
import { OverlayLayer } from '../ui/modal';
import { DialogFocus } from '../ui/dialog-focus';

export interface OverflowMenuItem {
  id: string;
  label: string;
  glyph?: IconName;
  /** Muted hint line, e.g. "Locations · Tags · Categories". */
  meta?: string;
  /** Second line under the label, e.g. "38 filtered items · Keeps location paths". */
  sub?: string;
  /** Right-aligned pill, e.g. "2 issues". Only shown when there is something to say. */
  badge?: string;
  disabled?: boolean;
}

export type OverflowMenuEntry = OverflowMenuItem | { divider: true } | { caption: string };

/** The sides of the trigger's rect that the placement reads. */
export interface MenuAnchorRect {
  top: number;
  right: number;
  bottom: number;
}

/**
 * Viewport coordinates for the dropdown: right edge on the trigger's right
 * edge, top just below the trigger — flipped to just above it when the room
 * below the trigger runs out and the room above suffices. Both axes then
 * clamp to an 8px viewport margin, so even when neither side could hold the
 * menu whole its top entries stay on-screen and reachable.
 */
export function placeMenu(
  trigger: MenuAnchorRect,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const gap = 6;
  const margin = 8;
  let top = trigger.bottom + gap;
  if (top + menu.height > viewport.height - margin && trigger.top - gap - menu.height >= margin) {
    top = trigger.top - gap - menu.height;
  }
  top = Math.max(margin, Math.min(top, viewport.height - margin - menu.height));
  let left = trigger.right - menu.width;
  left = Math.max(margin, Math.min(left, viewport.width - margin - menu.width));
  return { top, left };
}

/**
 * The ⋮ menu for the card and full-view headers, and for each list row. It
 * renders its own trigger and popover because HA's `ha-button-menu` only
 * exists inside the HA frontend.
 */
@customElement('hv-overflow-menu')
export class HVOverflowMenu extends LitElement {
  static override styles = [
    tokens,
    base,
    css`
      :host {
        display: inline-block;
      }
      /* Takes the bar's ink, which differs between its normal and selection fills. */
      .trigger.on-primary {
        color: inherit;
      }
      .trigger.on-primary:hover {
        background: color-mix(in srgb, currentColor 16%, transparent);
      }
      .trigger[aria-expanded='true'] {
        background: var(--hv-primary-tint);
        color: var(--hv-on-primary-tint);
      }
      /* Fixed, not anchored in the row: the list's row scroller clips a popup
         and can be shorter than this menu when few rows match. placeMenu()
         supplies the coordinates from the trigger's rect. */
      .menu {
        position: fixed;
        top: var(--hv-menu-top, 0);
        left: var(--hv-menu-left, 0);
        width: 250px;
        max-width: 80vw;
        background: var(--hv-surface);
        color: var(--hv-text);
        border-radius: var(--hv-radius-box);
        box-shadow: var(--hv-shadow-menu);
        overflow: hidden;
        padding: 6px 0;
      }
      .entry {
        display: flex;
        align-items: center;
        gap: 11px;
        width: 100%;
        box-sizing: border-box;
        padding: 10px 14px;
        border: none;
        background: none;
        text-align: left;
        font: 400 var(--hv-font-body) var(--hv-font);
        color: var(--hv-text);
      }
      .entry:hover:not([disabled]) {
        background: var(--hv-hover-overlay);
      }
      .entry[disabled] {
        opacity: 0.45;
        cursor: default;
      }
      .entry .glyph {
        color: var(--hv-text-secondary);
        flex: none;
        display: inline-flex;
      }
      .labels {
        flex: 1;
        min-width: 0;
        /* A label with no break opportunity ("Organize…") would otherwise spill
           out of its shrunken box and paint over whatever sits beside it. */
        overflow-wrap: anywhere;
      }
      .sub,
      .meta {
        display: block;
        font-size: var(--hv-font-caption);
        color: var(--hv-text-tertiary);
        margin-top: 1px;
      }
      .badge {
        flex: none;
        font: 500 var(--hv-font-caption) var(--hv-font);
        color: var(--hv-warn);
        background: var(--hv-warn-bg);
        border-radius: var(--hv-radius-chip);
        padding: 2px 8px;
      }
      .divider {
        height: 1px;
        background: var(--hv-row-divider);
        margin: 5px 0;
      }
      .caption {
        padding: 6px 14px 3px;
        font-size: var(--hv-font-caption);
        font-weight: 500;
        letter-spacing: 0.5px;
        text-transform: uppercase;
        color: var(--hv-text-secondary);
      }

      .scrim {
        display: none;
      }
      /* At phone width the menu becomes a bottom sheet; the inset overrides the
         measured coordinates. The width is NARROW_QUERY from ui/responsive.ts,
         which CSS cannot read, so every fixed overlay flips at the same width. */
      @media (max-width: 700px) {
        .menu {
          inset: auto 0 0 0;
          width: auto;
          max-width: none;
          border-radius: var(--hv-radius-sheet) var(--hv-radius-sheet) 0 0;
          box-shadow: var(--hv-shadow-sheet);
          padding: 8px 0 max(8px, var(--hv-safe-bottom));
          animation: rise var(--hv-motion-sheet) var(--hv-ease-out);
        }
        /* A sibling, not a ::before on the menu: the menu's z-index makes a
           stacking context, so a pseudo-element wash would paint over its own
           surface. pointer-events: none keeps an outside tap outside this
           element's composed path, which is what closes the menu. */
        .scrim {
          display: block;
          position: fixed;
          inset: 0;
          background: var(--hv-scrim);
          pointer-events: none;
        }
        .entry {
          min-height: 48px;
          padding: 10px 18px;
          font-size: var(--hv-font-body-lg);
        }
        .caption {
          padding: 8px 18px 4px;
        }
      }
      @keyframes rise {
        from {
          transform: translateY(16px);
          opacity: 0;
        }
        to {
          transform: none;
          opacity: 1;
        }
      }
    `,
  ];

  @property({ attribute: false }) entries: OverflowMenuEntry[] = [];
  @property({ type: String }) label = t('hv.menu.label');
  /** Use the white-on-primary treatment for the full view's app bar. */
  @property({ type: Boolean }) onPrimary = false;
  /** A row's ⋮, at the row's own action size. */
  @property({ type: Boolean }) small = false;

  @state() private _open = false;
  /** Stacking only: the menu is placed before it takes focus, below. */
  private readonly _layer = new OverlayLayer(this, { open: () => this._open });

  /** Opening the menu must put focus in it, or Escape never reaches it. */
  private _dialogFocus = new DialogFocus();

  private _onDocPointerDown = (e: Event) => {
    // composedPath sees through the shadow root, so clicks on our own menu don't close it.
    if (e.composedPath().includes(this)) return;
    this.close();
  };

  /**
   * Ancestors holding a scroll listener while the menu is open. Scroll events
   * are not composed, so a scroller inside another shadow root never reaches a
   * window listener; each composed ancestor is listened to directly.
   */
  private _reflowTargets: EventTarget[] = [];

  private readonly _onReflow = () => this._place();

  private _watchReflow() {
    let node: Node | null = this.parentNode;
    while (node) {
      if (node instanceof ShadowRoot) {
        node = node.host;
        continue;
      }
      this._reflowTargets.push(node);
      node = node.parentNode;
    }
    this._reflowTargets.push(window);
    for (const target of this._reflowTargets) {
      target.addEventListener('scroll', this._onReflow, { passive: true });
    }
    window.addEventListener('resize', this._onReflow, { passive: true });
  }

  private _unwatchReflow() {
    for (const target of this._reflowTargets) {
      target.removeEventListener('scroll', this._onReflow);
    }
    window.removeEventListener('resize', this._onReflow);
    this._reflowTargets = [];
  }

  private readonly _emit = emitter<'hv-overflow-menu'>(this);

  @query('#trigger') private _triggerEl?: HTMLElement;
  @query('#menu') private _menuEl?: HTMLElement;

  private _place() {
    const trigger = this._triggerEl;
    const menu = this._menuEl;
    if (!trigger || !menu) return;
    const { top, left } = placeMenu(
      trigger.getBoundingClientRect(),
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    this.style.setProperty('--hv-menu-top', `${top}px`);
    this.style.setProperty('--hv-menu-left', `${left}px`);
  }

  protected override updated() {
    // Placement first: focusing an unplaced menu would let the browser scroll
    // a (0, 0) box into view before the coordinates land.
    if (this._open) this._place();
    this._dialogFocus.sync(this._open, () => this._menuEl);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    this._unwatchReflow();
  }

  close() {
    if (!this._open) return;
    this._open = false;
    document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    this._unwatchReflow();
  }

  private _toggle = () => {
    if (this._open) {
      this.close();
      return;
    }
    this._open = true;
    document.addEventListener('pointerdown', this._onDocPointerDown, true);
    this._watchReflow();
  };

  private _choose(item: OverflowMenuItem) {
    if (item.disabled) return;
    this.close();
    this._emit('select', { id: item.id });
  }

  override render() {
    // nextZBase() allocates the pair: the backdrop takes the base, the surface
    // over it takes base + 1.
    const z = this._layer.z;
    return html`
      <button
        id="trigger"
        class="hv-icon-button trigger ${this.small ? 'sm' : ''} ${this.onPrimary ? 'on-primary' : ''}"
        data-testid="overflow-trigger"
        aria-haspopup="menu"
        aria-expanded=${String(this._open)}
        aria-label=${this.label}
        title=${this.label}
        @click=${this._toggle}
      >
        ${icon('dotsVertical', 20)}
      </button>
      ${
        this._open
          ? html`<div class="scrim" role="presentation" data-testid="overflow-scrim" style="z-index: ${z};"></div>
          <div
            id="menu"
            class="menu"
            role="menu"
            data-testid="overflow-menu"
            style="z-index: ${z + 1};"
            @keydown=${onEscape(() => this.close())}
          >
            ${this.entries.map((entry) => {
              if ('divider' in entry) return html`<div class="divider" role="separator"></div>`;
              if ('caption' in entry) return html`<div class="caption">${entry.caption}</div>`;
              return html`<button
                class="entry"
                role="menuitem"
                data-testid="overflow-item"
                data-id=${entry.id}
                ?disabled=${entry.disabled}
                @click=${() => this._choose(entry)}
              >
                ${entry.glyph ? html`<span class="glyph">${icon(entry.glyph, 18)}</span>` : null}
                <span class="labels">
                  ${entry.label}${entry.sub ? html`<span class="sub">${entry.sub}</span>` : null}
                  ${entry.meta ? html`<span class="meta">${entry.meta}</span>` : null}
                </span>
                ${entry.badge ? html`<span class="badge">${entry.badge}</span>` : null}
              </button>`;
            })}
          </div>`
          : null
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-overflow-menu': HVOverflowMenu;
  }
}
