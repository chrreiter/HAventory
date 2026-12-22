import { t } from '../i18n';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { LitElement, css, html, unsafeCSS } from 'lit';
import type { PropertyValues } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { repeat } from 'lit/directives/repeat.js';
import { tokens, base } from '../ui/tokens';
import { chip, renderTagChip } from '../ui/chip';
import { icon, ICON_SIZE } from '../ui/icons';
import { onDayChange } from '../ui/day-clock';
import { formatDate, isDue, relativeTime } from '../ui/relative-time';
import { reminderSummary } from '../ui/reminder';
import { checkoutsOf, inspectionsOf, isFullyOut, remindersOf } from '../store/item-functions';
import {
  COLUMN_DEFS,
  columnLabel,
  SELECT_COLUMN_WIDTH,
  normalizeColumns,
  tableTemplateFor,
} from '../store/columns';
import { MediaUrls, PictureFallback } from '../ui/media';
import type { MediaBindings } from '../ui/media';
import { getDefaultOrderFor } from '../store/sort';
import { RowWindow } from '../ui/row-window';
import type { AreaRef, StatusDefinition } from '../store/types';
import type { ColumnKey } from '../store/columns';
import {
  checkoutLine,
  dueState,
  renderContentsBadge,
  renderNameChips,
  renderRowThumb,
  rowChrome,
  rowKeyAction,
  rowMenuEntries,
} from '../ui/row-chrome';
import './hv-overflow-menu';
import { renderStatusChip } from '../ui/status';
import {
  areaMarkName,
  elideMobileSegments,
  itemPathParts,
  pathTitle,
  renderAreaChip,
  renderPathLine,
  renderPathSegments,
} from '../ui/location-path';
import type { Item, Sort, SortField } from '../store/types';

/** A row's height until the window has measured one: one line of name, with the row's padding. */
export const ROW_ESTIMATE_PX = 52;

/**
 * The full view's table. Only sortable columns get clickable headers; rows are windowed (`RowWindow`) so cost
 * does not grow with the list.
 */
