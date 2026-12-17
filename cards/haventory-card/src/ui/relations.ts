import type { Item } from '../store/types';

/**
 * What a form or the read sheet asks about other items: a search for a picker,
 * and the items linked to or held by one item. The host's store answers, so an
 * element needs no store of its own.
 */
export interface RelationBindings {
  /** Items whose name or path matches, by name; a picker shows the first few. */
  search: (q: string) => Promise<Item[]>;
  /** The items linked to `itemId`. */
  related: (itemId: string) => Promise<Item[]>;
  /** The items directly inside `itemId`. */
  contents: (itemId: string) => Promise<Item[]>;
  /** The item, from the list or fetched; null when it cannot be read. */
  get: (itemId: string) => Promise<Item | null>;
  /**
   * Watch the store's live item events. The callback gets the id an event is
   * about, or null when the whole dataset was reloaded. Returns the call that
   * stops watching.
   */
  onItemEvent: (cb: (itemId: string | null) => void) => () => void;
}

/** Whether `candidate` is `itemId` or sits inside it at any depth. */
export function isOrInside(candidate: Item, itemId: string): boolean {
  return candidate.id === itemId || (candidate.container_path ?? []).some((c) => c.id === itemId);
}
