import type { ReactiveController, ReactiveControllerHost } from 'lit';

/**
 * What a field does when it loses the focus, put off until the press that took the focus is over.
 *
 * Focus leaves at mouse-down. A list closed or a chip added at that moment moves the button under the pointer,
 * and the press never becomes a click. At mouse-up the click is already on its way, and a Save still sees what
 * the field passed on.
 */
export class AfterPress implements ReactiveController {
  /** Set for the length of the `mousedown` that the `blur` belongs to. */
  private _pressed = false;
  private _waiting = false;

  constructor(
    host: ReactiveControllerHost,
    private readonly _leave: () => void,
  ) {
    host.addController(this);
  }

  /** The field's `@blur`. */
  readonly blur = (): void => {
    if (this._pressed) this._waiting = true;
    else this._leave();
  };

  hostConnected(): void {
    window.addEventListener('mousedown', this._down, true);
    window.addEventListener('mouseup', this._up, true);
  }

  hostDisconnected(): void {
    window.removeEventListener('mousedown', this._down, true);
    window.removeEventListener('mouseup', this._up, true);
    this._waiting = false;
  }

  private readonly _down = () => {
    this._pressed = true;
    setTimeout(() => {
      this._pressed = false;
    });
  };

  private readonly _up = () => {
    if (!this._waiting) return;
    this._waiting = false;
    this._leave();
  };
}

/**
 * For a form or dialog that has just closed: the second press of a double click on its "Save" must not reach
 * the row that is now under the pointer. `detail` counts the presses of one quick series.
 */
export function endClickSeries(): void {
  const onClick = (e: MouseEvent) => {
    if (e.detail > 1) e.stopPropagation();
    else window.removeEventListener('click', onClick, true);
  };
  window.addEventListener('click', onClick, true);
}