@customElement('hv-data-table')
export class HVDataTable extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    rowChrome,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
        min-width: 0;
        /* The row's metrics, which the sticky offsets below are built from. */
        --hv-table-gap: 8px;
        --hv-table-pad-x: var(--hv-gutter-page);
        --hv-table-pad-y: 10px;
        /* The one scroll container for both axes, so the sticky name column has a single scroll ancestor. */
        overflow-x: auto;
        overflow-y: auto;
        overscroll-behavior: contain;
      }
      /* The grid's own width, so dividers and hover fills reach the last column. */
      .head,
      .body {
        min-width: min-content;
      }
      /* A spacer is never the scroll anchor, or the browser would scroll past freshly rendered rows. */
      .gap {
        overflow-anchor: none;
      }
      /* Its own height; the host is what scrolls. */
      .body {
        flex: none;
      }
      .head,
      .row {
        display: grid;
        gap: var(--hv-table-gap);
        align-items: center;
        padding: var(--hv-table-pad-y) var(--hv-table-pad-x);
      }
      .head {
        --hv-table-pad-y: 7px;
        border-bottom: 1px solid var(--hv-row-divider);
        font-size: var(--hv-font-caption);
        font-weight: 500;
        letter-spacing: 0.5px;
        text-transform: uppercase;
        color: var(--hv-text-secondary);
        flex: none;
        /* Opaque, or the rows would read through it as they pass under. */
        position: sticky;
        top: 0;
        z-index: 3;
        background: var(--hv-surface);
      }
      /* Keyed to .sort: a plain .head button would outrank .box and erase the
         select-all checkbox's border. */
      .head button.sort {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        min-height: var(--hv-tap-min, auto);
        border: none;
        background: none;
        padding: 0;
        font: inherit;
        color: inherit;
        text-transform: inherit;
        letter-spacing: inherit;
      }
      .head button.sort.sorted {
        color: var(--hv-primary-dark);
      }
      .row {
        /* The containing block of the focus ring below. */
        position: relative;
        border-bottom: 1px solid var(--hv-row-divider);
        font-size: var(--hv-font-body);
        color: var(--hv-text);
        /* A role=row div is the target, and gets no pointer from the button rule. */
        cursor: pointer;
      }
      /* An outline on the row paints beneath the pinned cells, which would hide
         the ring's left side, so the ring is a layer above them. */
      .row:focus-visible {
        outline: none;
      }
      .row:focus-visible::after {
        content: '';
        position: absolute;
        inset: 0;
        z-index: 2;
        pointer-events: none;
        outline: 2px solid var(--hv-primary);
        outline-offset: -2px;
      }
      .row:hover {
        background: var(--hv-row-hover);
      }
      .row.selected {
        background: var(--hv-row-hover);
      }
      .name-cell,
      .select-cell,
      .name-head {
        display: flex;
        align-items: center;
        min-width: 0;
      }
      .name-cell {
        gap: 8px;
      }
      /* Wraps rather than eliding, since touch cannot reveal a title; long compounds hyphenate by page
         language. */
      .name {
        font-weight: 500;
        min-width: 0;
        overflow-wrap: anywhere;
        hyphens: auto;
      }
      /* The pinned name column, at every width. Pinned cells carry the row padding and an opaque full-height
         fill so nothing shifts or shows through. */
      .name-head,
      .name-cell,
      .select-cell {
        position: sticky;
        left: 0;
        z-index: 1;
        align-self: stretch;
        margin-block: calc(-1 * var(--hv-table-pad-y));
        padding-block: var(--hv-table-pad-y);
        margin-left: calc(-1 * var(--hv-table-pad-x));
        padding-left: var(--hv-table-pad-x);
        background: var(--hv-surface);
      }
      /* Behind the pinned checkbox track, carrying the gap between them. */
      :host([selectable]) .name-head,
      :host([selectable]) .name-cell {
        left: calc(var(--hv-table-pad-x) + ${unsafeCSS(SELECT_COLUMN_WIDTH)});
        margin-left: calc(-1 * var(--hv-table-gap));
        padding-left: var(--hv-table-gap);
      }
      /* The row's wash as a layer over the pinned fill; the dark wash is
         translucent, so a plain colour would lose the opacity. */
      .row:hover .name-cell,
      .row:hover .select-cell,
      .row.selected .name-cell,
      .row.selected .select-cell {
        background-image: linear-gradient(var(--hv-row-hover), var(--hv-row-hover));
      }
      /* Scrolled sideways, an edge shows the cells passing under the name
         rather than running into it. */
      :host([panned]) .name-head,
      :host([panned]) .name-cell {
        box-shadow:
          1px 0 0 var(--hv-divider),
          4px 0 6px -3px light-dark(rgba(0, 0, 0, 0.18), rgba(0, 0, 0, 0.6));
      }
      /* A right-edge shade hidden by a cover at the content's end, so it shows only while the table overflows.
         Runs the full 28px on dark surfaces. */
      :host {
        background:
          linear-gradient(var(--hv-surface), var(--hv-surface)) right / 28px 100% no-repeat local,
          linear-gradient(
              to left,
              light-dark(rgba(0, 0, 0, 0.18), rgba(0, 0, 0, 0.5)),
              light-dark(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.39)) 6px,
              rgba(0, 0, 0, 0)
            )
            right / 28px 100% no-repeat scroll;
      }
      .cell {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--hv-text-secondary);
      }
      /* The path wraps between its segments, so the leaf is never elided. */
      .cell.path {
        flex-wrap: wrap;
        row-gap: 2px;
      }
      .cell.path > .hv-chip-line-text {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        row-gap: 2px;
      }
      /* On a phone the column is off screen, so it takes one elided line (a block, since text-overflow does not
         work in flex). */
      :host([narrow]) .cell.path,
      :host([narrow]) .cell.path > .hv-chip-line-text {
        flex-wrap: nowrap;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      :host([narrow]) .cell.path > .hv-chip-line-text {
        display: block;
      }
      /* A segment elides only when it alone is wider than the column. */
      .hv-path-seg {
        white-space: nowrap;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      /* Otherwise a flex item's edge drops the separator's spaces. */
      .hv-path-sep {
        white-space: pre;
      }
      .cell.qty {
        color: var(--hv-text);
      }
      .cell.qty.low {
        color: var(--hv-warn);
        font-weight: 500;
      }
      /* One tone for any passed date; the chips name which kind of lateness. */
      .cell.due.overdue,
      .cell.inspection.due,
      .cell.reminder.due {
        color: var(--hv-error);
        font-weight: 500;
      }
      /* "+2" takes a second line where the date fills the column. */
      .cell.several {
        white-space: normal;
      }
      .cell.several > .date {
        white-space: nowrap;
      }
      .cell.updated {
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
      }
      /* Chips wrap and the row grows, rather than cutting a chip in half. */
      .tags {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 5px;
        min-width: 0;
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        gap: 2px;
        visibility: hidden;
      }
      .row:hover .actions,
      .row:focus-within .actions {
        visibility: visible;
      }
      .box {
        display: inline-grid;
        place-items: center;
        position: relative;
        width: 16px;
        height: 16px;
        border-radius: 3px;
        border: 1.5px solid var(--hv-text-tertiary);
        background: none;
        color: var(--hv-text-on-primary);
        padding: 0;
      }
      /* A touch-sized hit area around a checkbox-sized box. */
      .box::after {
        content: '';
        position: absolute;
        inset: calc((var(--hv-tap-min, 16px) - 16px) / -2);
      }
      .box.on,
      .box.mixed {
        background: var(--hv-primary);
        border-color: var(--hv-primary);
      }
      .empty {
        padding: 32px var(--hv-gutter-page);
        text-align: center;
        color: var(--hv-text-secondary);
        font-size: var(--hv-font-body);
      }
    `,
  ];

  /** The status vocabulary from `haventory/config`; the built-ins stand in until it answers. */
  @property({ attribute: false }) statuses: StatusDefinition[] | null = null;
  @property({ attribute: false }) items: Item[] = [];
  @property({ attribute: false }) columns: ColumnKey[] = [];
  @property({ attribute: false }) sort!: Sort;
  /** Reflected for the sticky name column's offset past the checkbox track. */
  @property({ type: Boolean, reflect: true }) selectable = false;
  /** A phone-width viewport, as the host reads it; reflected for the location cell's clamp. */
  @property({ type: Boolean, reflect: true }) narrow = false;
  /** HA areas, to name the one each item's location resolves to. */
  @property({ attribute: false }) areas: AreaRef[] = [];
  @property({ attribute: false }) selection: Set<string> = new Set();
  /** How many items match, loaded or not; null while unknown. Read as the table's row count. */
  @property({ attribute: false }) total: number | null = null;
  /** Picture access; null means the rows show no thumbnails. */
  @property({ attribute: false }) media: MediaBindings | null = null;

  private readonly _urls = new MediaUrls(this);
  private readonly _thumbs = new PictureFallback(this, this._urls);

  private readonly _window = new RowWindow(this, {
    scroller: () => this,
    offset: () => this.renderRoot.querySelector<HTMLElement>('.head')?.offsetHeight ?? 0,
    rows: () => this.renderRoot.querySelectorAll('.body > .row[data-item-id]'),
    keyAttr: 'data-item-id',
    estimate: ROW_ESTIMATE_PX,
  });
  private _keys: string[] = [];
  private _keysFor: Item[] | null = null;
  /** The template and phone flag the measured row heights were taken at. */
  private _layoutKey = '';
  /** The row holding focus, kept rendered when it scrolls out of the window. */
  private _focusKey: string | null = null;

  protected override willUpdate() {
    this._urls.configure(this.media?.sign ?? null);
    if (this.items !== this._keysFor) {
      this._keysFor = this.items;
      this._keys = this.items.map((i) => i.id);
    }
    const layoutKey = `${tableTemplateFor(this._columns, { selectable: this.selectable })}|${this.narrow}`;
    if (layoutKey !== this._layoutKey) {
      if (this._layoutKey) this._window.invalidate();
      this._layoutKey = layoutKey;
    }
  }

  /**
   * With no rows, drop the sideways pan so the empty state stays in view; with any rows keep it, so the far-end
   * actions do not jump back.
   */
  protected override updated(changed: PropertyValues<this>) {
    // Every matching item, loaded or not, plus the header row.
    this.setAttribute('aria-rowcount', String(Math.max(this.total ?? 0, this.items.length) + 1));
    if (changed.has('items') && !this.items.length) {
      this.scrollLeft = 0;
      this.toggleAttribute('panned', false);
    }
  }

  /** `role="table"` for the `row` and `cell` descendants; not `grid`, which implies arrow-key navigation. */
  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.hasAttribute('role')) this.setAttribute('role', 'table');
    this.addEventListener('scroll', this._onScroll);
    this.addEventListener('focusin', this._onFocusIn);
    this.addEventListener('focusout', this._onFocusOut);
    // The date cells read the clock, so midnight redraws their tones.
    this._dayUnsub = onDayChange(() => this.requestUpdate());
  }

  override disconnectedCallback(): void {
    this.removeEventListener('scroll', this._onScroll);
    this.removeEventListener('focusin', this._onFocusIn);
    this.removeEventListener('focusout', this._onFocusOut);
    this._dayUnsub?.();
    this._dayUnsub = undefined;
    super.disconnectedCallback();
  }

  private _dayUnsub?: () => void;

  /**
   * Windowing and paging from the host's own scroll (it does not bubble), plus `panned` for the pinned column's
   * edge. Paging uses viewport position since the scroll height is estimated.
   */
  private _onScroll = () => {
    this.toggleAttribute('panned', this.scrollLeft > 0);
    this._window.scrolled();
    this._emit('near-end', { ratio: this._window.reach });
  };

  private _rowKeyOf(e: FocusEvent): string | null {
    for (const node of e.composedPath()) {
      if (node instanceof HTMLElement && node.getAttribute('role') === 'row' && node.dataset.itemId) {
        return node.dataset.itemId;
      }
    }
    return null;
  }

  /** Give a drawn row focus, for a form that was opened from it. */
  focusRow(itemId: string): void {
    this.renderRoot
      .querySelector<HTMLElement>(`.row[data-item-id="${CSS.escape(itemId)}"]`)
      ?.focus({ preventScroll: true });
  }

  private _onFocusIn = (e: FocusEvent) => {
    this._focusKey = this._rowKeyOf(e);
  };

  /** Focus leaving for somewhere outside its row releases the row to the window. */
  private _onFocusOut = (e: FocusEvent) => {
    const into = e.relatedTarget instanceof Node ? e.relatedTarget : null;
    const row = this._focusKey
      ? this.renderRoot.querySelector(`.row[data-item-id="${CSS.escape(this._focusKey)}"]`)
      : null;
    if (into && row?.contains(into)) return;
    this._focusKey = null;
  };

  private _countFor: { items: Item[]; selection: Set<string>; count: number } | null = null;

  /** How many loaded rows are selected; counted again only when the rows or the selection change. */
  private _selectedLoaded(): number {
    const memo = this._countFor;
    if (memo && memo.items === this.items && memo.selection === this.selection) return memo.count;
    const count = this.items.reduce((n, i) => (this.selection.has(i.id) ? n + 1 : n), 0);
    this._countFor = { items: this.items, selection: this.selection, count };
    return count;
  }

  private get _columns(): ColumnKey[] {
    return normalizeColumns(this.columns);
  }

  private readonly _emit = emitter<'hv-data-table'>(this);

  private _onSort(field: SortField) {
    // The sorted column flips; a fresh one opens on its default direction.
    const order =
      this.sort?.field === field ? (this.sort.order === 'asc' ? 'desc' : 'asc') : getDefaultOrderFor(field);
    this._emit('sort-change', { sort: { field, order } });
  }

  private _sortHeader(field: SortField, label: string) {
    const active = this.sort?.field === field;
    return html`<button
      class="sort ${active ? 'sorted' : ''}"
      data-testid="table-sort"
      data-field=${field}
      @click=${() => this._onSort(field)}
    >
      ${label}${active ? icon(this.sort.order === 'asc' ? 'chevronUp' : 'chevronDown', 14) : null}
    </button>`;
  }

  /** A sortable column's `aria-sort`, which belongs on the header cell and not on the button in it. */
  private _ariaSort(field: SortField | undefined) {
    if (!field) return undefined;
    if (this.sort?.field !== field) return 'none';
    return this.sort.order === 'asc' ? 'ascending' : 'descending';
  }

  /** `rowKeyAction`, except Enter selects in selection mode, as a click does. */
  private _onRowKeydown(e: KeyboardEvent, item: Item) {
    const action = rowKeyAction(e);
    if (!action) return;
    const name = action === 'open-item' && this.selectable ? 'toggle-select' : action;
    this._emit(name, { itemId: item.id });
  }

  private _cell(item: Item, key: ColumnKey) {
    const cell = (cls: string, content: unknown, title?: string) =>
      html`<span class="cell ${cls}" role="cell" data-testid=${`cell-${key}`} title=${ifDefined(title)}
        >${content}</span
      >`;
    /** A date column: `only` for one entry; for several the soonest date, how many more, and each in the tooltip. */
    const dated = (cls: string, date: string | null, only: string, each: readonly string[]) =>
      each.length > 1
        ? cell(
            `${cls} several`,
            html`<span class="date">${formatDate(date)}</span> +${each.length - 1}`,
            each.join('\n'),
          )
        : cell(cls, only);
    const noted = (text: string, note: string | null) => (note ? `${text} · ${note}` : text);
    switch (key) {
      case 'quantity':
        return cell(`qty ${dueState(item).low ? 'low' : ''}`, item.quantity);
      case 'status':
        // Every row's status, "OK" included, as a chip.
        return cell('', renderStatusChip(item.status, this.statuses));
      case 'category':
        return cell('', item.category || '—', item.category ?? '');
      case 'location': {
        const parts = itemPathParts(item, this.areas);
        const mark = areaMarkName(parts.areaName, parts.path);
        // On a phone the column is off screen: one elided line, as the card's phone rows write it.
        const lead = this.narrow ? elideMobileSegments(mark, parts.segments) : null;
        // An item standing in an area has the chip and no path to dash out.
        const none = parts.areaName ? '' : '—';
        const path = lead
          ? lead.rest.length
            ? renderPathLine(lead.rest)
            : none
          : parts.path
            ? renderPathSegments(parts.segments)
            : none;
        return cell(
          'path hv-chip-line',
          html`${renderAreaChip(lead ? lead.area : mark)}<span class="hv-chip-line-text">${path}</span>`,
          pathTitle(parts),
        );
      }
      case 'tags':
        return html`<span class="tags" role="cell" data-testid="cell-tags">
          ${item.tags.length ? item.tags.map((t) => renderTagChip(t)) : html`<span class="cell">—</span>`}
        </span>`;
      case 'due_date':
        return dated(
          `due ${dueState(item).overdue ? 'overdue' : ''}`,
          item.due_date,
          formatDate(item.due_date),
          checkoutsOf(item).map(checkoutLine),
        );
      case 'inspection_date':
        return dated(
          `inspection ${dueState(item).inspectionDue ? 'due' : ''}`,
          item.inspection_date,
          formatDate(item.inspection_date),
          inspectionsOf(item).map((i) => noted(formatDate(i.date), i.note)),
        );
      case 'reminder_date':
        return dated(
          `reminder ${isDue(item.reminder_date) ? 'due' : ''}`,
          item.reminder_date,
          item.reminder_date
            ? reminderSummary({ date: item.reminder_date, interval: item.reminder_interval })
            : '—',
          remindersOf(item).map((r) => noted(reminderSummary(r), r.note)),
        );
      case 'updated_at':
        return cell('updated', relativeTime(item.updated_at));
    }
  }

  /** A row action button: it acts on `item` without the click reaching the row. */
  private _rowButton(
    item: Item,
    event: 'increment' | 'decrement' | 'edit',
    label: string,
    glyph: unknown,
    disabled = false,
    cls = 'sm outline',
  ) {
    return html`<button
      class="hv-icon-button ${cls}"
      data-testid=${`table-${event}`}
      aria-label=${label}
      ?disabled=${disabled}
      @click=${(e: Event) => {
        e.stopPropagation();
        this._emit(event, { itemId: item.id });
      }}
    >
      ${glyph}
    </button>`;
  }

  override render() {
    const columns = this._columns;
    // With a Status column shown, the name cell's status chip stands down.
    const statusColumn = columns.includes('status');
    const template = tableTemplateFor(columns, { selectable: this.selectable });
    const selectedCount = this._selectedLoaded();
    const allSelected = this.items.length > 0 && selectedCount === this.items.length;
    const someSelected = selectedCount > 0 && !allSelected;

    return html`
      <div class="head" role="row" aria-rowindex="1" style="grid-template-columns: ${template}">
        ${
          this.selectable
            ? html`<span class="select-cell"
              ><button
                class="box ${allSelected ? 'on' : someSelected ? 'mixed' : ''}"
                role="checkbox"
                aria-checked=${allSelected ? 'true' : someSelected ? 'mixed' : 'false'}
                aria-label=${t('hv.table.selectAll')}
                data-testid="table-select-all"
                @click=${() => this._emit(allSelected ? 'clear-selection' : 'select-all-loaded')}
              >
                ${allSelected ? icon('check', 13) : someSelected ? icon('minus', 13) : null}
              </button></span
            >`
            : null
        }
        <span class="name-head" role="columnheader" aria-sort=${ifDefined(this._ariaSort('name'))}
          >${this._sortHeader('name', t('hv.field.name'))}</span
        >
        ${columns.map((key) => {
          const def = COLUMN_DEFS.find((d) => d.key === key)!;
          const label = columnLabel(key);
          return html`<span role="columnheader" aria-sort=${ifDefined(this._ariaSort(def.sortField))}
            >${def.sortField ? this._sortHeader(def.sortField, label) : label}</span
          >`;
        })}
        <span role="columnheader"></span>
      </div>

      <div class="body" role="rowgroup" data-testid="table-body">
        ${
          this.items.length
            ? repeat(
                this._window.layout(this._keys, this._focusKey ? [this._focusKey] : []),
                (entry) => (entry.kind === 'row' ? this._keys[entry.index] : entry.key),
                (entry) => {
                  if (entry.kind === 'gap') {
                    return html`<div class="gap" aria-hidden="true" style="height: ${entry.height}px"></div>`;
                  }
                  const item = this.items[entry.index]!;
                  return html`
                <div
                  class="row ${this.selection.has(item.id) ? 'selected' : ''}"
                  role="row"
                  aria-rowindex=${entry.index + 2}
                  tabindex="0"
                  data-testid="table-row"
                  data-item-id=${item.id}
                  style="grid-template-columns: ${template}"
                  @keydown=${(e: KeyboardEvent) => this._onRowKeydown(e, item)}
                  @click=${() =>
                    this._emit(this.selectable ? 'toggle-select' : 'open-item', { itemId: item.id })}
                >
                  ${
                    this.selectable
                      ? html`<span class="select-cell"
                        ><button
                          class="box ${this.selection.has(item.id) ? 'on' : ''}"
                          role="checkbox"
                          aria-checked=${String(this.selection.has(item.id))}
                          aria-label=${t('hv.table.select', { name: item.name })}
                          data-testid="table-row-select"
                          @click=${(e: Event) => {
                            e.stopPropagation();
                            this._emit('toggle-select', { itemId: item.id });
                          }}
                        >
                          ${this.selection.has(item.id) ? icon('check', 13) : null}
                        </button></span
                      >`
                      : null
                  }
                  <span class="name-cell" role="cell">
                    ${renderRowThumb(item, this._urls, this._thumbs)}
                    <span class="name" data-testid="table-name" title=${item.name}>${item.name}</span>
                    ${renderContentsBadge(item, 'table')}
                    ${renderNameChips(item, this.statuses, {
                      prefix: 'table',
                      // Both chips together leave the name too short; the Qty
                      // column still draws a low count in amber.
                      lowChip: !isFullyOut(item),
                      statusChip: !statusColumn,
                      // The Due column carries the date.
                      overdueText: 'overdue',
                    })}
                  </span>
                  ${columns.map((key) => this._cell(item, key))}
                  <span class="actions" role="cell">
                    ${this._rowButton(
                      item,
                      'decrement',
                      t('hv.row.decreaseQuantity'),
                      icon('minus', 15),
                      isFullyOut(item) || item.quantity <= 0,
                    )}
                    ${this._rowButton(
                      item,
                      'increment',
                      t('hv.row.increaseQuantity'),
                      icon('plus', 15),
                      isFullyOut(item),
                    )}
                    ${this._rowButton(
                      item,
                      'edit',
                      t('hv.row.editNamed', { name: item.name }),
                      icon('pencil', ICON_SIZE.row),
                      false,
                      '',
                    )}
                    <hv-overflow-menu
                      data-testid="table-row-menu"
                      label=${t('hv.row.actionsFor', { name: item.name })}
                      .entries=${rowMenuEntries(item)}
                      @click=${(e: Event) => e.stopPropagation()}
                      @select=${(e: HvEvent<'hv-overflow-menu', 'select'>) => {
                        e.stopPropagation();
                        this._emit('row-action', { itemId: item.id, action: e.detail.id });
                      }}
                    ></hv-overflow-menu>
                  </span>
                </div>
              `;
                },
              )
            : html`<div role="row">
              <!-- A cell in a row, as a table requires; the slotted empty state
                   is its own live region. -->
              <div class="empty" role="cell" data-testid="table-empty">
                <slot name="empty">${t('hv.empty.noItems.headline')}</slot>
              </div>
            </div>`
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-data-table': HVDataTable;
  }
}
