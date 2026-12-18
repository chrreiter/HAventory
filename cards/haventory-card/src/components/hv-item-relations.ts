import { t, tn } from '../i18n';
import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { chip } from '../ui/chip';
import { icon } from '../ui/icons';
import { checkedOutText, isLowStock } from '../ui/row-chrome';
import { itemPathParts, pathLabel } from '../ui/location-path';
import { isOrInside } from '../ui/relations';
import type { RelationBindings } from '../ui/relations';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import type { AreaRef, Item } from '../store/types';
import './hv-item-search';

/**
 * The read sheet's view of the items around one item: the container it sits
 * in when that one is checked out, what it holds, and what it is linked to.
 * A part with something in it draws as a section; an empty one is a single
 * text action instead, so a first item can go inside or be linked without
 * a heading over nothing.
 *
 * - **Out**: `open-item` with the item to show; `link` with the item to link;
 *   `put-inside` with the item to move in; `add-inside` for a new item inside.
 *   The host writes, and the next `item` it hands in is the answer.
 */
/** How long a burst of item events waits before the section reloads once. */
const REFRESH_MS = 120;

@customElement('hv-item-relations')
export class HVItemRelations extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    css`
      :host {
        display: block;
      }
      section {
        padding: 4px 18px 12px;
      }
      header {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 36px;
      }
      h3 {
        flex: 1;
        margin: 0;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--hv-text-secondary);
      }
      .text-action {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: none;
        background: none;
        min-height: 44px;
        padding: 0 8px;
        margin-right: -8px;
        color: var(--hv-primary-dark);
        font: 500 13.5px var(--hv-font);
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 1px;
        background: var(--hv-row-divider);
        border-radius: 10px;
        overflow: hidden;
      }
      li > button {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-height: 52px;
        padding: 8px 12px;
        border: none;
        background: var(--hv-surface);
        color: var(--hv-text);
        text-align: left;
        font: 400 13.5px var(--hv-font);
      }
      .text {
        flex: 1;
        min-width: 0;
      }
      .name,
      .path {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .path {
        font-size: 11.5px;
        color: var(--hv-text-secondary);
      }
      /* A check-out's note can be long; the label shrinks and elides rather than push the name out. */
      .qty {
        flex: 0 1 auto;
        min-width: 0;
        max-width: 45%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 13px;
        color: var(--hv-text-secondary);
      }
      .qty.low {
        color: var(--hv-warn);
        font-weight: 500;
      }
      .add-menu {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin: 0 0 8px;
      }
      .add-menu button {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 40px;
        padding: 0 14px;
        border: 1px solid var(--hv-input-border);
        border-radius: var(--hv-radius-chip);
        background: none;
        color: var(--hv-text);
        font: 500 13px var(--hv-font);
      }
      hv-item-search {
        margin-bottom: 8px;
      }
      section.offers {
        padding-top: 0;
      }
      /* In the editor the form's grid is the gutter, and the offer is one line beside the link offer. */
      :host([contentsonly]) section {
        padding: 0;
      }
      :host([contentsonly]) .offer-actions {
        margin-bottom: 0;
      }
      /* The first action's padding sits in the gutter, so its glyph lines up with the headings. */
      .offer-actions {
        display: flex;
        flex-wrap: wrap;
        column-gap: 8px;
        margin: 0 0 4px -8px;
      }
      .offer-actions .text-action {
        margin-right: 0;
      }
      .hint {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0 14px 12px;
        padding: 10px 12px;
        border-radius: 10px;
        background: var(--hv-warn-bg, var(--hv-surface-raised));
        color: var(--hv-text);
        font-size: 13.5px;
      }
      .hint svg {
        color: var(--hv-warn);
        flex: none;
      }
    `,
  ];

  @property({ attribute: false }) item: Item | null = null;
  @property({ attribute: false }) relations: RelationBindings | null = null;
  @property({ attribute: false }) areas: AreaRef[] = [];
  /** Only what the item holds, where a form already lists its links. */
  @property({ type: Boolean, reflect: true }) contentsOnly = false;

  @state() private _related: Item[] = [];
  @state() private _contents: Item[] = [];
  /** The nearest container that is checked out, whose contents went with it. */
  @state() private _outWith: Item | null = null;
  /** Which search is open: linking, or putting an item inside. */
  @state() private _searching: 'link' | 'put' | null = null;
  @state() private _addOpen = false;

  /** What the last load was for; a changed key loads again. */
  private _loadedKey = '';
  /** Each load's number; an answer for an older one is dropped. */
  private _asked = 0;
  private readonly _emit = emitter<'hv-item-relations'>(this);
  private _watching: RelationBindings | null = null;
  private _unwatch: (() => void) | null = null;
  private _refresh: ReturnType<typeof setTimeout> | null = null;

  /**
   * Another item, a link made or lost, or a count that moved. An edit to a
   * displayed item reloads through `_onItemEvent` instead.
   */
  private _keyFor(item: Item): string {
    const containers = (item.container_path ?? []).map((c) => c.id).join(',');
    return `${item.id}|${item.related_ids.join(',')}|${item.content_count}|${containers}`;
  }

  protected override willUpdate(changed: Map<string, unknown>): void {
    const item = this.item;
    if (changed.has('item') && item?.id !== (changed.get('item') as Item | null | undefined)?.id) {
      this._searching = null;
      this._addOpen = false;
    }
    this._watch();
    if (!item || !this.relations) return;
    const key = this._keyFor(item);
    if (key === this._loadedKey) return;
    this._loadedKey = key;
    void this._load(item, this.relations);
  }

  /** Follow the store's item events while there is something to show. */
  private _watch(): void {
    if (this._watching === this.relations) return;
    this._unwatch?.();
    this._watching = this.relations;
    this._unwatch = this.relations?.onItemEvent((id) => this._onItemEvent(id)) ?? null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._watch();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unwatch?.();
    this._unwatch = null;
    this._watching = null;
    if (this._refresh !== null) clearTimeout(this._refresh);
    this._refresh = null;
  }

  /**
   * An edit to anything the section shows (a container's checked-out state or
   * name, a related item's count, a content's name) reloads it. A burst of
   * events asks once.
   */
  private _onItemEvent(id: string | null): void {
    const item = this.item;
    if (!item || !this.relations) return;
    const shown =
      id === null ||
      (item.container_path ?? []).some((c) => c.id === id) ||
      item.related_ids.includes(id) ||
      this._related.some((i) => i.id === id) ||
      this._contents.some((i) => i.id === id);
    if (!shown) return;
    if (this._refresh !== null) clearTimeout(this._refresh);
    this._refresh = setTimeout(() => {
      this._refresh = null;
      if (this.item && this.relations) void this._load(this.item, this.relations);
    }, REFRESH_MS);
  }

  /**
   * `offer` while all the host shows is the one-line offer, so a form can set
   * it beside another and give it the full width once it opens.
   */
  protected override updated(): void {
    const item = this.item;
    this.toggleAttribute(
      'offer',
      !!item &&
        !!this.relations &&
        item.content_count <= 0 &&
        (this.contentsOnly || !item.related_ids.length) &&
        !this._addOpen &&
        this._searching === null &&
        this._outWith === null,
    );
  }

  private async _load(item: Item, relations: RelationBindings): Promise<void> {
    const asked = ++this._asked;
    const [related, contents, outWith] = await Promise.all([
      item.related_ids.length && !this.contentsOnly
        ? relations.related(item.id).catch(() => [])
        : Promise.resolve([]),
      item.content_count > 0 ? relations.contents(item.id).catch(() => []) : Promise.resolve([]),
      this._checkedOutContainer(item, relations),
    ]);
    if (asked !== this._asked) return;
    this._related = related;
    this._contents = contents;
    this._outWith = outWith;
  }

  /** Nearest first: the box the item is in tells the most. */
  private async _checkedOutContainer(item: Item, relations: RelationBindings): Promise<Item | null> {
    for (const ref of [...(item.container_path ?? [])].reverse()) {
      const box = await relations.get(ref.id).catch(() => null);
      if (box?.checked_out) return box;
    }
    return null;
  }

  private _open(itemId: string) {
    this._emit('open-item', { itemId });
  }

  /**
   * A linked item says where it is, which is what a link is for; an item
   * inside is where the box is, so it says what it holds instead.
   */
  private _renderRow(it: Item, kind: 'related' | 'content') {
    const low = isLowStock(it);
    const line =
      kind === 'related'
        ? pathLabel(itemPathParts(it, this.areas))
        : it.content_count > 0
          ? tn('hv.relations.holds', it.content_count)
          : '';
    return html`<li>
      <button type="button" data-testid=${`relation-${kind}`} data-id=${it.id} @click=${() => this._open(it.id)}>
        ${icon(kind === 'related' ? 'link' : 'box', 18)}
        <span class="text">
          <span class="name">${it.name}</span>
          ${line ? html`<span class="path">${line}</span>` : null}
        </span>
        <span class="qty ${low ? 'low' : ''}">${
          it.checked_out
            ? checkedOutText(it, { overdue: false })
            : low
              ? t('hv.relations.left', { count: it.quantity })
              : it.quantity
        }</span>
        ${icon('chevronRight', 16)}
      </button>
    </li>`;
  }

  private _renderSearch(item: Item) {
    const link = this._searching === 'link';
    return html`<hv-item-search
      data-testid=${link ? 'relation-link-search' : 'relation-put-search'}
      .search=${this.relations?.search ?? null}
      .exclude=${new Set(link ? [item.id, ...item.related_ids] : this._contents.map((c) => c.id))}
      .excludeWhere=${link ? null : (candidate: Item) => this._cannotGoInside(candidate, item)}
      .areas=${this.areas}
      placeholder=${t(link ? 'hv.relations.linkSearch' : 'hv.relations.putSearch')}
      @pick=${(e: HvEvent<'hv-item-search', 'pick'>) => {
        e.stopPropagation();
        if (link) this._emit('link', { item: e.detail.item });
        else this._emit('put-inside', { item: e.detail.item });
        this._searching = null;
      }}
    ></hv-item-search>`;
  }

  /** The box itself, anything holding it (a loop), or anything already directly in it. */
  private _cannotGoInside(candidate: Item, box: Item): boolean {
    return candidate.container_id === box.id || isOrInside(box, candidate.id);
  }

  private async _startSearch(kind: 'link' | 'put') {
    this._addOpen = false;
    this._searching = kind;
    await this.updateComplete;
    this.shadowRoot?.querySelector('hv-item-search')?.focus();
  }

  /** A new item inside, or one already in the inventory moved in. */
  private _renderAddMenu() {
    if (!this._addOpen) return null;
    return html`<div class="add-menu">
      <button type="button" data-testid="relation-add-new" @click=${() => this._emit('add-inside')}>
        ${icon('plus', 16)}${t('hv.relations.newInside')}
      </button>
      <button type="button" data-testid="relation-add-existing" @click=${() => void this._startSearch('put')}>
        ${icon('box', 16)}${t('hv.relations.putInside')}
      </button>
    </div>`;
  }

  private _toggleAddMenu() {
    this._addOpen = !this._addOpen;
    this._searching = null;
  }

  /** The relations the item does not use yet, one text action each. */
  private _renderOffers(item: Item) {
    const inside = item.content_count <= 0;
    const link = !this.contentsOnly && !item.related_ids.length;
    if (!inside && !link) return null;
    return html`<section class="offers" data-testid="relation-offers">
      <div class="offer-actions">
        ${
          inside
            ? html`<button
              type="button"
              class="text-action"
              data-testid="relation-offer-inside"
              aria-expanded=${String(this._addOpen)}
              @click=${() => this._toggleAddMenu()}
            >
              ${icon('box', 16)}${t('hv.relations.addInside')}
            </button>`
            : null
        }
        ${
          link
            ? html`<button
              type="button"
              class="text-action"
              data-testid="relation-offer-link"
              @click=${() => void this._startSearch('link')}
            >
              ${icon('link', 16)}${t('hv.relations.linkItem')}
            </button>`
            : null
        }
      </div>
      ${inside ? this._renderAddMenu() : null}
      ${(inside && this._searching === 'put') || (link && this._searching === 'link') ? this._renderSearch(item) : null}
    </section>`;
  }

  private _renderContents(item: Item) {
    if (item.content_count <= 0) return null;
    return html`<section data-testid="relation-contents">
      <header>
        <h3>${t('hv.relations.inside')} · ${item.content_count}</h3>
        <button
          type="button"
          class="text-action"
          data-testid="relation-add"
          aria-expanded=${String(this._addOpen)}
          @click=${() => this._toggleAddMenu()}
        >
          ${icon('plus', 16)}${t('hv.relations.add')}
        </button>
      </header>
      ${this._renderAddMenu()} ${this._searching === 'put' ? this._renderSearch(item) : null}
      <ul>
        ${this._contents.map((it) => this._renderRow(it, 'content'))}
      </ul>
    </section>`;
  }

  private _renderRelated(item: Item) {
    if (!item.related_ids.length) return null;
    return html`<section data-testid="relation-related-section">
      <header>
        <h3>${t('hv.relations.related')}</h3>
        <button type="button" class="text-action" data-testid="relation-link" @click=${() => void this._startSearch('link')}>
          ${icon('plus', 16)}${t('hv.relations.link')}
        </button>
      </header>
      ${this._searching === 'link' ? this._renderSearch(item) : null}
      <ul>
        ${this._related.map((it) => this._renderRow(it, 'related'))}
      </ul>
    </section>`;
  }

  override render() {
    const item = this.item;
    if (!item || !this.relations) return null;
    const out = this._outWith;
    return html`
      ${
        out
          ? html`<p class="hint" data-testid="relation-out-with">
            ${icon('alert', 18)}${
              out.checkout_note
                ? t('hv.relations.outWithNote', { name: out.name, note: out.checkout_note })
                : t('hv.relations.outWith', { name: out.name })
            }
          </p>`
          : null
      }
      ${this._renderContents(item)} ${this.contentsOnly ? null : this._renderRelated(item)}
      ${this._renderOffers(item)}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-item-relations': HVItemRelations;
  }
}
