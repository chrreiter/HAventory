import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { icon } from '../ui/icons';
import { t, tn } from '../i18n';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import { serverErrorText } from '../store/server-error';
import type { TranslationKey } from '../i18n';
import { onEnter } from '../ui/keyboard';
import { counted } from '../ui/plural';
import { isOrInside } from '../ui/relations';
import type { IconName } from '../ui/icons';
import type {
  AreaItemCount,
  AreaRef,
  BulkFailure,
  DistinctValues,
  Item,
  LocationTreeNode,
} from '../store/types';
import './hv-chip-input';
import './hv-editor-category';
import './hv-location-tree';
import './hv-item-search';

/** A bulk action the bar can start. */
export type BulkAction =
  'move' | 'add-tags' | 'remove-tags' | 'set-category' | 'adjust-qty' | 'check-out' | 'check-in' | 'delete';

export interface BulkRunDetail {
  action: BulkAction;
  locationId?: string | null;
  /** A move to an area, instead of to `locationId`. */
  areaId?: string;
  /** A move into an item, instead of to `locationId` or `areaId`. */
  containerId?: string;
  /** A delete: what becomes of what a selected item holds. */
  contents?: 'release' | 'delete';
  tags?: string[];
  category?: string | null;
  delta?: number;
  dueDate?: string | null;
  /** A check-out's note, given to every row. */
  note?: string;
}

export interface BulkProgress {
  done: number;
  total: number;
  failed: number;
  label: string;
}

export interface BulkResultView {
  label: string;
  succeeded: number;
  failed: BulkFailure[];
}

/**
 * `picker` opens the bar's own inline step; without it check-in goes to the batch and check-out to the host's
 * date popover.
 */
const actions = (): { id: BulkAction; label: string; glyph?: IconName; picker?: boolean }[] => [
  { id: 'move', label: t('hv.bulk.action.move'), glyph: 'mapMarker', picker: true },
  { id: 'add-tags', label: t('hv.bulk.action.addTags'), picker: true },
  { id: 'remove-tags', label: t('hv.bulk.action.removeTags'), picker: true },
  { id: 'set-category', label: t('hv.bulk.action.setCategory'), picker: true },
  { id: 'adjust-qty', label: t('hv.bulk.action.adjustQty'), picker: true },
  { id: 'check-out', label: t('hv.action.checkOutEllipsis') },
  { id: 'check-in', label: t('hv.action.checkIn') },
];

/**
 * The bulk action bar and its result panel. Bulk writes do not roll back, so failures are listed and can be
 * retried.
 */
@customElement('hv-bulk-bar')
export class HVBulkBar extends LitElement {
  static override styles = [
    tokens,
    base,
    css`
      :host {
        display: block;
      }
      .picker {
        padding: 12px 16px;
        background: var(--hv-surface);
        border-top: 1px solid var(--hv-divider);
        display: grid;
        gap: 8px;
      }
      .picker .row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .picker input {
        width: auto;
        min-width: 180px;
      }
      .tree-holder {
        border: 1px solid var(--hv-divider);
        border-radius: var(--hv-radius-input);
        max-height: 220px;
        overflow: auto;
        padding: 4px 0;
      }
      .bar,
      .progress {
        background: var(--hv-selection-bar);
        color: var(--hv-on-selection-bar);
      }
      .bar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        padding: 12px 16px;
      }
      .bar .lead {
        font: 500 var(--hv-font-body) var(--hv-font);
        margin-right: 4px;
      }
      /* Mixed from the band's own ink so one colour decision carries the strip. */
      .band-button {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border: none;
        border-radius: var(--hv-radius-chip);
        background: color-mix(in srgb, var(--hv-on-selection-bar) 14%, transparent);
        color: var(--hv-on-selection-bar);
        padding: 7px 14px;
        font: 400 var(--hv-font-meta) var(--hv-font);
      }
      .band-button:hover {
        background: color-mix(in srgb, var(--hv-on-selection-bar) 24%, transparent);
      }
      .band-button.active {
        background: color-mix(in srgb, var(--hv-on-selection-bar) 32%, transparent);
      }
      .band-button.danger {
        margin-left: auto;
        background: none;
        border: 1px solid color-mix(in srgb, var(--hv-on-selection-bar-danger) 70%, transparent);
        color: var(--hv-on-selection-bar-danger);
        font-weight: 500;
      }
      .progress {
        padding: 12px 16px;
        display: grid;
        gap: 8px;
      }
      .progress .line {
        display: flex;
        align-items: center;
        gap: 8px;
        font: 400 var(--hv-font-meta) var(--hv-font);
      }
      .progress .spacer {
        margin-left: auto;
      }
      .progress .failed {
        opacity: 0.8;
      }
      .track {
        height: 6px;
        border-radius: var(--hv-radius-chip);
        background: color-mix(in srgb, var(--hv-on-selection-bar) 20%, transparent);
        overflow: hidden;
      }
      .fill {
        height: 100%;
        background: var(--hv-primary);
        transition: width var(--hv-motion-panel) ease-out;
      }
      .result {
        background: var(--hv-surface);
        border-top: 1px solid var(--hv-divider);
      }
      .result-head {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 14px var(--hv-gutter) 10px;
        border-bottom: 1px solid var(--hv-row-divider);
      }
      .result-head .title {
        font: 500 var(--hv-font-body-lg) var(--hv-font);
        color: var(--hv-text);
      }
      .result-head .sub {
        font-size: var(--hv-font-body);
        color: var(--hv-text-secondary);
        margin-top: 2px;
      }
      .failures {
        display: grid;
        gap: 1px;
        background: var(--hv-row-divider);
        max-height: 220px;
        overflow-y: auto;
      }
      .failure {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px var(--hv-gutter);
        background: var(--hv-surface);
      }
      .failure .glyph {
        color: var(--hv-error);
        flex: none;
        margin-top: 1px;
      }
      .failure .name {
        font: 500 var(--hv-font-body) var(--hv-font);
        color: var(--hv-text);
      }
      .failure .reason {
        font-size: var(--hv-font-meta);
        color: var(--hv-error);
        line-height: 1.45;
      }
      .result-foot {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 12px var(--hv-gutter);
        border-top: 1px solid var(--hv-row-divider);
      }
      .result-foot .hint {
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
        margin-right: auto;
      }
    `,
  ];

