/**
 * The one door to the lazy runtime: the first element starts the download, later ones share the promise, and
 * `loadedRuntime()` returns it synchronously once settled.
 */

export type Runtime = typeof import('./runtime');

let loaded: Runtime | undefined;
let pending: Promise<Runtime> | undefined;

export function loadRuntime(): Promise<Runtime> {
  pending ??= import('./runtime').then(
    (rt) => (loaded = rt),
    (err: unknown) => {
      // Forget the failure so the next element retries (usually a dropped connection). A missing chunk means an
      // upgrade under an open tab, which only a reload fixes.
      pending = undefined;
      console.error('HAventory could not load its card code; reload the page if it was just updated.', err);
      throw err;
    },
  );
  return pending;
}

/** The runtime, if it has finished loading. */
export function loadedRuntime(): Runtime | undefined {
  return loaded;
}
