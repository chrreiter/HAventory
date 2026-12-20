/**
 * Words for a backend refusal: the English `message`, or the `hv.serverError.*` sentence for its
 * `translation_key`.
 */

import { en } from '../i18n/en';
import { t } from '../i18n';
import type { TranslationKey, TranslationParams } from '../i18n';

/** The integration's own domain; another one's key is not this catalog's to read. */
const SERVER_ERROR_DOMAIN = 'haventory';

/**
 * What a rejected call says in the current language: the catalog sentence for a known key, else the server's
 * `message`, else `fallback`.
 */
export function serverErrorText(err: unknown, fallback: string): string {
  const e = err as
    | {
        message?: unknown;
        translation_domain?: unknown;
        translation_key?: unknown;
        translation_placeholders?: unknown;
      }
    | null
    | undefined;
  const raw = e?.translation_key;
  const domain = e?.translation_domain;
  if (typeof raw === 'string' && (domain === undefined || domain === SERVER_ERROR_DOMAIN)) {
    const key = `hv.serverError.${raw}`;
    if (key in en) {
      const placeholders = e?.translation_placeholders;
      const params =
        placeholders && typeof placeholders === 'object' ? (placeholders as TranslationParams) : {};
      return t(key as TranslationKey, params);
    }
  }
  const message = e?.message;
  return typeof message === 'string' && message ? message : fallback;
}

/** The failed request's own refusal, or the card's fallback sentence by key. */
export function errorText(err: unknown, fallback: TranslationKey, params?: Record<string, string>): string {
  return serverErrorText(err, t(fallback, params));
}
