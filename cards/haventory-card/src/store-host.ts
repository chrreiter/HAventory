import { LitElement, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { loadRuntime, loadedRuntime } from './runtime-loader';
import type { Runtime } from './runtime-loader';
import type { Store } from './store/store';
import { renderLoadFailure } from './ui/load-failure';
import { resolveColorScheme } from './ui/theme';
import type { HassLike } from './store/types';

/** HA builds a new `themes` object, or a new `selectedTheme`, when the theme or dark mode changes. */
function themeChanged(prev: HassLike | undefined, next: HassLike | undefined): boolean {
  return prev?.themes !== next?.themes || prev?.selectedTheme !== next?.selectedTheme;
}

/**
 * What the card and panel share: one `Store` from the given `hass`, alive while connected, with the language
 * set and the theme published.
 *
 * This class is eager; the store, catalogs and elements are in the lazy runtime. Until it loads, the host draws
 * a placeholder whose only text comes from `i18n/loader-copy`.
 */
export abstract class StoreHostElement extends LitElement {
  protected store?: Store;
  private _storeUnsub?: () => void;
  private _hass?: HassLike;
  private _schemeFrame?: number;
  /** Set once `runtimeReady` has run, which is what `renderReady` relies on. */
  private _ready = false;
  /** Set when the runtime's import failed while this host waited for it. */
  private _loadFailed = false;

  get hass(): HassLike | undefined {
    return this._hass;
  }

  /**
   * HA assigns a fresh `hass` on every state change, so only redo style work when the theme moved, and redraw
   * the placeholder only on a catalog or language change.
   */
  set hass(h: HassLike | undefined) {
    const prev = this._hass;
    this._hass = h;
    const rt = loadedRuntime();
    if (rt) {
      // Ahead of the store, so the first render is already in the user's language.
      if (rt.setLanguage(h?.language)) this.requestUpdate();
      if (h && !this.store) this._openStore(rt, h);
    } else if (prev?.localize !== h?.localize || prev?.language !== h?.language) {
      this.requestUpdate();
    }
    if (themeChanged(prev, h)) this._scheduleColorScheme();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    const rt = loadedRuntime();
    // HA re-attaches this element without handing it `hass` again.
    if (rt) this._onRuntime(rt);
    else this._awaitRuntime();
    this._syncColorScheme();
  }

  /** A failed import is retried on every connect (HA detaches and re-attaches on navigation). */
  private _awaitRuntime(): void {
    if (this._loadFailed) {
      this._loadFailed = false;
      this.requestUpdate();
    }
    void loadRuntime().then(
      (loaded) => this._onRuntime(loaded),
      () => this._onRuntimeFailed(),
    );
  }

  private _onRuntimeFailed(): void {
    if (!this.isConnected || this._ready) return;
    this._loadFailed = true;
    this.requestUpdate();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._storeUnsub?.();
    this._storeUnsub = undefined;
    // The store's subscriptions live on HA's connection, which outlives the element.
    this.store?.dispose();
    this.store = undefined;
    if (this._schemeFrame !== undefined) cancelAnimationFrame(this._schemeFrame);
    this._schemeFrame = undefined;
  }

  /**
   * What the host draws once the runtime is defined; a different template, so the swap replaces the tree
   * without an empty frame.
   */
  protected abstract renderReady(): unknown;

  /**
   * What the host draws until then: no `hv-*` element and no catalog text, except `renderPlaceholderBody`'s
   * failure line.
   */
  protected abstract renderPlaceholder(): unknown;

  protected override render(): unknown {
    return this._ready ? this.renderReady() : this.renderPlaceholder();
  }

  /**
   * The placeholder body: busy while loading, or the failure line and a reload button. Hosts size
   * `.placeholder-body` and add `loadFailureStyles`.
   */
  protected renderPlaceholderBody(): TemplateResult {
    const failed = this._loadFailed;
    return html`<div class="placeholder-body" aria-busy=${failed ? 'false' : 'true'}>
      ${failed ? renderLoadFailure(this._hass?.language, () => this.reloadPage()) : nothing}
    </div>`;
  }

  /** A new page load is what pairs the entry with chunks the server still has. */
  protected reloadPage(): void {
    window.location.reload();
  }

  /** `:host([loading])` is how a host's styles size its placeholder. */
  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    super.willUpdate(changed);
    this.toggleAttribute('loading', !this._ready);
  }

  /** A host's own setup that needs the runtime; runs once, before `renderReady`. */
  protected runtimeReady?(rt: Runtime): void;

  private _onRuntime(rt: Runtime): void {
    if (!this.isConnected) return;
    if (!this._ready) this.runtimeReady?.(rt);
    this._ready = true;
    rt.setLanguage(this._hass?.language);
    if (this._hass && !this.store) this._openStore(rt, this._hass);
    this.requestUpdate();
  }

  private _openStore(rt: Runtime, h: HassLike): void {
    const store = new rt.Store(h);
    this.store = store;
    this._storeUnsub = store.state.onChange(() => this.requestUpdate());
    void store.init().catch(() => undefined);
    // `store` is a plain field, so its arrival needs a render of its own.
    this.requestUpdate();
  }

  protected override firstUpdated(): void {
    this._syncColorScheme();
  }

  /** HA applies theme variables after handing down `hass`, so read a frame later; bursts share one read. */
  private _scheduleColorScheme(): void {
    if (this._schemeFrame !== undefined || !this.isConnected) return;
    this._schemeFrame = requestAnimationFrame(() => {
      this._schemeFrame = undefined;
      this._syncColorScheme();
    });
  }

  /**
   * Publish the HA theme as inherited `color-scheme` for `light-dark()` and native controls; the OS preference
   * applies until then.
   */
  private _syncColorScheme(): void {
    if (!this.isConnected) return;
    const scheme = resolveColorScheme(getComputedStyle(this));
    if (scheme) this.style.colorScheme = scheme;
  }
}
