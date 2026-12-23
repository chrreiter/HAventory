import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** One child of the rendered body: an item's row, or a spacer standing in for the rows between. */
export type WindowEntry = { kind: 'row'; index: number } | { kind: 'gap'; key: string; height: number };

export interface RowWindowOptions {
  /** The box that scrolls. */
  scroller: () => HTMLElement | null;
  /** How far below the top of the scroller's content the first row starts. */
  offset: () => number;
  /** The elements to measure: rows carrying `keyAttr`, plus anything else whose height moves them. */
  rows: () => Iterable<Element>;
  keyAttr: string;
  /** A row's height before any row has been measured. */
  estimate: number;
  /** Called after the scroller or anything `rows` names changed size. */
  onResize?: () => void;
}

/**
 * Overscan: the window moves once fewer than `OVERSCAN_MIN_PX` remain past an edge, then renders to
 * `OVERSCAN_MAX_PX`, so most scroll frames change nothing.
 */
const OVERSCAN_MIN_PX = 160;
const OVERSCAN_MAX_PX = 560;

/**
 * The viewport assumed when the scroller has no height (jsdom, undisplayed host), so a test sees a screenful of
 * rows.
 */
const FALLBACK_VIEWPORT_PX = 1000;

/** Prefix sums over a fixed-length array, each update and query in O(log n). */
class Fenwick {
  private readonly tree: Float64Array;

  constructor(values: Float64Array) {
    const n = values.length;
    this.tree = new Float64Array(n + 1);
    for (let i = 1; i <= n; i++) {
      this.tree[i]! += values[i - 1]!;
      const up = i + (i & -i);
      if (up <= n) this.tree[up]! += this.tree[i]!;
    }
  }

  add(index: number, delta: number) {
    for (let i = index + 1; i < this.tree.length; i += i & -i) this.tree[i]! += delta;
  }

  /** The sum of the first `count` values. */
  sum(count: number): number {
    let s = 0;
    for (let i = count; i > 0; i -= i & -i) s += this.tree[i]!;
    return s;
  }
}

/**
 * Which rows of a long list are in the DOM: rows near the viewport in normal flow between height spacers, so
 * sticky cells and fixed popups behave normally.
 *
 * A `ResizeObserver` stores measured heights by key; unmeasured rows use the average of the first rows
 * measured, and that estimate is then fixed, so a spacer only changes when a row it represents is measured and
 * scroll anchoring holds. Scrolling costs the same at any list size.
 *
 * Pinned keys (the focused row) stay rendered so focus is not lost.
 */
