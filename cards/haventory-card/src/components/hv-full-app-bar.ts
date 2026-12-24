import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { chip } from '../ui/chip';
import { icon, ICON_SIZE } from '../ui/icons';
import { t } from '../i18n';
import { renderSearch, searchBox, searchDebounce, searchDraftFor } from '../ui/filter-chrome';
import { renderStatBadges } from '../ui/stat-badges';
import { SliceWatch } from '../ui/slice-watch';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import type { QuickFilterKey } from '../ui/quick-filters';
import type { Store } from '../store/store';
import type { OverflowMenuEntry } from './hv-overflow-menu';
import './hv-overflow-menu';

/**
 * Bar width at or below which *Add item* drops its label: German with four counts needs 1024px, what a 1280px
 * window leaves beside HA's sidebar.
 */
const BAR_TIGHT = 1100;

/** At or below this the search box gives up 60px of its floor so the pill strip keeps a pill. */
const BAR_TIGHTER = 900;

/** The steps a bar of this width takes, as classes. 0 is unmeasured and gets the widest form. */
function barSteps(width: number): string {
  if (width <= 0) return '';
  if (width <= BAR_TIGHTER) return 'tight tighter';
  if (width <= BAR_TIGHT) return 'tight';
  return '';
}

/**
 * The full view's coloured bar, or the selection bar while `selecting`. Reads and writes the store directly;
 * everything the full view handles is an event.
 */
