import { t } from '../i18n';
import { Coalesced } from '../store/scheduling';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { icon } from '../ui/icons';
import { itemPathParts, pathLabel } from '../ui/location-path';
import { emitter } from '../events';
import type { HvEvent } from '../events';
import type { AreaRef, Item } from '../store/types';
import { onEnter } from '../ui/keyboard';

/** Long enough that typing a word asks once, short enough that the list keeps up. */
const SEARCH_DEBOUNCE_MS = 200;

/** Finds items for a picker; the host's store answers it. */
export type ItemSearch = (q: string) => Promise<Item[]>;

/**
 * A search field with its matches listed under it, each with the item's path,
 * so two items of one name are told apart. Picking one sends `pick`; the field
 * stays open for the next, and the host closes it when one pick is enough.
 *
 * Items `exclude` names are left out rather than shown disabled: an item the
 * backend would refuse is never offered.
 */
@customElement('hv-item-search')
export class HVItemSearch extends LitElement {
  static override styles = [
    tokens,
    base,
    editorFields,
    css`
      :host {
        display: block;
      }
      ul {
        list-style: none;
        margin: 6px 0 0;
        padding: 0;
        display: grid;
        gap: 1px;
        background: var(--hv-row-divider);
        border-radius: var(--hv-radius-box);
        overflow: hidden;
      }
      li > button {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-height: 44px;
        padding: 6px 12px;
        border: none;
        background: var(--hv-surface);
        color: var(--hv-text);
        text-align: left;
        font: 400 var(--hv-font-body) var(--hv-font);
      }
      li > button:hover,
      li > button:focus-visible {
        background: var(--hv-hover-overlay);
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
        font-size: var(--hv-font-caption);
        color: var(--hv-text-secondary);
      }
      .note {
        margin: 6px 2px 0;
        font-size: var(--hv-font-meta);
        color: var(--hv-text-tertiary);
      }
    `,
  ];

  @property({ attribute: false }) search: ItemSearch | null = null;
  /** Ids never offered: the item being edited, what it holds, what it already links to. */
  @property({ attribute: false }) exclude: ReadonlySet<string> = new Set();
  /** Items to leave out by their own state, such as anything inside the item being edited. */
  @property({ attribute: false }) excludeWhere: ((item: Item) => boolean) | null = null;
  @property({ attribute: false }) areas: AreaRef[] = [];
  @property({ type: String }) placeholder = '';
  /** The field's accessible name, when no visible label names it. */
  @property({ type: String }) label = '';
  @property({ type: Boolean, reflect: true }) mobile = false;

  @state() private _query = '';
  @state() private _matches: Item[] = [];
  @state() private _searching = false;

  @query('input') private _input!: HTMLInputElement | null;

  private readonly _delay = new Coalesced();
  /** Each search's number; an answer for an older one is dropped. */
  private _asked = 0;
  private readonly _emit = emitter<'hv-item-search'>(this);

  override focus(): void {
    this._input?.focus();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._delay.cancel();
  }

  private _onInput = (e: Event) => {
    this._query = (e.target as HTMLInputElement).value;
    this._delay.schedule(SEARCH_DEBOUNCE_MS, () => void this._run());
  };

  /** Ask for the current query now; a test seam as well as the debounce's end. */
  async run(): Promise<void> {
    this._delay.cancel();
    await this._run();
  }

  private async _run(): Promise<void> {
    const asked = ++this._asked;
    const q = this._query.trim();
    if (!q || !this.search) {
      this._matches = [];
      this._searching = false;
      return;
    }
    this._searching = true;
    try {
      const found = await this.search(q);
      if (asked === this._asked) this._matches = found;
    } catch {
      if (asked === this._asked) this._matches = [];
    } finally {
      if (asked === this._asked) this._searching = false;
    }
  }

  private get _offered(): Item[] {
    return this._matches.filter((it) => !this.exclude.has(it.id) && !this.excludeWhere?.(it));
  }

  /** The query is cleared so the picked item's own exclusion does not leave a no-match line. */
  private _pick(item: Item) {
    this._delay.cancel();
    this._asked++;
    this._query = '';
    this._matches = [];
    this._searching = false;
    this._emit('pick', { item });
  }

  override render() {
    const offered = this._offered;
    const q = this._query.trim();
    return html`
      <input
        class="hv-input"
        type="search"
        data-testid="item-search-input"
        autocomplete="off"
        .value=${this._query}
        placeholder=${this.placeholder}
        aria-label=${this.label || this.placeholder}
        @input=${this._onInput}
        @keydown=${onEnter(() => {
          const first = offered[0];
          if (first) this._pick(first);
        })}
      />
      ${
        offered.length
          ? html`<ul data-testid="item-search-results" aria-label=${t('hv.relations.matches')}>
            ${offered.map((it) => {
              const path = pathLabel(itemPathParts(it, this.areas));
              return html`<li>
                <button type="button" data-testid="item-search-result" data-id=${it.id} @click=${() => this._pick(it)}>
                  ${icon('box', 18)}
                  <span class="text">
                    <span class="name">${it.name}</span>
                    ${path ? html`<span class="path">${path}</span>` : null}
                  </span>
                </button>
              </li>`;
            })}
          </ul>`
          : q && !this._searching
            ? html`<p class="note" data-testid="item-search-empty">${t('hv.relations.noMatches')}</p>`
            : null
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-item-search': HVItemSearch;
  }
}

export interface ItemPickerOptions {
  testid: string;
  search: ItemSearch | null;
  exclude: ReadonlySet<string>;
  excludeWhere?: ((item: Item) => boolean) | null;
  areas: AreaRef[];
  placeholder: string;
  mobile?: boolean;
  onPick: (item: Item) => void;
}

/**
 * An `hv-item-search` wired as an inline picker. The pick is stopped here, so
 * a form or sheet around the picker never reads it as its own event.
 */
export function itemPicker(opts: ItemPickerOptions) {
  return html`<hv-item-search
    data-testid=${opts.testid}
    .search=${opts.search}
    .exclude=${opts.exclude}
    .excludeWhere=${opts.excludeWhere ?? null}
    .areas=${opts.areas}
    ?mobile=${opts.mobile ?? false}
    placeholder=${opts.placeholder}
    @pick=${(e: HvEvent<'hv-item-search', 'pick'>) => {
      e.stopPropagation();
      opts.onPick(e.detail.item);
    }}
  ></hv-item-search>`;
}

/** Put the caret in the picker `host` just drew, once its render has landed. */
export async function focusItemPicker(host: LitElement): Promise<void> {
  await host.updateComplete;
  host.renderRoot.querySelector<HVItemSearch>('hv-item-search')?.focus();
}
