import { t } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { chip } from '../ui/chip';
import { icon } from '../ui/icons';
import { itemPathParts, pathLabel } from '../ui/location-path';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import type { RelationBindings } from '../ui/relations';
import type { AreaRef, Item } from '../store/types';
import './hv-item-search';
import type { HVItemSearch } from './hv-item-search';

/**
 * The item editor's related items: a chip per linked item and a search to link
 * another. An item with no links shows one text button in its place, so the
 * form carries no empty field for a feature most items never use.
 *
 * The value is the editor's list of ids, heard back as `.value` after each
 * `change`. Names come from the host's bindings: the links the item had when
 * the form opened are read once, and a picked item brings its own. Where the
 * form is the only view of an item, a chip's name opens the linked item, so
 * "where are the bags" is one click from the vacuum.
 */
@customElement('hv-editor-related')
export class HVEditorRelated extends LitElement {
  static override styles = [
    tokens,
    base,
    editorFields,
    chip,
    css`
      :host {
        display: block;
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin: 4px 0 6px;
      }
      .hv-chip button.name {
        margin: 0;
        font: inherit;
        text-decoration: underline;
        text-underline-offset: 2px;
        cursor: pointer;
      }
      .hv-chip button {
        border: none;
        background: none;
        padding: 0;
        margin-left: 2px;
        color: inherit;
        display: inline-grid;
        place-items: center;
      }
      .open-link {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        border: none;
        background: none;
        padding: 0;
        min-height: 36px;
        color: var(--hv-primary-dark);
        font: 500 13.5px var(--hv-font);
      }
      :host([mobile]) .open-link {
        min-height: 44px;
      }
    `,
  ];

  /** The linked item ids, as the editor's form model has them. */
  @property({ attribute: false }) value: string[] = [];
  /** The item being edited, which cannot link to itself; null for a new one. */
  @property({ type: String }) itemId: string | null = null;
  @property({ attribute: false }) relations: RelationBindings | null = null;
  @property({ attribute: false }) areas: AreaRef[] = [];
  @property({ type: Boolean, reflect: true }) mobile = false;
  /** A linked item's name opens it; only where the form is the item's one view. */
  @property({ type: Boolean }) openable = false;

  /** Whether the search is showing; a link shows it too. */
  @state() private _open = false;
  /** The linked items met so far, by id: a chip's name and, as its title, where it is. */
  @state() private _known: ReadonlyMap<string, Item> = new Map();

  @query('hv-item-search') private _search!: HVItemSearch | null;

  private readonly _emit = emitter<'hv-editor-related'>(this);
  private _namesLoaded = false;

  protected override willUpdate(): void {
    if (this._namesLoaded || !this.relations || !this.itemId || !this.value.length) return;
    this._namesLoaded = true;
    const relations = this.relations;
    void relations
      .related(this.itemId)
      .then((items) => this._remember(items))
      .catch(() => undefined);
  }

  /** `offer` while the host is only its one-line button, as hv-item-relations sets it. */
  protected override updated(): void {
    this.toggleAttribute('offer', !!this.relations && !this.value.length && !this._open);
  }

  private _remember(items: readonly Item[]) {
    const known = new Map(this._known);
    for (const it of items) known.set(it.id, it);
    this._known = known;
  }

  private async _openSearch() {
    this._open = true;
    await this.updateComplete;
    this._search?.focus();
  }

  private _onPick = (e: HvEvent<'hv-item-search', 'pick'>) => {
    e.stopPropagation();
    const { item } = e.detail;
    this._remember([item]);
    if (!this.value.includes(item.id)) this._emit('change', { related: [...this.value, item.id] });
  };

  private _remove(id: string) {
    this._emit('change', { related: this.value.filter((v) => v !== id) });
  }

  override render() {
    if (!this.relations) return null;
    if (!this.value.length && !this._open) {
      return html`<button type="button" class="open-link" data-testid="editor-related-open" @click=${() => void this._openSearch()}>
        ${icon('link', 16)}${t('hv.relations.linkItem')}
      </button>`;
    }
    return html`
      <span class="hv-label">${t('hv.relations.related')}</span>
      ${
        this.value.length
          ? html`<div class="chips" data-testid="editor-related-chips">
            ${this.value.map((id) => {
              const known = this._known.get(id);
              const name = known?.name ?? '…';
              return html`<span class="hv-chip" data-testid="editor-related-chip" data-id=${id}>
                ${icon('link', 13)}${
                  this.openable && known
                    ? html`<button
                        type="button"
                        class="name"
                        data-testid="editor-related-name"
                        title=${pathLabel(itemPathParts(known, this.areas))}
                        @click=${() => this._emit('open-item', { itemId: id })}
                      >
                        ${name}
                      </button>`
                    : name
                }
                <button
                  type="button"
                  data-testid="editor-related-remove"
                  aria-label=${t('hv.relations.unlink', { name })}
                  @click=${() => this._remove(id)}
                >
                  ${icon('close', 14)}
                </button>
              </span>`;
            })}
          </div>`
          : null
      }
      ${
        this._open
          ? html`<hv-item-search
            data-testid="editor-related-search"
            .search=${this.relations.search}
            .exclude=${new Set([...this.value, ...(this.itemId ? [this.itemId] : [])])}
            .areas=${this.areas}
            ?mobile=${this.mobile}
            placeholder=${t('hv.relations.linkSearch')}
            @pick=${this._onPick}
          ></hv-item-search>`
          : html`<button type="button" class="open-link" data-testid="editor-related-open" @click=${() => void this._openSearch()}>
            ${icon('plus', 16)}${t('hv.relations.linkAnother')}
          </button>`
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-editor-related': HVEditorRelated;
  }
}