export class RowWindow implements ReactiveController {
  private _keys: readonly string[] = [];
  private _index = new Map<string, number>();
  /** Measured heights by key, kept across list changes: a refetch returns the same rows. */
  private readonly _heights = new Map<string, number>();
  /** The measured height at each index of `_keys`, zero where none is known. */
  private _measured = new Float64Array(0);
  private _measuredCount = new Fenwick(new Float64Array(0));
  private _measuredSum = new Fenwick(new Float64Array(0));
  /** The height an unmeasured row counts as: null until the first rows are measured. */
  private _estimate: number | null = null;
  private _start = 0;
  private _end = 0;
  /** Where the last render put the first row in range. */
  private _drawnTop = 0;
  private _lastVisible = -1;
  private _width = -1;
  /** The row `scrollTo` is still bringing to the top edge. */
  private _target: string | null = null;
  private readonly _observed = new Set<Element>();
  private readonly _resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => this._onResize(entries));
  private _observedScroller: HTMLElement | null = null;

  constructor(
    private readonly host: ReactiveControllerHost,
    private readonly opts: RowWindowOptions,
  ) {
    host.addController(this);
  }

  /** A host moved in the page renders once more, which is what observes its rows again. */
  hostConnected(): void {
    this.host.requestUpdate();
  }

  hostDisconnected(): void {
    this._resize?.disconnect();
    this._observed.clear();
    this._observedScroller = null;
  }

  /** After each render, watch the rows that are new to the DOM and stop watching the ones that left. */
  hostUpdated(): void {
    if (this._target !== null) this.scrollTo(this._target);
    if (!this._resize) return;
    const scroller = this.opts.scroller();
    if (scroller !== this._observedScroller) {
      if (this._observedScroller) this._resize.unobserve(this._observedScroller);
      if (scroller) this._resize.observe(scroller);
      this._observedScroller = scroller;
    }
    const current = new Set(this.opts.rows());
    for (const el of this._observed) {
      if (!current.has(el)) {
        this._resize.unobserve(el);
        this._observed.delete(el);
      }
    }
    for (const el of current) {
      if (!this._observed.has(el)) {
        this._resize.observe(el);
        this._observed.add(el);
      }
    }
  }

  /** Forget every measured height: a column or a width change rewraps rows that are not on screen. */
  invalidate(): void {
    this._heights.clear();
    this._estimate = null;
    this._reindex();
  }

  /** The body's children at the current position: rows in range, pinned rows, and spacers between. */
  layout(keys: readonly string[], pinned: Iterable<string> = []): WindowEntry[] {
    if (keys !== this._keys) {
      this._keys = keys;
      this._reindex();
    }
    this._range();
    this._drawnTop = this._top(this._start);
    const n = keys.length;
    // A key can be pinned twice over (an open editor that also holds focus), and
    // a key repeated in a keyed list would render a second copy of its row.
    const outside = new Set<number>();
    for (const key of pinned) {
      const i = this._index.get(key);
      if (i !== undefined && (i < this._start || i >= this._end)) outside.add(i);
    }
    const indices = [...outside];
    for (let i = this._start; i < this._end; i++) indices.push(i);
    indices.sort((a, b) => a - b);

    const entries: WindowEntry[] = [];
    let next = 0;
    for (const i of indices) {
      if (i > next) {
        const key = next === 0 ? 'gap:top' : `gap:after:${keys[next - 1]}`;
        entries.push({ kind: 'gap', key, height: this._top(i) - this._top(next) });
      }
      entries.push({ kind: 'row', index: i });
      next = i + 1;
    }
    if (next < n) entries.push({ kind: 'gap', key: 'gap:end', height: this._top(n) - this._top(next) });
    return entries;
  }

  /**
   * How far down the rows the viewport reaches, for paging, read off the rows rather than the estimated scroll
   * height.
   */
  get reach(): number {
    const n = this._keys.length;
    return n ? Math.min(1, (this._lastVisible + 1) / n) : 1;
  }

  /** The row at the top edge, below a sticky header; null while the list is not scrolled. */
  get topKey(): string | null {
    const top = this.opts.scroller()?.scrollTop ?? 0;
    // What was measured since the last render has not moved the drawn rows yet.
    const lag = this._top(this._start) - this._drawnTop;
    // The pixel keeps a row that ends in a fraction above the edge from counting.
    return top > 0 ? (this._keys[this._indexAt(top + lag + 1)] ?? null) : null;
  }

  /** Bring a row to the top edge, and again until every row drawn above it is measured, since that moves it. */
  scrollTo(key: string): void {
    const scroller = this.opts.scroller();
    const i = this._index.get(key);
    this._target = null;
    if (!scroller || i === undefined) return;
    scroller.scrollTop = this._top(i);
    const measured = this._measuredCount.sum(i + 1) - this._measuredCount.sum(this._start);
    if (measured < i + 1 - this._start) this._target = key;
  }

  /** Call on the scroller's scroll: asks the host to render only when the rows in range change. */
  scrolled(): void {
    const start = this._start;
    const end = this._end;
    this._range();
    if (start !== this._start || end !== this._end) this.host.requestUpdate();
  }

  /** Line the measured heights up with the current keys; heights of rows that left are dropped. */
  private _reindex() {
    const keys = this._keys;
    this._index = new Map(keys.map((k, i) => [k, i]));
    for (const key of this._heights.keys()) if (!this._index.has(key)) this._heights.delete(key);
    this._measured = new Float64Array(keys.length);
    const flags = new Float64Array(keys.length);
    keys.forEach((key, i) => {
      const h = this._heights.get(key);
      if (h !== undefined) {
        this._measured[i] = h;
        flags[i] = 1;
      }
    });
    this._measuredCount = new Fenwick(flags);
    this._measuredSum = new Fenwick(this._measured);
  }

  /** The top edge of row `i`, from the measured rows before it and the estimate for the rest. */
  private _top(i: number): number {
    const measured = this._measuredCount.sum(i);
    return (i - measured) * (this._estimate ?? this.opts.estimate) + this._measuredSum.sum(i);
  }

  /** The first row whose bottom edge is below `y`, clamped to the list. */
  private _indexAt(y: number): number {
    const n = this._keys.length;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this._top(mid + 1) <= y) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(lo, Math.max(0, n - 1));
  }

  private _range() {
    const n = this._keys.length;
    if (!n) {
      this._start = this._end = 0;
      this._lastVisible = -1;
      return;
    }
    const scroller = this.opts.scroller();
    const viewport = scroller?.clientHeight || FALLBACK_VIEWPORT_PX;
    const top = Math.max(0, (scroller?.scrollTop ?? 0) - this.opts.offset());
    this._lastVisible = this._indexAt(top + viewport - 1);
    this._end = Math.min(this._end, n);
    const covered =
      this._start < this._end &&
      this._top(this._start) <= Math.max(0, top - OVERSCAN_MIN_PX) &&
      this._top(this._end) >= Math.min(this._top(n), top + viewport + OVERSCAN_MIN_PX);
    if (covered) return;
    this._start = this._indexAt(top - OVERSCAN_MAX_PX);
    this._end = this._indexAt(top + viewport + OVERSCAN_MAX_PX) + 1;
  }

  private _onResize(entries: ResizeObserverEntry[]) {
    let changed = false;
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      if (el === this._observedScroller) {
        const width = entry.contentRect.width;
        if (this._width >= 0 && Math.abs(width - this._width) >= 1) this.invalidate();
        this._width = width;
        changed = true;
        continue;
      }
      const key = el.getAttribute(this.opts.keyAttr);
      const i = key === null ? undefined : this._index.get(key);
      if (key === null || i === undefined) {
        changed = true;
        continue;
      }
      const height = entry.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height;
      // A row taken out of the layout (display: none) reports zero; it keeps its last height.
      if (!height) continue;
      const before = this._measured[i]!;
      if (before && Math.abs(before - height) < 0.5) continue;
      if (!before) this._measuredCount.add(i, 1);
      this._measuredSum.add(i, height - before);
      this._measured[i] = height;
      this._heights.set(key, height);
      changed = true;
    }
    // A new estimate resizes every spacer, so render even if the range is unchanged.
    if (this._estimate === null && this._heights.size) {
      this._estimate = this._measuredSum.sum(this._keys.length) / this._heights.size;
      this.host.requestUpdate();
    }
    if (this._target !== null) this.host.requestUpdate();
    // Otherwise the spacers catch up on the next render; a measurement alone renders
    // only when it moves the edge of the range, or a fast scroll would pay twice a frame.
    if (changed) {
      this.scrolled();
      this.opts.onResize?.();
    }
  }
}
