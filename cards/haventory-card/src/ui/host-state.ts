import type { ReactiveControllerHost } from 'lit';
import { Slice } from '../store/slice';

/** A controller's UI state: `set` is the only writer, and renders the host when a value changed. */
export class HostState<T extends object> extends Slice<T> {
  constructor(host: ReactiveControllerHost, initial: T) {
    super(initial);
    this.onChange(() => host.requestUpdate());
  }
}
