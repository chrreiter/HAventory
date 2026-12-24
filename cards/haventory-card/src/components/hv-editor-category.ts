import { t } from '../i18n';
import { includesText, sameText } from '../utils/text';
import { LitElement, css, html } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { emitter } from '../events';
import { tokens, base } from '../ui/tokens';
import { editorFields } from '../ui/editor-fields';
import { selectChevron } from '../ui/select';
import { pickerChrome } from '../ui/picker';
import { browseRow, renderCheckLead } from '../ui/browse-row';
import { AfterPress } from '../ui/after-press';
import { icon } from '../ui/icons';

/** The holder `aria-controls` names, so it can point at it while closed. */
const CATEGORY_LIST_ID = 'editor-category-list';
/** The category label names the listbox, which has no text of its own, and the combobox with it. */
const CATEGORY_LABEL_ID = 'editor-category-label';

/**
 * The category field of the editor and the bulk bar: free text with a listbox of existing categories and, at its
 * foot, the new one being typed. Owns open state and the cursor; the value comes back as `.value` after `change`.
 *
 * The label lives here because `<label for>` cannot cross shadow roots.
 */
@customElement('hv-editor-category')
export class HVEditorCategory extends LitElement {
  static override styles = [
    tokens,
    base,
    editorFields,
    browseRow,
    pickerChrome,
    css`
      /* The toggle is the hit area over the glyph .hv-select draws; only the target size is set here. */
      .combo-arrow {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: var(--hv-tap-min, 28px);
        height: var(--hv-tap-min, 28px);
        border: none;
        border-radius: 50%;
        background: none;
        padding: 0;
        pointer-events: auto;
      }
      .combo-arrow:hover {
        background: var(--hv-hover-overlay);
      }
      :host([mobile]) .combo-arrow {
        width: var(--hv-tap-min, 32px);
        height: var(--hv-tap-min, 32px);
      }
      /* The keyboard's cursor in the list; focus stays in the box. */
      .hv-browse-row.active {
        box-shadow: inset 0 0 0 1px var(--hv-primary);
      }
      /* Only the categories scroll; the new one stays in view below them. */
      .hv-holder:not([hidden]) {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        padding: 0;
      }
      .options {
        overflow: auto;
        padding: 4px 0;
      }
      .new-category {
        flex: none;
      }
      .options + .new-category {
        border-top: 1px solid var(--hv-row-divider);
      }
      /* Its text wraps: the field is one narrow column of the wide form. */
      .new-category .hv-browse-row-label {
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .new-category .hint {
        color: var(--hv-text-secondary);
        cursor: text;
      }
    `,
  ];

  /** What the field holds, as the editor's form model has it. */
  @property({ type: String }) value = '';
  /** The categories already in use, offered in the list. */
  @property({ attribute: false }) suggestions: string[] = [];
  /** The field's label and placeholder, where the host asks for more than the item's category. */
  @property({ type: String }) label = '';
  @property({ type: String }) placeholder = '';
  @property({ type: Boolean, reflect: true }) mobile = false;

  @state() private _open = false;
  /** Opened from the arrow: list everything, ignoring what is already typed. */
  @state() private _showAll = false;
  /** Keyboard cursor into the visible options; -1 = nothing active. */
  @state() private _index = -1;

  @query('input') private _input!: HTMLInputElement | null;

  private readonly _emit = emitter<'hv-editor-category'>(this);
  private readonly _left = new AfterPress(this, () => this.close());

  override focus(): void {
    this._input?.focus();
  }

  /** Whether the list is showing, for the editor deciding what Escape takes back. */
  get open(): boolean {
    return this._open;
  }

  close(): void {
    this._open = false;
    this._showAll = false;
    this._index = -1;
  }

  /** Focus stays in the box, so the browser does not scroll to the cursor's row by itself. */
  protected override updated(changed: PropertyValues): void {
    if (!changed.has('_index') || this._index < 0) return;
    this.renderRoot.querySelector('.hv-browse-row.active')?.scrollIntoView?.({ block: 'nearest' });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.close();
  }

  /** What the dropdown shows: typing narrows it, the arrow and focus show all. */
  private get _options(): string[] {
    const query = this.value.trim();
    if (this._showAll || !query) return this.suggestions;
    return this.suggestions.filter((c) => includesText(c, query));
  }

  /** The typed name when no category has it yet, else ''. */
  private get _newName(): string {
    const typed = this.value.trim();
    return this.suggestions.some((c) => sameText(c, typed)) ? '' : typed;
  }

  private _openList(showAll: boolean) {
    this._showAll = showAll;
    this._open = true;
    this._index = -1;
  }

  private _choose(value: string) {
    this._emit('change', { category: value });
    this.close();
  }

