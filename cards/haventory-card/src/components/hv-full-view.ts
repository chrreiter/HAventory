import { AREAS_NOT_LOADED } from '../ui/area';
import { LitElement, css, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { tokens, base } from '../ui/tokens';
import { chip } from '../ui/chip';
import { onEscape } from '../ui/keyboard';
import { icon } from '../ui/icons';
import { t } from '../i18n';
import { counted, showingCount } from '../ui/plural';
import { nextZBase } from '../utils/zindex';
import { activeFilterCount, defaultFilters, soleLocationId } from '../store/store';
import { emptyKindFor, emptyPlaceFor, renderEmptyState } from '../ui/empty-state';
import type { NewItemSeed } from '../ui/item-form';
import { deepActiveElement, deepFocusables } from '../ui/dialog-focus';
import {
  PATH_SEPARATOR,
  areaMarkName,
  locationPathParts,
  pathTitle,
  renderAreaChip,
} from '../ui/location-path';
import { DEFAULT_CARD_TITLE } from '../ui/card-title';
import type { QuickFilterKey } from '../ui/quick-filters';
import type { ConfirmDiscard } from '../ui/discard';
import { bannerStack } from '../ui/banners';
import { FilterSurface, sheetHead } from '../ui/filter-chrome';
import { LIST_QUERY, ViewportNarrow } from '../ui/responsive';
import { ItemWorkspace } from '../item-workspace';
import { emitter } from '../events';
import type { HvEvent, MenuActionDetail } from '../events';
import type { EmptyOffer } from '../ui/empty-state';
import type { Store } from '../store/store';
import type { ColumnKey } from '../store/columns';
import type { StoreState } from '../store/types';
import { withoutColumns } from './hv-overflow-menu';
import type { OverflowMenuEntry } from './hv-overflow-menu';
import './hv-data-table';
import './hv-full-app-bar';
import './hv-full-bulk';
import './hv-full-sidebar';
import './hv-list';
import type { HVDataTable } from './hv-data-table';
import type { HVItemEditor } from './hv-item-editor';
import type { HVList } from './hv-list';
import type { HVFullAppBar } from './hv-full-app-bar';
import type { SidebarSection } from './hv-full-sidebar';

/** What the context bar's Filters button discloses, on the same terms. */
const FILTER_PANEL_ID = 'full-view-filter-panel';

/**
 * The expanded workspace: a coloured app bar, a sidebar of locations and facets, and the item table, or on an
 * upright phone the card's list.
 */
@customElement('hv-full-view')
export class HVFullView extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    bannerStack,
    sheetHead,
    css`
      :host {
        display: contents;
      }
      .backdrop {
        position: fixed;
        inset: 0;
        background: var(--hv-scrim);
      }
      .shell {
        position: fixed;
        inset: 0;
        display: grid;
        grid-template-rows: auto 1fr;
        /* Safari sizes an automatic column to the table inside, which pushes Add and Filters off a phone. */
        grid-template-columns: minmax(0, 1fr);
        background: var(--hv-surface);
        color: var(--hv-text);
        /* Reset the shell's card-width sizes, which mean nothing at viewport size; the narrow query below sets
           touch sizing. */
        --hv-tap-min: initial;
        --hv-input-font: initial;
        /* The sidebar and table set a width floor, so a sideways phone pans rather than clipping ⋮ and Save. */
        overflow-x: auto;
        overflow-y: hidden;
        overscroll-behavior: contain;
        box-shadow: var(--hv-shadow-overlay);
        padding-bottom: var(--hv-safe-bottom);
        --hv-bar-inset: var(--hv-safe-top);
        box-sizing: border-box;
      }
      /* Embedded, the host sizes this surface as a page rather than an overlay. */
      :host([embedded]) {
        display: block;
        height: 100%;
      }
      :host([embedded]) .shell {
        position: relative;
        inset: auto;
        height: 100%;
        box-shadow: none;
        /* The panel's page is laid out by HA, which keeps its own top and bottom clear. */
        padding-bottom: 0;
        --hv-bar-inset: 0px;
      }
      .honesty {
        padding: 10px var(--hv-gutter-page);
        border-bottom: 1px solid var(--hv-row-divider);
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
      }
      .spacer {
        margin-left: auto;
      }
      .body {
        display: grid;
        grid-template-columns: 264px 1fr;
        min-height: 0;
      }
      /* This surface is sized by the viewport, not the card, so a media query is
         the right signal. A phone has no room for the tree beside the table. */
      @media (max-width: 700px) {
        .body {
          grid-template-columns: 1fr;
        }
        /* The sidebar's own :host display loses to this outer rule. */
        .sidebar {
          display: none;
        }
        /* On the shell so the table and the context bar get touch sizing too. */
        .shell {
          --hv-tap-min: 44px;
          --hv-input-font: 16px;
        }
      }
      .main {
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
      }
      hv-list {
        flex: 1 1 0;
        min-height: 0;
      }
      .context {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 12px var(--hv-gutter-page);
        flex-wrap: wrap;
      }
      .context-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        margin-left: auto;
      }
      .crumb {
        font-size: var(--hv-font-body);
        color: var(--hv-text-secondary);
        min-width: 0;
      }
      .crumb .current {
        font-weight: 500;
        color: var(--hv-text);
      }
      /* The segments and count wrap as one run; the chip sits outside it. */
      .crumb > .hv-chip-line-text {
        flex: 1;
      }
      /* Slotted into the table, so styled in this tree. */
      .empty {
        display: grid;
        justify-items: center;
        gap: 10px;
        padding: 12px var(--hv-gutter) 24px;
        text-align: center;
        color: var(--hv-text-secondary);
        font-size: var(--hv-font-body);
      }
      .empty .headline {
        font-size: var(--hv-font-body-lg);
        font-weight: 500;
        color: var(--hv-text);
      }
      .empty .offers {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        justify-content: center;
      }
      /* The shell clips, so the panel needs a ceiling and its own scroll; 116px leaves room for the context bar
         and footer. */
      .panel-holder {
        padding: 0 var(--hv-gutter-page) 12px;
        display: flex;
        flex-direction: column;
        flex: none;
        min-height: 0;
        box-sizing: border-box;
        /* At most about half, so the rows a live filter changes stay in view beside it. */
        max-height: max(50%, min(240px, calc(100% - 116px)));
      }
      /* Staged edits change the rows only once the panel closes. */
      .panel-holder.staged {
        max-height: min(80dvh, calc(100% - 116px));
      }
      /* The display above would otherwise beat the browser's [hidden] rule. */
      .panel-holder[hidden] {
        display: none;
      }
      .panel-scroll {
        flex: 1;
        min-width: 0;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior-y: contain;
      }
      /* Undoes the mobile panel's own gutter, so its content aligns with the heading. */
      .staged > .panel-scroll {
        margin-inline: calc(-1 * var(--hv-gutter));
      }
      /* Only while the panel stages its edits; ui/filter-chrome shapes them. */
      .panel-head {
        flex: none;
        padding: 2px 0 8px;
      }
      .panel-head .hv-text-button {
        flex: none;
      }
      .panel-foot {
        display: flex;
        flex: none;
        align-items: center;
        gap: 8px;
        padding: 10px 0 2px;
      }
      /* The count sentence stays on one line; the row's auto margin gives instead. */
      .panel-foot .hv-pill {
        min-width: 130px;
        white-space: nowrap;
      }
      .footer {
        padding: 10px var(--hv-gutter-page);
        border-top: 1px solid var(--hv-row-divider);
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
      }
      .sentinel {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
      }
      .editor-holder {
        border-bottom: 1px solid var(--hv-divider);
        /* A scroll box's automatic minimum is zero, so without this the table
           squeezes the form; the ceiling below is its size. */
        flex: none;
        /* As the panel's: the column minus the context bar and footer, so the
           sticky Save/Cancel stays on screen on a sideways phone. */
        max-height: min(70dvh, calc(100% - 116px));
        overflow-y: auto;
      }
      /* The form stays open on a row that no longer matches the filter. */
      .pinned-hint {
        margin: 0;
        padding: 6px var(--hv-gutter);
        font-size: var(--hv-font-meta);
        color: var(--hv-text-secondary);
      }
    `,
  ];

  @property({ attribute: false }) store!: Store;

  /** The editor, read sheet and check-out step. Delete goes to the host; row click and Edit are the same. */
  private readonly _workspace = new ItemWorkspace(this, () => this.store, {
    confirmDiscard: () => this.confirmDiscard,
    editor: () => this._editor,
    openItem: (itemId) => this._openItem(itemId),
    editItem: (itemId) => this._openItem(itemId),
    refresh: () => this._menuAction({ id: 'refresh' }),
    requestDelete: (detail) => this._emit('request-delete', detail),
    drawsSheet: () => this._viewport.narrow,
    focusOpener: (from) => {
      if (from === 'new') this._bar?.focusAdd();
      else this._rows?.focusRow(from);
    },
    focusSheetRow: (itemId) => this._rows?.focusRow(itemId),
  });

  private readonly _emit = emitter<'hv-full-view'>(this);

  @property({ type: Boolean, reflect: true }) open = false;
  @property({ type: String }) heading = DEFAULT_CARD_TITLE;
  @property({ attribute: false }) columns: ColumnKey[] = [];
  /** Which quick-filter pills this dashboard offers, or `null` for all of them. */
  @property({ attribute: false }) quickFilters: QuickFilterKey[] | null = null;
  /** Extra entries the host adds to the app bar's ⋮ menu. */
  @property({ attribute: false }) menuEntries: OverflowMenuEntry[] = [];
  /** Open straight into selection mode (the card's "Select items…" entry). */
  @property({ type: Boolean }) startSelecting = false;
  /**
   * Fill the host (an HA panel) instead of the viewport: no backdrop, dialog role, focus trap, Escape or close
   * button.
   */
  @property({ type: Boolean, reflect: true }) embedded = false;
  /** Home Assistant's narrow flag (sidebar collapsed, at any width), unlike `_viewport`. */
  @property({ type: Boolean }) narrow = false;
  /** The host's discard question; the host's because closing takes this surface down. Null asks nothing. */
  @property({ attribute: false }) confirmDiscard: ConfirmDiscard | null = null;

  /**
   * Not `OverlayLayer`: embedded it is no overlay, and modal it must trap focus inside the app bar's shadow
   * root.
   */
  @state() private _zBase = 0;
  @state() private _filtersOpen = false;
  /** Every section starts open; collapsing one sticks for the session. */
  @state() private _sections: Record<SidebarSection, boolean> = {
    locations: true,
    status: true,
    categories: true,
    tags: true,
  };
  /**
   * An upright phone (`LIST_QUERY`). Turning it swaps list and table, and the new one goes on at the same row. Ahead of
   * `_viewport`, whose render at the new width makes the table forget its row heights.
   */
  private readonly _upright = new ViewportNarrow(
    this,
    () => {
      this._topRow = this._rows?.topRow ?? null;
    },
    LIST_QUERY,
  );
  private _topRow: string | null = null;
  /**
   * True on a phone-width viewport (`NARROW_QUERY`). A filter panel stages its edits from there on, also once the
   * phone is turned.
   */
  private readonly _viewport = new ViewportNarrow(this, (narrow) => {
    if (narrow && this._filtersOpen && !this._filters.staging) this._filters.startStaging();
  });
  private readonly _filters = new FilterSurface(
    this,
    () => this.store,
    () => {
      this._filtersOpen = false;
    },
  );
  @state() private _selecting = false;

  private _prevFocus: HTMLElement | null = null;

  private get st(): StoreState | null {
    return this.store?.state.value ?? null;
  }

  /** Whether the items show as the card's list instead of the table. The only place that decides it. */
  private get _showsList(): boolean {
    return this._upright.narrow;
  }

  /** The list or the table, whichever is drawn. */
  private get _rows(): HVList | HVDataTable | null {
    return this.renderRoot.querySelector<HVList | HVDataTable>('hv-list, hv-data-table');
  }

  protected override willUpdate(changed: Map<string, unknown>) {
    this._workspace.syncPinnedItem();
    if (changed.has('open')) {
      if (this.open) {
        this._zBase = nextZBase();
        this._prevFocus = deepActiveElement();
        this._selecting = this.startSelecting;
      } else {
        this._filtersOpen = false;
        this._filters.stopStaging();
        this._workspace.setEditing(null);
        this._workspace.closeDetail();
        this._selecting = false;
      }
    }
  }

  protected override updated(changed: Map<string, unknown>) {
    const topRow = this._topRow;
    if (topRow !== null) {
      this._topRow = null;
      const rows = this._rows;
      void rows?.updateComplete.then(() => rows.showRow(topRow));
    }
    if (changed.has('open')) {
      if (this.open) {
        // Embedded there is no trap, and focusing search would raise a phone keyboard. The close button is in a
        // not-yet-drawn shadow root, so wait for the bar.
        if (!this.embedded) {
          void this._bar?.updateComplete.then(() => {
            if (this.open) this._focusFirst();
          });
        }
      } else if (this._prevFocus?.isConnected) {
        this._prevFocus.focus();
      }
    }
  }

  private _close = () => {
    this.open = false;
    this._emit('close');
  };

  private get _bar(): HVFullAppBar | null {
    return this.shadowRoot?.querySelector('hv-full-app-bar') ?? null;
  }

  private get _editor(): HVItemEditor | null {
    return this.shadowRoot?.querySelector('hv-item-editor') ?? null;
  }

  /** Hand an action to the host's `HostSurfaces`, as its ⋮ menu entries do. */
  private _menuAction(detail: MenuActionDetail) {
    this._emit('menu-action', detail);
  }

  /**
   * Open the create form filed where the list is narrowed to, with `seed` filled in. Public so a host can answer
   * Organize's `add-item`.
   */
  addItem(seed: NewItemSeed = {}): void {
    const { locationId, areaId } = emptyPlaceFor(this.st);
    this._leaveEditor('new', { locationId, areaId, ...seed });
  }

  /** Leave the open form for another row, the create form, or by closing the surface. */
  private _leaveEditor(to: string | 'new' | 'close', seed: NewItemSeed = {}) {
    this._workspace.leave(() => {
      if (to === 'close') this._close();
      else this._workspace.setEditing(to, seed);
    });
  }

  // ---------- Focus trap ----------
  /** Every control in the shell, through child shadow roots, minus the trap's own sentinels. */
  private _focusables(): HTMLElement[] {
    return deepFocusables(this.shadowRoot?.querySelector('.shell')).filter(
      (el) => !el.classList.contains('sentinel'),
    );
  }

  private _focusFirst() {
    this._focusables()[0]?.focus();
  }

  private _focusLast() {
    const list = this._focusables();
    list[list.length - 1]?.focus();
  }

  /** Show an item: the read sheet on a phone, the inline form where the table already reads it. */
  private _openItem(id: string) {
    if (this._viewport.narrow) {
      this._workspace.openDetail(id);
      return;
    }
    this._leaveEditor(id);
  }

  private _exitSelection() {
    this._selecting = false;
    this.store?.list.clearSelection();
  }

  private _onEmptyAction(id: EmptyOffer['id']) {
    if (id === 'clear-filters') this.store?.clearFilters();
    else if (id === 'add-item') this.addItem();
    else if (id === 'refresh') void this.store?.refreshAll();
    else this._menuAction({ id });
  }

  private _renderContextBar() {
    const st = this.st;
    const filters = st?.filters ?? defaultFilters();
    const locations = st?.locationsFlatCache ?? [];
    // "No location" is its own answer, so the crumb has no path to mark.
    const loc = filters.orphansOnly ? undefined : locations.find((l) => l.id === soleLocationId(filters));
    const parts = locationPathParts(loc, locations, st?.areasCache ?? AREAS_NOT_LOADED, '');
    const segments = parts.path ? parts.path.split(PATH_SEPARATOR) : [];
    const filterCount = activeFilterCount(filters);

    return html`
      <div class="context">
        <!-- The chip sits outside the text, or it would read as the first segment. -->
        <span class="crumb hv-chip-line" data-testid="full-breadcrumb" title=${pathTitle(parts)}>
          ${renderAreaChip(areaMarkName(parts.areaName, parts.path))}
          <span class="hv-chip-line-text">
            ${
              filters.orphansOnly
                ? html`<span class="current">${t('hv.term.noLocation')}</span>`
                : segments.length
                  ? segments.map((seg, i) =>
                      i === segments.length - 1
                        ? html`<span class="current">${seg}</span>`
                        : html`<span>${seg} › </span>`,
                    )
                  : html`<span class="current">${t('hv.tree.allItems')}</span>`
            }${st?.total !== null && st?.total !== undefined ? html` · ${counted(st.total, 'item')}` : null}
          </span>
        </span>
        <!-- One flex item, so the chips and buttons wrap to the next line together. -->
        <span class="context-actions">
          ${filterCount > 0 ? this._filters.renderChips() : null}
          <button
            class="hv-pill outline filters-button ${this._filtersOpen ? 'on' : ''}"
            data-testid="full-filters-toggle"
            aria-expanded=${String(this._filtersOpen)}
            aria-controls=${FILTER_PANEL_ID}
            @click=${() => {
              this._filtersOpen = !this._filtersOpen;
              // The phone panel stages its edits and counts them from the start.
              if (this._filtersOpen && this._viewport.narrow) this._filters.startStaging();
              else this._filters.stopStaging();
            }}
          >
            ${icon('tune', 16)}${t('hv.card.filters')}
          </button>
          <!-- Not on a phone, where the row has no room and the ⋮ menu offers Columns. -->
          ${
            this._viewport.narrow
              ? null
              : html`<button
                class="hv-icon-button"
                data-testid="columns-expanded"
                aria-label=${t('hv.fullView.chooseColumns')}
                title=${t('hv.fullView.chooseColumns')}
                @click=${() => this._menuAction({ id: 'columns' })}
              >
                ${icon('viewColumn', 20)}
              </button>`
          }
        </span>
      </div>
    `;
  }

  override render() {
    if (!this.open) return null;
    const z = this._zBase || 9998;
    const modal = !this.embedded;

    return html`
      ${
        modal
          ? html`<div
            class="backdrop"
            role="presentation"
            style="z-index: ${z};"
            @click=${() => this._leaveEditor('close')}
          ></div>`
          : null
      }
      <div
        class="shell"
        role=${ifDefined(modal ? 'dialog' : undefined)}
        aria-modal=${ifDefined(modal ? 'true' : undefined)}
        aria-label=${this.heading}
        data-testid="full-view"
        style=${modal ? `z-index: ${z + 1};` : ''}
        @keydown=${modal ? onEscape(() => this._leaveEditor('close')) : nothing}
      >
        ${modal ? html`<span class="sentinel" tabindex="0" @focus=${() => this._focusLast()}></span>` : null}
        <hv-full-app-bar
          .store=${this.store}
          .heading=${this.heading}
          .quickFilters=${this.quickFilters}
          .menuEntries=${this._showsList ? withoutColumns(this.menuEntries) : this.menuEntries}
          .embedded=${this.embedded}
          .narrow=${this.narrow}
          .mobile=${this._viewport.narrow}
          .selecting=${this._selecting}
          @request-close=${(e: HvEvent<'hv-full-app-bar', 'request-close'>) => {
            e.stopPropagation();
            this._leaveEditor('close');
          }}
          @add-item=${(e: HvEvent<'hv-full-app-bar', 'add-item'>) => {
            e.stopPropagation();
            this.addItem();
          }}
          @select-items=${(e: HvEvent<'hv-full-app-bar', 'select-items'>) => {
            e.stopPropagation();
            this._selecting = true;
          }}
          @exit-selection=${(e: HvEvent<'hv-full-app-bar', 'exit-selection'>) => {
            e.stopPropagation();
            this._exitSelection();
          }}
          @menu-action=${(e: HvEvent<'hv-full-app-bar', 'menu-action'>) => {
            e.stopPropagation();
            this._menuAction(e.detail);
          }}
        ></hv-full-app-bar>
        ${this._renderBody()}
        ${modal ? html`<span class="sentinel" tabindex="0" @focus=${() => this._focusFirst()}></span>` : null}
      </div>
    `;
  }

  private readonly _onNearEnd = (e: HvEvent<'hv-list', 'near-end'>) =>
    void this.store?.list.prefetchIfNeeded(e.detail.ratio);

  private readonly _onToggleSelect = (e: HvEvent<'hv-list', 'toggle-select'>) =>
    this.store?.list.toggleSelected(e.detail.itemId);

  private readonly _onSelectAll = () => this.store?.list.selectAllLoaded();

  private readonly _onClearSelection = () => this.store?.list.clearSelection();

  /** The items, as list or table. A row's Delete key goes past here to the host, which asks. */
  private _renderItems() {
    const st = this.st;
    const items = st?.items ?? [];
    const statuses = st?.statuses ?? null;
    const areas = st?.areasCache ?? AREAS_NOT_LOADED;
    const selection = st?.selection ?? new Set<string>();
    const emptyKind = emptyKindFor(st);
    const emptyName = emptyPlaceFor(st).name;
    const { media, onRowEvent } = this._workspace;
    if (this._showsList) {
      return html`<hv-list
        data-testid="full-list"
        .statuses=${statuses}
        .areas=${areas}
        .media=${media}
        .items=${items}
        .loading=${st?.loading ?? true}
        .emptyKind=${emptyKind}
        .emptyLocationName=${emptyName}
        mobile
        ?selectable=${this._selecting}
        .selection=${selection}
        @near-end=${this._onNearEnd}
        @increment=${onRowEvent}
        @decrement=${onRowEvent}
        @check-in=${onRowEvent}
        @edit=${onRowEvent}
        @open-item=${onRowEvent}
        @row-action=${onRowEvent}
        @toggle-select=${this._onToggleSelect}
        @select-all-loaded=${this._onSelectAll}
        @clear-selection=${this._onClearSelection}
        @empty-action=${(e: HvEvent<'hv-list', 'empty-action'>) => this._onEmptyAction(e.detail.id)}
      ></hv-list>`;
    }
    return html`<hv-data-table
      .statuses=${statuses}
      .areas=${areas}
      .media=${media}
      data-testid="full-table"
      .items=${items}
      .columns=${this.columns}
      .sort=${(st?.filters ?? defaultFilters()).sort}
      ?selectable=${this._selecting}
      ?narrow=${this._viewport.narrow}
      .selection=${selection}
      .total=${st?.total ?? null}
      @sort-change=${(e: HvEvent<'hv-data-table', 'sort-change'>) => this.store?.setFilters({ sort: e.detail.sort })}
      @near-end=${this._onNearEnd}
      @increment=${onRowEvent}
      @decrement=${onRowEvent}
      @edit=${onRowEvent}
      @open-item=${onRowEvent}
      @row-action=${onRowEvent}
      @toggle-select=${this._onToggleSelect}
      @select-all-loaded=${this._onSelectAll}
      @clear-selection=${this._onClearSelection}
    >
      <div slot="empty">
        ${renderEmptyState(emptyKind, { locationName: emptyName, onAction: (id) => this._onEmptyAction(id) })}
      </div>
    </hv-data-table>`;
  }

  private _renderBody() {
    const st = this.st;
    const filters = st?.filters ?? defaultFilters();
    const loaded = st?.items.length ?? 0;

    return html`
        <div class="body">
          <hv-full-sidebar
            class="sidebar"
            data-testid="full-sidebar"
            .store=${this.store}
            .sections=${this._sections}
            @organize=${(e: HvEvent<'hv-full-sidebar', 'organize'>) => {
              e.stopPropagation();
              this._menuAction({ id: 'organize', tab: e.detail.tab });
            }}
            @toggle-section=${(e: HvEvent<'hv-full-sidebar', 'toggle-section'>) => {
              e.stopPropagation();
              const { section, open } = e.detail;
              this._sections = { ...this._sections, [section]: open };
            }}
          ></hv-full-sidebar>
          <div class="main">
            ${this._renderContextBar()}
            <!-- A save failure is the open form's to say; everything else is this queue's. -->
            ${this._workspace.renderBanners()}
            <div
              class="panel-holder ${this._filters.staging ? 'staged' : ''}"
              id=${FILTER_PANEL_ID}
              ?hidden=${!this._filtersOpen}
            >
              ${
                this._filtersOpen
                  ? html`
                  ${
                    this._filters.staging
                      ? this._filters.renderHead({
                          rowClass: 'panel-head',
                          testids: {
                            row: 'full-panel-head',
                            count: 'full-panel-count',
                            clear: 'full-panel-clear',
                          },
                        })
                      : null
                  }
                  <div class="panel-scroll">
                  ${this._filters.renderPanel({ testid: 'full-filter-panel', mobile: this._filters.staging })}
                  </div>
                  ${
                    this._filters.staging
                      ? this._filters.renderFooter({
                          prefix: 'full-panel',
                          rowClass: 'panel-foot',
                          rowTestid: 'full-panel-foot',
                          cancelClass: 'hv-text-button',
                          applyClass: 'hv-pill',
                          lead: html`<span class="spacer"></span>`,
                        })
                      : null
                  }
                `
                  : null
              }
            </div>
            ${
              this._workspace.editingInline !== null
                ? html`<div class="editor-holder">
                  ${
                    this._workspace.editing !== 'new' &&
                    !st?.items.some((i) => i.id === this._workspace.editing)
                      ? html`<p class="pinned-hint" data-testid="pinned-editor-hint">
                        ${t('hv.list.noLongerMatches')}
                      </p>`
                      : null
                  }
                  ${this._workspace.renderEditor({
                    testid: 'full-editor',
                    mobile: this._viewport.narrow,
                  })}
                </div>`
                : null
            }

            ${
              this._selecting && st?.total !== null && st?.total !== undefined && loaded < st.total
                ? html`<div class="honesty" data-testid="selection-honesty">
                  ${t('hv.fullView.selectionHonesty', { loaded, total: st.total })}
                </div>`
                : null
            }

            ${this._renderItems()}

            ${
              this._selecting
                ? html`<hv-full-bulk .store=${this.store} .mobile=${this._viewport.narrow}></hv-full-bulk>`
                : null
            }

            <div class="footer" data-testid="full-footer">
              ${showingCount(loaded, st?.total, activeFilterCount(filters) > 0)}${
                st?.cursor ? t('hv.fullView.scrollToLoadMore') : ''
              }
            </div>
          </div>
        </div>

        ${this._workspace.renderAddSheet({ testid: 'full-editor' })}
        ${this._workspace.renderDetailSheet({ testid: 'full-detail-sheet' })}

        ${this._workspace.renderCheckoutPopover({
          testid: 'full-checkout',
          mobile: this._viewport.narrow,
        })}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-full-view': HVFullView;
  }
}
