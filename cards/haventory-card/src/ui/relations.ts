import type { Item } from '../store/types';

/** What a form or read sheet asks about other items (search, links, contents), answered by the host's store. */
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
   * Watch live item events; the callback gets the item id, or null on a full reload. Returns the unsubscribe.
   */
  onItemEvent: (cb: (itemId: string | null) => void) => () => void;
}

/** Whether `candidate` is `itemId` or sits inside it at any depth. */
export function isOrInside(candidate: Item, itemId: string): boolean {
  return candidate.id === itemId || (candidate.container_path ?? []).some((c) => c.id === itemId);
}
