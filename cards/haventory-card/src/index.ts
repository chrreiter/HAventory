import { css, html, nothing } from 'lit';
import { registerCustomCard } from './ha-contract';
import { StoreHostElement } from './store-host';
import { DEFAULT_CARD_TITLE } from './ui/card-title';
import { hostTokens } from './ui/host-tokens';
import { loadFailureStyles } from './ui/load-failure';
import { normalizeQuickFilters } from './ui/quick-filters';
import type { QuickFilterKey } from './ui/quick-filters';
import { registerBrandIcon } from './ui/brand-icon';
import { defineCardElement } from './register';
import { loadRuntime } from './runtime-loader';
// The panel's host is eager like this one; the editor is in the lazy runtime.
import './haventory-panel';

/** Home Assistant's masonry view counts `getCardSize` in rows of this many pixels. */
export const MASONRY_ROW_PX = 50;

/**
 * The card's masonry height in rows, fixed because masonry places cards before they draw. 500px matches the
 * 504px of the eight sections-view rows `getGridOptions` asks for.
 */
export const MASONRY_ROWS = 10;

/** hv-card-shell's header row: 14px and 10px of padding around 36px buttons, or 44px on mobile. */
export const PLACEHOLDER_HEAD_PX = { wide: 60, mobile: 68 } as const;

/** `MOBILE_BREAKPOINT` as the host's width: the shell's two 1px borders wider. */
export const PLACEHOLDER_MOBILE_MAX_PX = 602;

export class HAventoryCard extends StoreHostElement {
  /**
   * The placeholder is hv-card-shell's frame and header row, so the swap moves neither. The host takes `height:
   * 100%` (the sections-view cell; HA's inline `hui-card` sits between), else the frame's flex basis gives the
   * MASONRY_ROWS height.
   *
   * The host is a size container only while waiting, since it would capture the real tree's `position: fixed`
   * surfaces.
   */
  static override styles = [
    hostTokens,
    loadFailureStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        font-family: var(--paper-font-body1_-_font-family, var(--ha-card-font-family, Arial, sans-serif));
        font-size: var(--mdc-typography-body2-font-size, 14px);
        line-height: var(--mdc-typography-body2-line-height, 20px);
      }
      :host([loading]) {
        container-type: inline-size;
      }
      .placeholder,
      hv-card-shell {
        flex: 1 1 ${MASONRY_ROWS * MASONRY_ROW_PX}px;
        min-height: 0;
      }
      .placeholder {
        --hv-placeholder-head: ${PLACEHOLDER_HEAD_PX.wide}px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        background: var(--hv-surface);
        color: var(--hv-text);
        font-family: var(--hv-font);
        border: 1px solid var(--hv-divider);
        border-radius: var(--hv-radius-card);
      }
      .placeholder-head {
        flex: none;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        height: var(--hv-placeholder-head);
        padding: 14px 16px 10px;
      }
      @container (max-width: ${PLACEHOLDER_MOBILE_MAX_PX}px) {
        .placeholder {
          --hv-placeholder-head: ${PLACEHOLDER_HEAD_PX.mobile}px;
        }
      }
      .placeholder-title {
        min-width: 0;
        margin: 0;
        font-size: var(--hv-font-heading);
        line-height: 1.3;
        font-weight: 400;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .placeholder-body {
        flex: 1 1 0;
      }
    `,
  ];

  private config?: { title?: string; quickFilters?: QuickFilterKey[] | null };

  /** What the card picker writes into a new dashboard entry; HA reads it off the class. */
  public static getStubConfig(): { type: string; title: string } {
    return { type: 'custom:haventory-card', title: 'HAventory' };
  }

  /** The picker's visual editor, created by tag; HA awaits this, so it can live in the lazy runtime. */
  public static async getConfigElement(): Promise<HTMLElement> {
    await loadRuntime();
    return document.createElement('haventory-card-editor');
  }

  public setConfig(cfg: unknown): void {
    if (cfg !== null && typeof cfg !== 'object') {
      throw new Error('Invalid config');
    }
    const obj = (cfg || {}) as { title?: unknown; quick_filters?: unknown };
    // Unknown keys and pill names are ignored rather than rejected, so a
    // dashboard never breaks on config the card does not read.
    this.config = {
      title: typeof obj.title === 'string' ? obj.title : undefined,
      quickFilters: normalizeQuickFilters(obj.quick_filters),
    };
    this.requestUpdate();
  }

  /** The masonry-view height the frame's flex basis holds the card to. */
  public getCardSize(): number {
    return MASONRY_ROWS;
  }

  /** Sections-view sizing; `min_rows` still shows a few list rows on a narrow card. */
  public getGridOptions(): {
    columns: number;
    rows: number;
    min_columns: number;
    min_rows: number;
  } {
    return { columns: 12, rows: 8, min_columns: 6, min_rows: 6 };
  }

  /**
   * The frame with only the dashboard's `title:`; the integration's title arrives with the store, so the
   * heading does not flash at the swap.
   */
  protected override renderPlaceholder() {
    const title = this.config?.title;
    return html`
      <div class="placeholder" data-testid="card-placeholder">
        <div class="placeholder-head">
          ${title ? html`<h2 class="placeholder-title" data-testid="card-placeholder-title">${title}</h2>` : nothing}
        </div>
        ${this.renderPlaceholderBody()}
      </div>
    `;
  }

  /** This element owns the `Store` and the Lovelace interface; the shell owns the rest. */
  protected override renderReady() {
    const shell = this.ownBody('hv-card-shell');
    shell.dataset.testid = 'card-shell';
    if (this.store) shell.store = this.store;
    shell.heading = this._heading();
    shell.quickFilters = this._quickFilters();
    return shell;
  }

  /** Two cards on one page can be set up differently, and neither may continue as the other. */
  protected override remainsKey(): string {
    return `${super.remainsKey()} ${JSON.stringify(this.config)}`;
  }

  /**
   * The dashboard's `quick_filters:`, then the integration's choice, then null (every pill). An explicit `[]`
   * means no pills.
   */
  private _quickFilters(): QuickFilterKey[] | null {
    return this.config?.quickFilters ?? this.store?.state.value.quickFilters ?? null;
  }

  /** The dashboard's `title:`, then the integration's, then the built-in default. */
  private _heading(): string {
    return this.config?.title ?? this.store?.state.value.cardTitle ?? DEFAULT_CARD_TITLE;
  }
}

defineCardElement('haventory-card', HAventoryCard);

// Here, because the sidebar entry shows the mark on pages with no card on them.
registerBrandIcon();

// English in every language: HA reads `window.customCards` before the first
// `hass` brings the user's language.
registerCustomCard({
  type: 'haventory-card',
  name: 'HAventory',
  description: 'HAventory inventory card',
  preview: true,
  documentationURL: 'https://github.com/chrreiter/HAventory#readme',
});
