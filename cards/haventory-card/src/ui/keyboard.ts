/**
 * The save shortcut's printed hint: ⌘ only where a Command key is positively identified; the binding accepts
 * either modifier.
 */

import { t } from '../i18n';

/** The slice of `navigator` this needs, so tests can pass a plain object. */
export interface KeyboardPlatform {
  /** Chromium's replacement for the frozen `navigator.platform`. */
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/** macOS, and the iPhone/iPad values older Safaris report. */
const APPLE = /^(mac|iphone|ipad|ipod)/i;

/** True only when the platform is known to be Apple's (iPadOS reports `MacIntel`). */
export function hasCommandKey(nav: KeyboardPlatform = navigator): boolean {
  const reported = nav.userAgentData?.platform ?? nav.platform;
  if (reported) return APPLE.test(reported);
  return /\b(Macintosh|Mac OS X|iPhone|iPad|iPod)\b/.test(nav.userAgent ?? '');
}

/** Close on Escape and stop the key, so one Escape dismisses one thing. Returns whether it handled the key. */
export function onEscape(close: () => void): (e: KeyboardEvent) => boolean {
  return (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return false;
    e.preventDefault();
    e.stopPropagation();
    close();
    return true;
  };
}

/**
 * Submit a one-line field on Enter without the enclosing form submitting; the key still bubbles to the save
 * chord.
 */
export function onEnter(submit: () => void): (e: KeyboardEvent) => boolean {
  return (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return false;
    e.preventDefault();
    submit();
    return true;
  };
}

/** How to write "save" as a chord: `⌘↵` on a Mac, `Ctrl+Enter` everywhere else. */
export function saveShortcutLabel(nav: KeyboardPlatform = navigator): string {
  return hasCommandKey(nav) ? '⌘↵' : t('hv.shortcut.ctrlEnter');
}
