import { t } from '../i18n';
import { includesText, normalizeTag, normalizeTags, sameList, splitTags } from '../utils/text';
import { emitter } from '../events';
import { LitElement, css, html } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { tokens, base } from '../ui/tokens';
import { chip, tagLabel } from '../ui/chip';
import { icon, ICON_SIZE } from '../ui/icons';
import { AfterPress } from '../ui/after-press';

/**
 * Tag editor: removable chips plus an "Add tag…" input with suggestions, normalized on commit as the backend
 * stores them.
 */
@customElement('hv-chip-input')
export class HVChipInput extends LitElement {
  static override styles = [
    tokens,
    base,
    chip,
    css`
      :host {
        display: block;
      }
      .field {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        width: 100%;
      }
      .chip svg {
        opacity: 0.75;
      }
      /* A 24px hit area (WCAG 2.5.8), not 44px, which would reach into the
         neighbouring chip and remove the wrong tag. */
      .chip-remove {
        position: relative;
        width: 14px;
        height: 14px;
        color: inherit;
      }
      .chip-remove::after {
        content: '';
        position: absolute;
        inset: -5px;
      }
      .field input {
        min-width: 90px;
        min-height: var(--hv-tap-min, auto);
      }
      .suggestions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 5px;
        font-size: var(--hv-font-caption);
        color: var(--hv-text-tertiary);
      }
      .suggestion {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: var(--hv-tap-min, auto);
        /* A three-letter tag is otherwise a 23px-wide target. */
        min-width: var(--hv-tap-min, auto);
        border: none;
        background: none;
        padding: 0 6px;
        font: inherit;
        color: var(--hv-primary-dark);
      }
    `,
  ];

  @property({ attribute: false }) values: string[] = [];
  @property({ attribute: false }) suggestions: string[] = [];
  @property({ type: String }) placeholder = t('hv.chipInput.placeholder');

  @state() private _draft = '';

  @query('input') private _input!: HTMLInputElement | null;

  override focus(): void {
    this._input?.focus();
  }

  private readonly _send = emitter<'hv-chip-input'>(this);

  private _emit(values: string[]) {
    this._send('change', { values });
  }

  private _add(tags: readonly string[]) {
    const next = normalizeTags([...this.values, ...tags]);
    this._draft = '';
    if (!sameList(next, this.values)) this._emit(next);
  }

  private _addDraft = () => this._add(splitTags(this._draft));
  private readonly _left = new AfterPress(this, this._addDraft);

  private _remove(tag: string) {
    this._emit(this.values.filter((t) => t !== tag));
  }

  private get _visibleSuggestions(): string[] {
    const typed = splitTags(this._draft)[0] ?? '';
    return this.suggestions
      .filter((s) => !this.values.includes(normalizeTag(s)))
      .filter((s) => includesText(s, typed))
      .slice(0, 3);
  }

  override render() {
    const suggestions = this._visibleSuggestions;
    return html`
      <div class="hv-field field" data-testid="chip-field">
        ${this.values.map(
          (tag) => html`<span class="hv-chip tag chip" data-testid="chip" data-value=${tag}>
            ${tagLabel(tag)}
            <button
              class="hv-icon-button chip-remove"
              data-testid="chip-remove"
              data-value=${tag}
              aria-label=${t('hv.action.removeTag', { tag })}
              @click=${() => this._remove(tag)}
            >
              ${icon('close', ICON_SIZE.remove)}
            </button>
          </span>`,
        )}
        <input
          type="text"
          data-testid="chip-input"
          autocapitalize="none"
          placeholder=${this.placeholder}
          .value=${this._draft}
          @input=${(e: Event) => {
            this._draft = (e.target as HTMLInputElement).value;
          }}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
              e.preventDefault();
              this._addDraft();
            } else if (e.key === 'Backspace' && !this._draft) {
              const last = this.values[this.values.length - 1];
              if (last === undefined) return;
              e.preventDefault();
              this._remove(last);
            }
          }}
          @blur=${this._left.blur}
        />
      </div>
      ${
        suggestions.length
          ? html`<div class="suggestions" data-testid="chip-suggestions">
            ${suggestions.map(
              (s) => html`<button
                class="suggestion"
                data-testid="chip-suggestion"
                data-value=${s}
                @mousedown=${(e: Event) => e.preventDefault()}
                @click=${() => this._add([s])}
              >
                ${s}
              </button>`,
            )}
          </div>`
          : null
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'hv-chip-input': HVChipInput;
  }
}