  private _onKeydown(e: KeyboardEvent) {
    const newName = this._newName;
    const options = newName ? [...this._options, newName] : this._options;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!this._open) {
          this._openList(false);
          this._index = options.length ? 0 : -1;
          return;
        }
        if (!options.length) return;
        const step = e.key === 'ArrowDown' ? 1 : -1;
        this._index = (this._index + step + options.length) % options.length;
        break;
      }
      case 'Enter':
        if (this._open) {
          const chosen = options[this._index];
          if (!chosen) break;
          e.preventDefault();
          e.stopPropagation();
          this._choose(chosen);
        }
        break;
      case 'Escape':
        // Dismiss the list only — the editor's own Escape would discard the edit.
        // Not `onEscape`: with the list closed the key must reach the editor.
        if (this._open) {
          e.preventDefault();
          e.stopPropagation();
          this.close();
        }
        break;
      case 'Tab':
        this.close();
        break;
    }
  }

  private _renderOption(
    value: string,
    index: number,
    row: { lead: TemplateResult; label: string; selected: boolean; testid: string },
  ) {
    return html`<button
      class="hv-browse-row ${index === this._index ? 'active' : ''} ${row.selected ? 'selected' : ''}"
      id=${`editor-category-option-${index}`}
      role="option"
      aria-selected=${String(row.selected)}
      data-testid=${row.testid}
      data-value=${value}
      @mousedown=${(e: Event) => e.preventDefault()}
      @click=${() => this._choose(value)}
    >
      ${row.lead}
      <span class="hv-browse-row-label">${row.label}</span>
    </button>`;
  }

  /** The list's foot: the typed name as a new category, or the hint that typing one makes it. */
  private _renderNew(index: number) {
    const name = this._newName;
    const lead = html`<span class="hv-browse-row-lead">${icon('plus', 15)}</span>`;
    return html`<div class="new-category" role="presentation">
      ${
        name
          ? this._renderOption(name, index, {
              lead,
              label: t('hv.editor.newCategory', { name }),
              selected: false,
              testid: 'editor-category-new',
            })
          : html`<label
              class="hv-browse-row hint"
              for="editor-category"
              data-testid="editor-category-hint"
              @mousedown=${(e: Event) => e.preventDefault()}
            >
              ${lead}
              <span class="hv-browse-row-label">${t('hv.editor.newCategoryHint')}</span>
            </label>`
      }
    </div>`;
  }

  override render() {
    const typed = this.value.trim();
    const options = this._options;
    return html`
      <label class="hv-label" id=${CATEGORY_LABEL_ID} for="editor-category"
        >${this.label || t('hv.field.category')}</label
      >
      <div class="hv-select">
        <input
          id="editor-category"
          class="hv-input"
          data-testid="editor-category"
          role="combobox"
          aria-labelledby=${CATEGORY_LABEL_ID}
          autocomplete="off"
          placeholder=${this.placeholder || t('hv.editor.categoryPlaceholder')}
          aria-autocomplete="list"
          aria-expanded=${String(this._open)}
          aria-controls=${CATEGORY_LIST_ID}
          aria-activedescendant=${this._open && this._index >= 0 ? `editor-category-option-${this._index}` : ''}
          .value=${this.value}
          @focus=${() => this._openList(true)}
          @input=${(e: Event) => {
            this._emit('change', { category: (e.target as HTMLInputElement).value });
            this._openList(false);
          }}
          @keydown=${this._onKeydown}
          @blur=${this._left.blur}
        />
        ${
          this.suggestions.length
            ? selectChevron(html`<button
              class="combo-arrow"
              data-testid="editor-category-toggle"
              tabindex="-1"
              aria-label=${t('hv.editor.showAllCategories')}
              title=${t('hv.editor.showAllCategories')}
              @mousedown=${(e: Event) => e.preventDefault()}
              @click=${() => {
                // Only a second click on the *full* list closes it — pressing the
                // arrow while a typed filter is showing means "show me the rest".
                if (this._open && this._showAll) this.close();
                else this._openList(true);
              }}
            ></button>`)
            : null
        }
      </div>
      <div
        class="hv-holder"
        role="listbox"
        id=${CATEGORY_LIST_ID}
        aria-labelledby=${CATEGORY_LABEL_ID}
        data-testid="editor-category-list"
        ?hidden=${!this._open}
      >
        ${
          this._open
            ? html`${
                options.length
                  ? html`<div class="options" role="presentation">
                    ${options.map((c, i) =>
                      this._renderOption(c, i, {
                        lead: renderCheckLead(sameText(c, typed)),
                        label: c,
                        selected: sameText(c, typed),
                        testid: 'editor-category-option',
                      }),
                    )}
                  </div>`
                  : null
              }${this._renderNew(options.length)}`
            : null
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-editor-category': HVEditorCategory;
  }
}