  @property({ type: Number }) selectedCount = 0;
  @property({ attribute: false }) selectedItems: Item[] = [];
  @property({ attribute: false }) locationTree: LocationTreeNode[] = [];
  /** HA areas, so the move picker files its roots under the right one. */
  @property({ attribute: false }) areas: AreaRef[] = [];
  /** Items placed directly in each area, which the move picker bands. */
  @property({ attribute: false }) areaItemCounts: AreaItemCount[] = [];
  @property({ attribute: false }) distinct: DistinctValues | null = null;
  /** Finds items the move picker offers as boxes; without it only places are offered. */
  @property({ attribute: false }) searchItems: ((q: string) => Promise<Item[]>) | null = null;
  @property({ attribute: false }) progress: BulkProgress | null = null;
  @property({ attribute: false }) result: BulkResultView | null = null;

  @state() private _active: BulkAction | null = null;
  @state() private _tags: string[] = [];
  @state() private _draft = '';

  private async _open(active: BulkAction | null) {
    this._active = active;
    this._tags = [];
    this._draft = '';
    if (!active) return;
    await this.updateComplete;
    this.renderRoot
      .querySelector<HTMLElement>('.picker input, .picker hv-chip-input, .picker hv-editor-category')
      ?.focus();
  }

  private readonly _emit = emitter<'hv-bulk-bar'>(this);

  private _run(detail: BulkRunDetail) {
    void this._open(null);
    this._emit('run', detail);
  }

  private _label(key: TranslationKey) {
    return html`<span class="hv-label">${t(key, { items: counted(this.selectedCount, 'item') })}</span>`;
  }

  private _cancelPicker() {
    return html`<button class="hv-text-button" data-testid="bulk-picker-cancel" @click=${() => (this._active = null)}>
      ${t('hv.action.cancel')}
    </button>`;
  }

  private _onDraft = (e: Event) => {
    this._draft = (e.target as HTMLInputElement).value;
  };

