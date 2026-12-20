import type { TranslationKey } from './en';
import { FALLBACK_LANGUAGE, resolveTag } from './resolve';

/**
 * The placeholder text once the runtime fails to load. The build copies every `hv.loader.` key into
 * `__HV_LOADER_COPY__` (`vite.config.ts`) so the core chunk imports no dictionary.
 */
export type LoaderKey = Extract<TranslationKey, `hv.loader.${string}`>;

/** Per language tag, the loader strings its dictionary carries. */
type LoaderCopy = Readonly<Record<string, Partial<Record<LoaderKey, string>>>>;

declare const __HV_LOADER_COPY__: LoaderCopy;

/** One loader string in the language `tag` resolves to, falling back to English. */
export function loaderText(key: LoaderKey, tag: string | null | undefined): string {
  const copy = __HV_LOADER_COPY__;
  return copy[resolveTag(tag, copy)]?.[key] ?? copy[FALLBACK_LANGUAGE]?.[key] ?? key;
}
