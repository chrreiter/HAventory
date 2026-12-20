import type { ReactiveControllerHost } from 'lit';

/**
 * A controller's UI state that renders on change. `set` is the only writer and requests an update when a value
 * changes; Lit batches the requests.
 */
export class HostState<T extends object> {
  private current: T;

  constructor(
    private readonly host: ReactiveControllerHost,
    initial: T,
  ) {
    this.current = { ...initial };
  }

  get value(): Readonly<T> {
    return this.current;
  }

  set(patch: Partial<T>): void {
    const keys = Object.keys(patch) as (keyof T)[];
    if (keys.every((key) => Object.is(this.current[key], patch[key]))) return;
    this.current = { ...this.current, ...patch };
    this.host.requestUpdate();
  }
}