  private _renderPicker() {
    const active = this._active;
    switch (active) {
      case 'move':
        return html`<div class="picker" data-testid="bulk-picker" data-picker="move">
          ${this._label('hv.bulk.moveTo')}
          ${
            this.searchItems
              ? html`<hv-item-search
                  data-testid="bulk-inside-search"
                  .search=${this.searchItems}
                  .excludeWhere=${(c: Item) => this.selectedItems.some((i) => isOrInside(c, i.id))}
                  .areas=${this.areas}
                  .label=${t('hv.relations.insideItem')}
                  .placeholder=${t('hv.relations.insideSearch')}
                  @pick=${(e: HvEvent<'hv-item-search', 'pick'>) =>
                    this._run({ action: 'move', containerId: e.detail.item.id })}
                ></hv-item-search>`
              : null
          }
          <div class="tree-holder">
            <hv-location-tree
              data-testid="bulk-location-tree"
              .nodes=${this.locationTree}
              .areas=${this.areas}
              .areaItemCounts=${this.areaItemCounts}
              areaSelectable
              showAll
              @select=${(e: HvEvent<'hv-location-tree', 'select'>) =>
                this._run({ action: 'move', locationId: e.detail.locationId })}
              @select-area=${(e: HvEvent<'hv-location-tree', 'select-area'>) =>
                this._run({ action: 'move', areaId: e.detail.areaId })}
            ></hv-location-tree>
          </div>
        </div>`;
      case 'add-tags':
      case 'remove-tags': {
        const adding = active === 'add-tags';
        return html`<div class="picker" data-testid="bulk-picker" data-picker=${active}>
          ${this._label(adding ? 'hv.bulk.addTagsTo' : 'hv.bulk.removeTagsFrom')}
          <hv-chip-input
            data-testid="bulk-tags"
            .values=${this._tags}
            .suggestions=${(this.distinct?.tags ?? []).map((t) => t.value)}
            @change=${(e: HvEvent<'hv-chip-input', 'change'>) => {
              this._tags = e.detail.values;
            }}
          ></hv-chip-input>
          <div class="row">
            ${this._cancelPicker()}
            <button
              class="hv-pill"
              data-testid="bulk-picker-apply"
              ?disabled=${this._tags.length === 0}
              @click=${() => this._run({ action: active, tags: this._tags })}
            >
              ${adding ? t('hv.card.addShort') : t('hv.action.remove')}
            </button>
          </div>
        </div>`;
      }
      case 'set-category': {
        const setCategory = () => this._run({ action: 'set-category', category: this._draft.trim() || null });
        return html`<div class="picker" data-testid="bulk-picker" data-picker="set-category">
          <hv-editor-category
            data-testid="bulk-category"
            .label=${t('hv.bulk.setCategoryOn', { items: counted(this.selectedCount, 'item') })}
            .placeholder=${t('hv.bulk.categoryPlaceholder')}
            .value=${this._draft}
            .suggestions=${(this.distinct?.categories ?? []).map((c) => c.value)}
            @change=${(e: HvEvent<'hv-editor-category', 'change'>) => {
              this._draft = e.detail.category ?? '';
            }}
            @keydown=${onEnter(() => {
              // Blank clears the category everywhere, which takes the button.
              if (this._draft.trim()) setCategory();
            })}
          ></hv-editor-category>
          <div class="row">
            ${this._cancelPicker()}
            <button
              class="hv-pill"
              data-testid="bulk-picker-apply"
              @click=${setCategory}
            >
              ${t('hv.action.set')}
            </button>
          </div>
        </div>`;
      }
      case 'adjust-qty': {
        const delta = Number(this._draft);
        const valid = Number.isFinite(delta) && delta !== 0;
        const adjust = () => this._run({ action: 'adjust-qty', delta });
        return html`<div class="picker" data-testid="bulk-picker" data-picker="adjust-qty">
          ${this._label('hv.bulk.adjustQtyOf')}
          <div class="row">
            <input
              class="hv-input"
              type="number"
              data-testid="bulk-delta"
              placeholder=${t('hv.bulk.deltaPlaceholder')}
              .value=${this._draft}
              @input=${this._onDraft}
              @keydown=${onEnter(() => {
                if (valid) adjust();
              })}
            />
            ${this._cancelPicker()}
            <button
              class="hv-pill"
              data-testid="bulk-picker-apply"
              ?disabled=${!valid}
              @click=${adjust}
            >
              ${t('hv.action.apply')}
            </button>
          </div>
        </div>`;
      }
      default:
        return null;
    }
  }

  private _renderProgress(progress: BulkProgress) {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return html`<div class="progress" data-testid="bulk-progress">
      <div class="line">
        <span data-testid="bulk-progress-label"
          >${t('hv.bulk.progress', {
            label: progress.label,
            done: progress.done,
            total: progress.total,
          })}</span
        >
        <span class="spacer"></span>
        ${
          progress.failed > 0
            ? html`<span class="failed" data-testid="bulk-progress-failed"
              >${t('hv.bulk.progressFailed', { count: progress.failed })}</span
            >`
            : null
        }
        <button
          class="band-button"
          data-testid="bulk-cancel"
          @click=${() => this._emit('cancel-run')}
        >
          ${t('hv.action.cancel')}
        </button>
      </div>
      <div class="track"><div class="fill" style="width: ${pct}%"></div></div>
    </div>`;
  }

