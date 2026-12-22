/** Case folds matching the backend's (`text.category_key`, `normalize_tags`). */

/** A tag as the backend stores it: trimmed and lowercased. */
export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Tags as the backend stores them: each normalized, blanks and repeats dropped, in order. */
export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map(normalizeTag).filter(Boolean))];
}

/** The tags in typed or pasted text: split at commas and semicolons, the `#` a chip shows left off. */
export function splitTags(text: string): string[] {
  return normalizeTags(text.split(/[,;]/).map((tag) => tag.trim().replace(/^#+/, '')));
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

/** Same strings in the same order (not a joined string: a tag can contain the separator). */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
