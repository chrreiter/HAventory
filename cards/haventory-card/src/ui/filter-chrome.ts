import { AREAS_NOT_LOADED } from './area';
import { css, html } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import type { ReactiveControllerHost, TemplateResult } from 'lit';
import { t, tn } from '../i18n';
import { HostState } from './host-state';
import { icon } from './icons';
import { Coalesced } from '../store/scheduling';
import type { HvEvent } from '../events';
import { activeFilterCount, defaultFilters } from '../store/store';
import type { Store } from '../store/store';
import type { StoreFilters, StoreState } from '../store/types';
// Registers the elements this file emits, so no host renders them unregistered.
import '../components/hv-filter-chips';
import '../components/hv-filter-panel';
import type { HVFilterPanel } from '../components/hv-filter-panel';

/**
 * The controls deciding what a surface shows: search, filter chips, filter panel, staged head and commit rows.
 * Shared by card and full view.
 */

export const SEARCH_DEBOUNCE_MS = 200;

/** Shorter than the search window: pricing a staged set fetches no rows. */
const STAGED_PRICE_MS = 150;

/** Layout for the search pill; hosts paint their own fill and gutter. */
export const searchBox = css`
  /* min-width: 0 lets the pill shrink instead of pushing the row's end off. */
  .hv-search {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    border-radius: var(--hv-radius-chip);
  }
  .hv-search input {
    flex: 1;
    min-width: 0;
    border: none;
    background: none;
    outline: none;
    font: 400 var(--hv-input-font, 13.5px) var(--hv-font);
    /* A long placeholder on a narrow pill ends in an ellipsis, not mid-word. */
    text-overflow: ellipsis;
  }
`;

/** The filter head's extras over `base`'s `.hv-sheet-head`. */
export const sheetHead = css`
  .hv-sheet-head.filters {
    border-bottom: 1px solid var(--hv-row-divider);
  }
  /* Under the bottom sheet's handle, which is its top inset. */
  .hv-sheet-head.sheet-head {
    padding-top: 6px;
  }
  .hv-sheet-head .staged {
    font-size: var(--hv-font-meta);
    color: var(--hv-text-secondary);
  }
  .hv-sheet-head .hv-text-button {
    margin-left: auto;
  }
`;

/**
 * The debounced search write. Show the local draft while `pending`, else the store's `q`, which can be cleared
 * elsewhere.
 */
export interface SearchWriter {
  (q: string): void;
  readonly pending: boolean;
}

/** A `SearchWriter`; the store is read per call, as a host gets it late. */
export function searchDebounce(getStore: () => Store | undefined): SearchWriter {
  const delay = new Coalesced();
  const write = (q: string) => delay.schedule(SEARCH_DEBOUNCE_MS, () => getStore()?.setFilters({ q }));
  return Object.defineProperty(write, 'pending', {
    get: () => delay.pending,
  }) as SearchWriter;
}

/** What a host's search box shows: its draft while a write waits, else the store's query. */
export function searchDraftFor(draft: string, q: string | undefined, writer: SearchWriter): string {
  return writer.pending || q === undefined ? draft : q;
}

export interface SearchOptions {
  /** `search-input` on the card, `full-search` in the expanded view. */
  testid: string;
  /** What the field shows; the host holds it so typing survives a redraw. */
  draft: string;
  /** The whole inventory's count for the placeholder; null while unknown, and 0 uses the plain placeholder. */
  total: number | null;
  onInput: (q: string) => void;
}

export function renderSearch(opts: SearchOptions): TemplateResult {
  return html`<label class="hv-search search">
    ${icon('magnify', 18)}
    <span class="hv-sr-only">${t('hv.card.searchItems')}</span>
    <input
      type="search"
      data-testid=${opts.testid}
      placeholder=${
        opts.total ? tn('hv.card.searchAllPlaceholder', opts.total) : t('hv.card.searchPlaceholder')
      }
      .value=${opts.draft}
      @input=${(e: Event) => opts.onInput((e.target as HTMLInputElement).value)}
    />
  </label>`;
}

/**
 * A host's filter chips and filter panel. On a phone the panel stages its edits: this holds the staged set and its
 * match count for the rows above and below, and `onClose` takes the host's surface away once they are applied or
 * cancelled.
 */
export class FilterSurface {
  private readonly ui: HostState<{ staged: StoreFilters | null; count: number | null }>;
  private readonly pricing = new Coalesced();

  constructor(
    private readonly host: ReactiveControllerHost & { readonly renderRoot: ParentNode },
    private readonly getStore: () => Store | undefined,
    private readonly onClose: () => void,
  ) {
    this.ui = new HostState<{ staged: StoreFilters | null; count: number | null }>(host, {
      staged: null,
      count: null,
    });
  }

  private get st(): StoreState | null {
    return this.getStore()?.state.value ?? null;
  }

  private get filters(): StoreFilters {
    return this.st?.filters ?? defaultFilters();
  }

  // Resolved per click: on the render that first draws the panel it does not exist yet.
  private get panel(): HVFilterPanel | null {
    return this.host.renderRoot.querySelector('hv-filter-panel');
  }

