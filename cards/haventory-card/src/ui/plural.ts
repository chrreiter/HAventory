/** Count strings, one pair per noun; a count inside a sentence gets a whole-sentence key. */

import { tn } from '../i18n';
import type { PluralKey } from '../i18n';

/** Every noun the card counts, read off the `hv.count.*` keys. */
export type CountNoun = {
  [K in PluralKey]: K extends `hv.count.${infer Noun}` ? Noun : never;
}[PluralKey];

/** The count and its noun: `counted(1, 'item')` → "1 item". */
export function counted(count: number, noun: CountNoun): string {
  return tn(`hv.count.${noun}`, count);
}

/**
 * The "showing N of M" line. `total` is null until priced; a total behind the loaded rows counts only the rows.
 */
export function showingCount(loaded: number, total: number | null | undefined, filtered = false): string {
  if (total === null || total === undefined || total < loaded) {
    return tn('hv.list.showingAll', loaded);
  }
  return tn(filtered ? 'hv.list.showingOfMatching' : 'hv.list.showingOf', total, { loaded });
}
