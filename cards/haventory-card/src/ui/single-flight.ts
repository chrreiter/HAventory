/**
 * Runs one save at a time. A call made while the last one is still running is dropped, so a double-click or a
 * second Enter does not create the same thing twice.
 */
export class SingleFlight {
  private _running = false;

  async run(task: () => Promise<void>): Promise<void> {
    if (this._running) return;
    this._running = true;
    try {
      await task();
    } finally {
      this._running = false;
    }
  }
}
