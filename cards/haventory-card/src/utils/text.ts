/**
 * The card's case folds. The backend folds categories and tags by case only
 * (`text.category_key`, `validation.normalize_tags`), so these do too: a
 * value the card calls new is one the backend stores apart.
 */

/** A tag as the backend stores it: trimmed and lowercased. */
export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Tags as the backend stores them: each normalized, blanks and repeats dropped, in order. */
export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map(normalizeTag).filter(Boolean))];
}

/** Whether two values are one category or tag, case aside. */
export function sameText(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Whether `value` contains `needle`, case aside; an empty needle matches everything. */
export function includesText(value: string, needle: string): boolean {
  const folded = needle.trim().toLowerCase();
  return !folded || value.toLowerCase().includes(folded);
}

/** Alphabetical order, case aside: the order a list of values is offered in. */
export function compareText(a: string, b: string): number {
  return a.toLowerCase().localeCompare(b.toLowerCase());
}

/**
 * Whether two lists hold the same strings in the same order. Not a joined
 * string: a tag may contain the separator, so `['a b']` and `['a', 'b']` differ.
 */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
