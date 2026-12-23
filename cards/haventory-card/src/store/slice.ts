/** Something to read and to watch: `onChange` returns the call that stops watching. */
export interface Observable<T> {
  readonly value: T;
  onChange(cb: () => void): () => void;
}

/** `current` with `patch` laid over it, or null when that changes no value. */
export function patched<T extends object>(current: T, patch: Partial<T>): T | null {
  const keys = Object.keys(patch) as (keyof T)[];
  return keys.every((key) => Object.is(current[key], patch[key])) ? null : { ...current, ...patch };
}

/**
 * One slice of store state, owned by its writer. `set` replaces it with a patched copy (identity changes) and
 * notifies only when a key's value changed.
 */
export class Slice<T extends object> implements Observable<Readonly<T>> {
  private current: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.current = { ...initial };
  }

  get value(): Readonly<T> {
    return this.current;
  }

  set(patch: Partial<T>): void {
    const next = patched(this.current, patch);
    if (!next) return;
    this.current = next;
    this.listeners.forEach((l) => l());
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

type SliceValue<S> = S extends Slice<infer T> ? T : never;
type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void
  ? I
  : never;
/** Every slice's keys side by side, as one flat state. */
export type Combined<S extends Record<string, Slice<object>>> = UnionToIntersection<SliceValue<S[keyof S]>>;

/**
 * One flat read-only view over several slices: keys read through to their slice, so a held reference stays
 * current. `onChange` fires on any slice; slices must not share a key.
 */
export function combineSlices<S extends Record<string, Slice<object>>>(
  slices: S,
): Observable<Readonly<Combined<S>>> {
  const view = {} as Combined<S>;
  for (const slice of Object.values(slices)) {
    for (const key of Object.keys(slice.value)) {
      Object.defineProperty(view, key, {
        enumerable: true,
        get: () => (slice.value as Record<string, unknown>)[key],
      });
    }
  }
  return {
    value: view,
    onChange(cb: () => void) {
      const offs = Object.values(slices).map((slice) => slice.onChange(cb));
      return () => offs.forEach((off) => off());
    },
  };
}
