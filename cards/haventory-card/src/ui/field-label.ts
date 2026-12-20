/**
 * A custom field key for read-only display: separators become spaces and the first letter is capitalised (so
 * "SKU" survives). A key with no letters keeps its raw form.
 */
export function customFieldLabel(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim().replace(/\s+/g, ' ');
  if (!words) return key;
  return words.charAt(0).toUpperCase() + words.slice(1);
}