  /** Take the staged set and price it for the commit button. */
  private stage(staged: StoreFilters): void {
    this.ui.set({ staged });
    // Not cancelled: a late count lands on whatever the host shows by then.
    this.pricing.schedule(
      STAGED_PRICE_MS,
      () =>
        void this.getStore()
          ?.list.countMatching(staged)
          .then((count) => this.ui.set({ count })),
    );
  }

  /** Whether the open panel stages its edits, which it goes on doing when a phone is turned. */
  get staging(): boolean {
    return this.ui.value.staged !== null;
  }

  /** The panel opened on a phone: count from the start what is applied now. */
  startStaging(): void {
    this.stage(this.filters);
  }

  stopStaging(): void {
    this.ui.set({ staged: null });
  }

  readonly cancel = (): void => {
    this.panel?.resetDraft();
    this.stopStaging();
    this.onClose();
  };

  private apply(filters: StoreFilters): void {
    this.getStore()?.setFilters(filters);
    this.stopStaging();
    this.onClose();
  }

  /** The applied filters, each with the way to take it back off. */
  renderChips(): TemplateResult {
    const st = this.st;
    return html`<hv-filter-chips
      .statuses=${st?.statuses ?? null}
      .filters=${this.filters}
      .locations=${st?.locationsFlatCache ?? null}
      .areas=${st?.areasCache ?? AREAS_NOT_LOADED}
      @remove-filter=${(e: HvEvent<'hv-filter-chips', 'remove-filter'>) => this.getStore()?.setFilters(e.detail.patch)}
      @clear-filters=${() => this.getStore()?.clearFilters()}
    ></hv-filter-chips>`;
  }

  /** `mobile` stages the edits and commits them on a button, instead of applying live. */
  renderPanel(opts: { testid?: string; mobile: boolean }): TemplateResult {
    const st = this.st;
    return html`<hv-filter-panel
      .statuses=${st?.statuses ?? null}
      data-testid=${ifDefined(opts.testid)}
      .filters=${this.filters}
      .distinct=${st?.distinctValuesCache ?? null}
      .areas=${st?.areasCache ?? AREAS_NOT_LOADED}
      .locations=${st?.locationsFlatCache ?? null}
      .locationTree=${st?.locationTreeCache ?? []}
      .areaItemCounts=${st?.areaItemCountsCache ?? null}
      .total=${st?.total ?? null}
      .grandTotal=${st?.statsCounts?.items_total ?? null}
      .counts=${st?.statsCounts ?? null}
      ?mobile=${opts.mobile}
      @change=${(e: HvEvent<'hv-filter-panel', 'change'>) => this.getStore()?.setFilters(e.detail)}
      @stage=${(e: HvEvent<'hv-filter-panel', 'stage'>) => this.stage(e.detail.filters)}
      @apply=${(e: HvEvent<'hv-filter-panel', 'apply'>) => this.apply(e.detail)}
      @clear-filters=${() => this.getStore()?.clearFilters()}
    ></hv-filter-panel>`;
  }

  /**
   * The row above a staged panel, with the count of its filters. Clear all lives here because three controls do not
   * fit the 375px commit row in German.
   */
  renderHead(opts: {
    /** The row's own class, beside the shared one. */
    rowClass: string;
    /** Per-surface test ids; the card's sheet names only its clear button. */
    testids: { row?: string; count?: string; clear: string };
  }): TemplateResult {
    const count = activeFilterCount(this.ui.value.staged ?? this.filters);
    return html`<div class="hv-sheet-head filters ${opts.rowClass}" data-testid=${ifDefined(opts.testids.row)}>
      <span class="hv-sheet-title">${t('hv.card.filters')}</span>
      <span class="staged" data-testid=${ifDefined(opts.testids.count)}
        >${t('hv.card.filtersActive', { count })}</span
      >
      <button
        class="hv-text-button"
        data-testid=${opts.testids.clear}
        @click=${() => this.panel?.clearAll()}
      >
        ${t('hv.action.clearAll')}
      </button>
    </div>`;
  }

  /** The commit row below a staged panel; the button says how many items the set would show. */
  renderFooter(opts: {
    /** `sheet` on the card, `full-panel` in the expanded view. */
    prefix: string;
    /** How each surface dresses the row; `lead` goes first, `slot` is for a bottom sheet. */
    rowClass: string;
    rowTestid?: string;
    slot?: string;
    cancelClass: string;
    applyClass: string;
    lead?: TemplateResult;
  }): TemplateResult {
    const { count } = this.ui.value;
    return html`<div
      class=${opts.rowClass}
      data-testid=${ifDefined(opts.rowTestid)}
      slot=${ifDefined(opts.slot)}
    >
      ${opts.lead ?? null}
      <button class=${opts.cancelClass} data-testid=${`${opts.prefix}-cancel`} @click=${this.cancel}>
        ${t('hv.action.cancel')}
      </button>
      <button
        class=${opts.applyClass}
        data-testid=${`${opts.prefix}-apply`}
        @click=${() => this.panel?.apply()}
      >
        ${count === null ? t('hv.card.showItems') : tn('hv.card.showCount', count)}
      </button>
    </div>`;
  }
}