@customElement('hv-full-app-bar')
export class HVFullAppBar extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    searchBox,
    css`
      /* A grid item of the full view's shell, whose track can be wider than the
         shell when the sidebar and table floors exceed it. */
      :host {
        display: block;
        min-width: 0;
      }
      .appbar {
        display: flex;
        align-items: center;
        /* A grid item's automatic minimum is its min-content, which for this
           nowrap row includes the unscrolled pills; zero lets the strip shrink. */
        min-width: 0;
        gap: 12px;
        padding: 10px 16px;
        /* The bar's colour runs on behind the phone's status bar. */
        border-top: var(--hv-bar-inset, 0px) solid transparent;
        background: var(--hv-primary);
        --hv-bar-ink: var(--hv-text-on-primary);
        color: var(--hv-bar-ink);
      }
      .appbar.selecting {
        background: var(--hv-primary-strong);
        --hv-bar-ink: var(--hv-on-primary-strong);
      }
      .appbar .count {
        font: 500 var(--hv-font-title) var(--hv-font);
      }
      /* White on the selection bar's fill is 4.8:1 and no more: a fade on this
         12.5px text, or a white wash under the button below, takes it under 4.5. */
      .appbar .subcount {
        font-size: var(--hv-font-meta);
      }
      .appbar .ghost {
        flex: none;
        border: 1px solid color-mix(in srgb, var(--hv-bar-ink) 70%, transparent);
        background: none;
        color: var(--hv-bar-ink);
        border-radius: var(--hv-radius-chip);
        padding: 5px 13px;
        font: 500 var(--hv-font-meta) var(--hv-font);
      }
      .appbar .ghost.plain {
        border-color: color-mix(in srgb, var(--hv-bar-ink) 45%, transparent);
        font-weight: 400;
      }
      .appbar h2 {
        margin: 0;
        font-size: var(--hv-font-title);
        font-weight: 500;
        white-space: nowrap;
      }
      .appbar .tap {
        color: var(--hv-bar-ink);
      }
      .appbar .tap:hover {
        background: color-mix(in srgb, var(--hv-bar-ink) 16%, transparent);
      }
      /* ui/filter-chrome gives the box its shape; this is the bar's fill and ink. */
      .appbar .search {
        /* So the phone's full-width basis includes the padding. */
        box-sizing: border-box;
        max-width: 420px;
        /* A dark wash: one of the bar's own ink takes white text on HA's blue down to 2.5:1. */
        background: rgba(0, 0, 0, 0.28);
        padding: 7px 14px;
      }
      .appbar .search input {
        color: var(--hv-bar-ink);
      }
      /* The browser draws its clear button dark, which the bar swallows. */
      .appbar .search input::-webkit-search-cancel-button {
        filter: brightness(0) invert(1);
      }
      .appbar .search input::placeholder {
        color: color-mix(in srgb, var(--hv-bar-ink) 85%, transparent);
      }
      /* Solid chip fills, since pale tints turn muddy on a primary bar; the applied ring is white. */
      .appbar .hv-chip {
        background: rgba(0, 0, 0, 0.28);
        color: var(--hv-bar-ink);
      }
      .appbar .hv-chip:hover {
        background: rgba(0, 0, 0, 0.36);
      }
      .appbar .hv-chip.on {
        outline-color: var(--hv-bar-ink);
      }
      .appbar .hv-chip.warning {
        background: var(--hv-amber);
        color: var(--hv-on-amber);
      }
      .appbar .hv-chip.error {
        background: var(--hv-tone-red-strong-bg);
        color: var(--hv-tone-red-strong-fg);
      }
      /* The pill strip shrinks and scrolls first. 3px padding keeps the applied ring inside; the negative
         margin gives it back. */
      .appbar .pills {
        display: flex;
        align-items: center;
        flex-wrap: nowrap;
        gap: 8px;
        flex: 0 1 auto;
        min-width: 0;
        overflow-x: auto;
        padding: 3px;
        margin: -3px;
        scrollbar-width: none;
      }
      .appbar .pills::-webkit-scrollbar {
        display: none;
      }
      /* Above the phone breakpoint: the row never wraps and the search keeps a floor; pills and width steps
         give instead. */
      @media (min-width: 701px) {
        .appbar .search {
          min-width: 260px;
        }
        /* Selection mode's sentence and buttons can wrap without stranding a glyph. */
        .appbar.selecting {
          flex-wrap: wrap;
        }
        /* The heading does not shrink and elides only past a width cap, since any shrink weight would elide it
           early. */
        .appbar h2 {
          flex: none;
          max-width: 30%;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .appbar .pills {
          flex-shrink: 100;
        }
        /* The one auto margin on the row; a second would strand the pill strip mid-bar. */
        .appbar .add {
          margin-left: auto;
        }
        /* Below this breakpoint the count's flex:1 puts Clear at the far side. */
        .appbar.selecting .clear {
          margin-left: auto;
        }
        /* First step. The template moves the add button's label to hv-sr-only. */
        .appbar.tight {
          gap: 8px;
        }
        .appbar.tight .add {
          padding: 0 10px;
        }
        /* Second step. */
        .appbar.tighter .search {
          min-width: 200px;
        }
      }
      .appbar .add {
        flex: none;
      }
      /* The full view's own breakpoint: this surface is sized by the viewport,
         not the card, so a media query is the right signal. */
      @media (max-width: 700px) {
        .appbar {
          flex-wrap: wrap;
          gap: 8px;
          padding: 8px 12px;
        }
        /* Matches the table row (hv-data-table .row). The one control that opts
           out of the 16px iOS no-zoom size: a filter box, not a form field. */
        .appbar .search input {
          font-size: var(--hv-font-body);
          min-height: 34px;
        }
        .appbar h2 {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          font-size: var(--hv-font-title);
        }
        /* Second row: the search alone, so the pills stay together beneath it. */
        .appbar .search {
          order: 1;
          flex: 1 0 100%;
          max-width: none;
          padding: 5px 12px;
        }
        /* Third row, on a line of its own, so it wraps rather than scrolls. */
        .appbar .pills {
          order: 2;
          flex-wrap: wrap;
          overflow: visible;
        }
        /* Secondary toggles keep a compact height rather than the 44px target. */
        .appbar .pill {
          min-height: 30px;
          padding: 5px 11px;
        }
        .appbar .ghost {
          min-height: var(--hv-tap-min, auto);
        }

        /* The count is the one item that shrinks, which keeps Clear on the first
           row; the subtitle takes a line of its own. */
        .appbar.selecting .count {
          flex: 1;
          min-width: 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .appbar.selecting .subcount {
          order: 1;
          flex-basis: 100%;
        }
        .appbar.selecting .load-all {
          order: 2;
        }
      }
    `,
  ];

  @property({ attribute: false }) store!: Store;
  @property({ attribute: false }) heading = '';
  /** Which quick-filter pills this dashboard offers, or `null` for all of them. */
  @property({ attribute: false }) quickFilters: QuickFilterKey[] | null = null;
  /** Extra entries the host adds to the ⋮ menu. */
  @property({ attribute: false }) menuEntries: OverflowMenuEntry[] = [];
  /** Embedded, the bar leads with Home Assistant's menu button, not a close button. */
  @property({ attribute: false }) embedded = false;
  /** Home Assistant's narrow flag (sidebar collapsed, at any width), which draws the menu button. */
  @property({ attribute: false }) narrow = false;
  /** A phone-width viewport (`NARROW_QUERY`); the phone branch styles the add button and rows itself. */
  @property({ attribute: false }) mobile = false;
  /** Draw the selection bar in place of the app bar. */
  @property({ attribute: false }) selecting = false;

  private readonly _slices = new SliceWatch(this, ['list', 'stats']);
  private readonly _emit = emitter<'hv-full-app-bar'>(this);

  @state() private _searchDraft = '';
  @state() private _loadingAll = false;
  /**
   * The width steps (`barSteps`), measured from the shell: no media query sees the panel width, and a size
   * container would capture the fixed menus.
   */
  @state() private _barSteps = '';

  private _barObserver?: ResizeObserver;
  private readonly _emitSearch = searchDebounce(() => this.store);

  override connectedCallback(): void {
    super.connectedCallback();
    // Measure the bar's parent, not the bar: when the shell pans, the bar's track grows past what is visible.
    const shell = this.parentElement;
    if (!shell) return;
    this._barObserver = new ResizeObserver(([entry]) => {
      if (entry) this._setBarWidth(entry.contentRect.width);
    });
    this._barObserver.observe(shell);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._barObserver?.disconnect();
    this._barObserver = undefined;
  }

  private _setBarWidth(width: number) {
    const next = barSteps(width);
    if (next !== this._barSteps) this._barSteps = next;
  }

  /** Focus the add button, for a create form that closed. */
  focusAdd(): void {
    this.renderRoot.querySelector<HTMLElement>('.add')?.focus({ preventScroll: true });
  }

  protected override willUpdate() {
    this._searchDraft = searchDraftFor(this._searchDraft, this._slices.state?.filters.q, this._emitSearch);
  }

  override render() {
    return this.selecting ? this._renderSelectionBar() : this._renderAppBar();
  }

  private _renderSelectionBar() {
    const st = this._slices.state;
    const selected = st?.selection.size ?? 0;
    const total = st?.total ?? null;
    const loaded = st?.items.length ?? 0;
    const canLoadMore = total !== null && loaded < total;

    return html`
      <div class="appbar selecting" data-testid="selection-bar">
        <button
          class="hv-icon-button tap"
          data-testid="exit-selection"
          aria-label=${t('hv.fullView.exitSelection')}
          @click=${() => this._emit('exit-selection')}
        >
          ${icon('close', ICON_SIZE.close)}
        </button>
        <span class="count" data-testid="selection-count"
          >${t('hv.fullView.selectedCount', { count: selected })}</span
        >
        ${
          total !== null
            ? html`<span class="subcount" data-testid="selection-subcount"
              >${t('hv.fullView.ofMatching', { total })}</span
            >`
            : null
        }
        ${
          canLoadMore
            ? html`<button
              class="ghost load-all"
              data-testid="selection-load-all"
              ?disabled=${this._loadingAll}
              @click=${async () => {
                this._loadingAll = true;
                try {
                  await this.store?.list.loadAllThenSelectAll();
                } finally {
                  this._loadingAll = false;
                }
              }}
            >
              ${this._loadingAll ? t('hv.fullView.loading') : t('hv.fullView.loadAll', { total })}
            </button>`
            : null
        }
        <button
          class="ghost plain clear"
          data-testid="selection-clear"
          ?disabled=${selected === 0}
          @click=${() => this.store?.list.clearSelection()}
        >
          ${t('hv.fullView.clearSelection')}
        </button>
      </div>
    `;
  }

  /** The way back to HA's collapsed sidebar: a composed `hass-toggle-menu` toggles the drawer. */
  private _renderMenuButton() {
    if (!this.narrow) return null;
    return html`<button
      class="hv-icon-button tap"
      data-testid="panel-menu"
      aria-label=${t('hv.fullView.openMenu')}
      title=${t('hv.fullView.menu')}
      @click=${() => this.dispatchEvent(new Event('hass-toggle-menu', { bubbles: true, composed: true }))}
    >
      ${icon('menu', 20)}
    </button>`;
  }

  /**
   * Only derived exceptions get app-bar pills (fixed hues); household statuses live in the sidebar and chips.
   */
  private _renderAppBar() {
    const st = this._slices.state;
    const counts = st?.statsCounts;
    // The narrow branch dresses these same controls its own way, on its own
    // breakpoint, so the measured steps stand aside for it.
    const steps = this.mobile ? '' : this._barSteps;
    const addLabelClass = steps.includes('tight') ? 'add-label hv-sr-only' : 'add-label';
    const badges = renderStatBadges(st, this.quickFilters, {
      prefix: 'full-badge',
      // A blue bar has no blue to spare, so the checked-out pill takes no hue.
      chipClass: (tone) => (tone === 'state' ? 'pill' : `pill ${tone}`),
      setFilters: (patch) => this.store?.setFilters(patch),
    });
    return html`
        <div class="appbar ${steps}">
          ${
            this.embedded
              ? this._renderMenuButton()
              : html`<button
                class="hv-icon-button tap"
                data-testid="expand-toggle"
                aria-label=${t('hv.fullView.close')}
                @click=${() => this._emit('request-close')}
              >
                ${icon('close', ICON_SIZE.close)}
              </button>`
          }
          <h2>${this.heading}</h2>
          ${renderSearch({
            testid: 'full-search',
            draft: this._searchDraft,
            total: counts?.items_total ?? null,
            onInput: (q) => {
              this._searchDraft = q;
              this._emitSearch(q);
            },
          })}
          <!-- No strip when nothing is flagged: an empty one still takes a gap. -->
          ${badges?.any ? html`<div class="pills" data-testid="full-pills">${badges.pills}</div>` : null}
          <!-- A phone's first row only fits the short label, and a tight bar
               draws the icon alone; the accessible name is always the full one. -->
          <button
            class="hv-pill inverse lead add"
            data-testid="full-add-item"
            aria-label=${t('hv.card.addItem')}
            title=${t('hv.card.addItem')}
            @click=${() => this._emit('add-item')}
          >
            ${icon('plus', ICON_SIZE.add)}<span class=${addLabelClass}
              >${t(this.mobile ? 'hv.card.addShort' : 'hv.card.addItem')}</span
            >
          </button>
          <button
            class="hv-icon-button tap"
            data-testid="full-organize"
            aria-label=${t('hv.organize.title')}
            title=${t('hv.organize.title')}
            @click=${() => this._emit('menu-action', { id: 'organize' })}
          >
            ${icon('mapMarker', 20)}
          </button>
          <hv-overflow-menu
            onPrimary
            data-testid="full-overflow"
            .entries=${this.menuEntries}
            @select=${(e: HvEvent<'hv-overflow-menu', 'select'>) => {
              if (e.detail.id === 'select-items') this._emit('select-items');
              else this._emit('menu-action', { id: e.detail.id });
            }}
          ></hv-overflow-menu>
        </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-full-app-bar': HVFullAppBar;
  }
}