  private _renderResult(result: BulkResultView) {
    const failedCount = result.failed.length;
    const clean = failedCount === 0;
    return html`<div class="result" data-testid="bulk-result">
      <div class="result-head">
        <span class="glyph" style="color: var(--hv-${clean ? 'success' : 'warn'})">
          ${icon(clean ? 'checkCircle' : 'alert', 18)}
        </span>
        <div>
          <div class="title" data-testid="bulk-result-title">
            ${t(clean ? 'hv.bulk.finished' : 'hv.bulk.finishedWithErrors', {
              label: result.label,
            })}
          </div>
          <div class="sub" data-testid="bulk-result-summary">
            ${t('hv.bulk.succeeded', {
              done: result.succeeded,
              total: result.succeeded + failedCount,
            })}
            ${clean ? '' : tn('hv.bulk.result.failed', failedCount)}
          </div>
        </div>
      </div>
      ${
        failedCount
          ? html`<div class="failures">
            ${result.failed.map(
              (f) => html`<div class="failure" data-testid="bulk-failure" data-item-id=${f.itemId ?? ''}>
                <span class="glyph">${icon('alertCircle', 17)}</span>
                <div>
                  <div class="name">${this._nameFor(f)}</div>
                  <div class="reason">${describeFailure(f)}</div>
                </div>
              </div>`,
            )}
          </div>`
          : null
      }
      <div class="result-foot">
        <span class="hint">
          ${failedCount ? t('hv.bulk.selectionKept', { rows: counted(failedCount, 'failedRow') }) : ''}
        </span>
        <button
          class="hv-text-button"
          data-testid="bulk-result-dismiss"
          @click=${() => this._emit('dismiss-result')}
        >
          ${t('hv.action.close')}
        </button>
        ${
          failedCount
            ? html`<button
              class="hv-pill"
              data-testid="bulk-retry"
              @click=${() => this._emit('retry-failed')}
            >
              ${t('hv.bulk.retryFailed', { count: failedCount })}
            </button>`
            : null
        }
      </div>
    </div>`;
  }

  private _nameFor(failure: BulkFailure): string {
    const found = this.selectedItems.find((i) => i.id === failure.itemId);
    return found?.name ?? failure.itemId ?? t('hv.term.item');
  }

  override render() {
    if (this.result) return this._renderResult(this.result);
    if (this.progress) return this._renderProgress(this.progress);
    if (this.selectedCount === 0) return null;

    return html`
      ${this._renderPicker()}
      <div class="bar" data-testid="bulk-bar" role="toolbar" aria-label=${t('hv.bulk.toolbar')}>
        <span class="lead" data-testid="bulk-lead"
          >${t('hv.bulk.applyTo', { items: counted(this.selectedCount, 'item') })}</span
        >
        ${actions().map(
          (action) => html`<button
            class="band-button ${this._active === action.id ? 'active' : ''}"
            data-testid="bulk-action"
            data-action=${action.id}
            @click=${() =>
              action.picker
                ? void this._open(this._active === action.id ? null : action.id)
                : // No due date: the host's popover asks for check-out's.
                  this._run({ action: action.id })}
          >
            ${action.glyph ? icon(action.glyph, 15) : null}${action.label}
          </button>`,
        )}
        <button
          class="band-button danger"
          data-testid="bulk-action"
          data-action="delete"
          @click=${() => this._run({ action: 'delete' })}
        >
          ${icon('del', 15)}${t('hv.action.delete')}
        </button>
      </div>
    `;
  }
}

/** Turn a per-operation error into something a person can act on. */
export function describeFailure(failure: BulkFailure): string {
  const { code, message } = failure.error;
  switch (code) {
    case 'conflict':
      return t('hv.bulk.failure.conflict');
    case 'not_found':
      return t('hv.bulk.failure.notFound');
    case 'validation_error':
      // The backend's own refusal, translated where the catalog has its key,
      // framed by the card's sentence.
      return t('hv.bulk.failure.rejected', { message: serverErrorText(failure.error, message) });
    case 'storage_error':
      return t('hv.bulk.failure.storage');
    default:
      return serverErrorText(failure.error, t('hv.bulk.failure.fallback'));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-bulk-bar': HVBulkBar;
  }
}
