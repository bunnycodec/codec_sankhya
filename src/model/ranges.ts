import { findRefs } from "../engine/refs";
import { MAX_COLS, MAX_ROWS, colName, type Range } from "./address";

/**
 * Range bookkeeping shared by merges, filters, conditional formatting and
 * validation: re-pointing after inserts/deletes, and the A1 text people type.
 */

/**
 * A range after inserting (n > 0) or deleting (n < 0) rows/columns at `at`.
 * It shifts, grows (insert inside) or shrinks; null when wholly deleted.
 */
export function adjustRange(range: Range, axis: "r" | "c", at: number, n: number): Range | null {
  const max = axis === "r" ? MAX_ROWS : MAX_COLS;
  const lo = axis === "r" ? "r0" : "c0";
  const hi = axis === "r" ? "r1" : "c1";
  const x = { ...range };
  if (n > 0) {
    if (x[lo] >= at) x[lo] += n;
    if (x[hi] >= at) x[hi] = Math.min(max - 1, x[hi] + n);
    if (x[lo] >= max) return null;
    return x;
  }
  const k = -n;
  const end = at + k;
  if (x[lo] >= at && x[hi] < end) return null;
  x[lo] = x[lo] < at ? x[lo] : x[lo] < end ? at : x[lo] - k;
  x[hi] = x[hi] < at ? x[hi] : x[hi] < end ? at - 1 : x[hi] - k;
  return x;
}

/** Where a single index lands after the same change (null when deleted). */
export function adjustIndex(v: number, at: number, n: number, max: number): number | null {
  if (n > 0) return v >= at ? (v + n < max ? v + n : null) : v;
  if (v >= at && v < at - n) return null;
  return v >= at - n ? v + n : v;
}

/** "B2:D40" (whole columns read as "B:D", whole rows as "2:5"). */
export function rangeText(r: Range): string {
  const wholeCols = r.r0 === 0 && r.r1 === MAX_ROWS - 1;
  const wholeRows = r.c0 === 0 && r.c1 === MAX_COLS - 1;
  if (wholeCols && !wholeRows) return `${colName(r.c0)}:${colName(r.c1)}`;
  if (wholeRows && !wholeCols) return `${r.r0 + 1}:${r.r1 + 1}`;
  const a = `${colName(r.c0)}${r.r0 + 1}`;
  return r.r0 === r.r1 && r.c0 === r.c1 ? a : `${a}:${colName(r.c1)}${r.r1 + 1}`;
}

/** Parse what someone typed as a range on this sheet: "B2:D40", "b2", "B:D", "2:5". */
export function parseRange(text: string): Range | null {
  const t = text.trim().replace(/\$/g, "").toUpperCase();
  const cols = /^([A-Z]{1,2}):([A-Z]{1,2})$/.exec(t);
  if (cols) {
    const refs = findRefs(`=${cols[1]}1:${cols[2]}1`);
    if (refs.length !== 1) return null;
    return { r0: 0, r1: MAX_ROWS - 1, c0: refs[0].range.c0, c1: refs[0].range.c1 };
  }
  const rows = /^(\d+):(\d+)$/.exec(t);
  if (rows) {
    const a = Number(rows[1]) - 1;
    const b = Number(rows[2]) - 1;
    if (a < 0 || b < 0 || a >= MAX_ROWS || b >= MAX_ROWS) return null;
    return { r0: Math.min(a, b), r1: Math.max(a, b), c0: 0, c1: MAX_COLS - 1 };
  }
  const refs = findRefs("=" + t);
  if (refs.length !== 1 || refs[0].sheet !== null || refs[0].text.length !== t.length) return null;
  const r = refs[0].range;
  if (r.r1 >= MAX_ROWS || r.c1 >= MAX_COLS) return null;
  return r;
}
