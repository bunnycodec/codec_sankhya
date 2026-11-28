/**
 * One grid axis (rows or columns): default size plus sparse overrides
 * (a size of 0 hides the item, as filtered rows are). position(i) and
 * indexAt(px) are exact for any mix of sizes and stay fast with thousands
 * of overrides, thanks to prefix sums over the sorted override keys.
 */
export class Axis {
  private readonly keys: number[];
  /** delta[k] = sum of (size - default) for keys[0..k-1]. */
  private readonly delta: number[];

  constructor(
    readonly count: number,
    readonly def: number,
    private readonly overrides: Record<number, number>,
  ) {
    this.keys = Object.keys(overrides)
      .map(Number)
      .filter((k) => k < count)
      .sort((a, b) => a - b);
    this.delta = [0];
    for (const k of this.keys) this.delta.push(this.delta[this.delta.length - 1] + overrides[k] - def);
  }

  size(i: number): number {
    return this.overrides[i] ?? this.def;
  }

  hidden(i: number): boolean {
    return this.overrides[i] === 0;
  }

  /** Number of override keys below i. */
  private below(i: number): number {
    let lo = 0;
    let hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.keys[mid] < i) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Pixel offset of the start of item i (i may equal count → total). */
  start(i: number): number {
    return i * this.def + this.delta[this.below(i)];
  }

  get total(): number {
    return this.start(this.count);
  }

  /** Index of the (visible) item containing pixel px, clamped to the axis. */
  indexAt(px: number): number {
    if (px <= 0) return this.firstVisible(0);
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.start(mid) <= px) lo = mid;
      else hi = mid - 1;
    }
    // Zero-size items share their start with the next one; never land on them.
    while (lo > 0 && this.size(lo) === 0) lo--;
    return lo;
  }

  /** i, or the nearest visible item after it (before it at the end of the axis). */
  firstVisible(i: number): number {
    let j = i;
    while (j < this.count - 1 && this.size(j) === 0) j++;
    while (j > 0 && this.size(j) === 0) j--;
    return j;
  }
}
