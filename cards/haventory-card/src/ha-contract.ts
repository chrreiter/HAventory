/**
 * Everything this card asks of Home Assistant, in one file; when an upgrade breaks the card, look here.
 *
 * | what | why it is safe to depend on |
 * | --- | --- |
 * | `hass.callWS` | the frontend's own command channel |
 * | `hass.language` | the profile language, read once to pick a dictionary |
 * | `hass.connection.subscribeMessage` | the same channel's subscription half |
 * | `hass.fetchWithAuth` | the only way to POST bytes to core's `/api/file_upload` |
 * | `hass.localize` | one key, HA's sidebar toggle name, for the panel placeholder |
 * | `window.customCards` | how every custom card advertises itself |
 * | `window.externalAppV2` | the Android app's bridge; without it a download goes the browser's way |
 * | `setConfig` / the `hass` setter | the Lovelace card lifecycle |
 * | the theme variables below | each read with a fallback |
 *
 * **The card renders no `ha-*` element.** They are lazily registered, unpublished and unversioned, and absent
 * in jsdom, so a card using one breaks after an upgrade while tests stay green. Icons are inlined in `ui/icons`
 * and `ui/brand-icon` for the same reason. `ha-contract.test.ts` enforces this.
 */

import type { AnyEventPayload, Unsubscribe } from './store/types';

export type { Unsubscribe };

/** The part of `hass` this card uses, typed structurally since HA publishes no package. */
export interface HassLike {
  /** Resolves to the `result` part of the answer. */
  callWS<T>(msg: Record<string, unknown>): Promise<T>;
  /** A BCP-47 tag; absent before the profile loads, which resolves to English. */
  language?: string;
  /** Compared by identity: HA hands a new object when the theme or dark mode changes. */
  themes?: unknown;
  selectedTheme?: unknown;
  /** `fetch` with the user's auth header, for POSTing attachment bytes. */
  fetchWithAuth?(path: string, init?: RequestInit): Promise<Response>;
  /** HA's catalog in the user's language; a new function when translations change, so compared by identity. */
  localize?(key: string): string;
  connection: {
    /**
     * Delivers the inner `event` of the `{id, type:'event', event}` frame (checked by
     * `e2e/live-updates.smoke.mjs`).
     */
    subscribeMessage(
      cb: (event: AnyEventPayload) => void,
      msg: Record<string, unknown>,
    ): Unsubscribe | Promise<Unsubscribe>;
    /** `disconnected` fires when the socket closes; `ready` once HA has re-issued the held subscriptions. */
    addEventListener?(event: 'ready' | 'disconnected', cb: () => void): void;
    removeEventListener?(event: 'ready' | 'disconnected', cb: () => void): void;
  };
}

/** Send one command over Home Assistant's WebSocket and take its `result`. */
export function callWS<T>(hass: HassLike, msg: Record<string, unknown>): Promise<T> {
  return hass.callWS<T>(msg);
}

/** Open one subscription; HA answers with the unsubscribe function or a promise of one. */
export function subscribeMessage(
  hass: HassLike,
  cb: (event: AnyEventPayload) => void,
  msg: Record<string, unknown>,
): Unsubscribe | Promise<Unsubscribe> {
  return hass.connection.subscribeMessage(cb, msg);
}

/** HA's accessible name for its sidebar toggle, or `undefined`; drawn before the card's catalogs load. */
export function sidebarToggleLabel(hass: HassLike | undefined): string | undefined {
  return hass?.localize?.('ui.sidebar.sidebar_toggle') || undefined;
}

/** One entry in Home Assistant's card picker. */
export interface CustomCardMeta {
  type: string;
  name: string;
  description: string;
  preview?: boolean;
  /** The picker entry's "documentation" link. */
  documentationURL?: string;
}

declare global {
  interface Window {
    customCards?: CustomCardMeta[];
    externalAppV2?: { postMessage(message: string): void };
  }
}

/** Advertise a card to HA's picker, once, since the bundle can be evaluated twice on a page. */
export function registerCustomCard(meta: CustomCardMeta): void {
  if (typeof window === 'undefined') return;
  window.customCards = window.customCards || [];
  if (window.customCards.some((c) => c?.type === meta.type)) return;
  window.customCards.push(meta);
}

/**
 * Save a file through HA's Android app, or return `false` where there is none. The app ignores a link's
 * `download` name, but every version with this bridge takes the name in `handleBlob`.
 */
export function saveThroughAndroidApp(blob: Blob, filename: string): boolean {
  const app = window.externalAppV2;
  if (!app) return false;
  const reader = new FileReader();
  reader.onload = () => {
    const payload = { type: 'handleBlob', data: reader.result, filename };
    app.postMessage(JSON.stringify({ type: 'externalBus', payload }));
  };
  reader.readAsDataURL(blob);
  return true;
}

/**
 * The HA theme variables the card binds, each with a fallback. `ha-contract.test.ts` fails on any other
 * non-`--hv-*` `var(--…)`.
 */
export const HA_THEME_VARS = [
  // Surfaces, text, lines and the accent, bound in `ui/tokens`.
  '--card-background-color',
  '--ha-card-background',
  '--primary-background-color',
  '--primary-text-color',
  '--secondary-text-color',
  '--text-primary-color',
  '--divider-color',
  '--primary-color',
  '--error-color',
  '--input-fill-color',
  // Shape and type, so the card sits in a theme's own card geometry.
  '--ha-card-border-radius',
  '--ha-card-font-family',
  '--paper-font-body1_-_font-family',
  // The card's and the panel's own body type.
  '--mdc-typography-body2-font-size',
  '--mdc-typography-body2-line-height',
  // The insets HA publishes on its root, which its Android app feeds from the
  // system bars where the WebView's own env() reports nothing.
  '--safe-area-inset-top',
  '--safe-area-inset-bottom',
] as const;

/** The surface variables, most specific first: `--hv-surface` binds them and `ui/theme` reads them back. */
export const SURFACE_VARS = [
  '--card-background-color',
  '--ha-card-background',
  '--primary-background-color',
] as const;
