/** Cell addressing: zero-based (r, c) internally, A1 notation for people. */

export const MAX_ROWS = 10_000;
export const MAX_COLS = 702; // A … ZZ

export interface Pos {
  r: number;
  c: number;
}

/** Inclusive, normalised rectangle (r0 ≤ r1, c0 ≤ c1). */
export interface Range {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

export function colName(c: number): string {
  let s = "";
  let n = c + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export const a1 = (p: Pos) => `${colName(p.c)}${p.r + 1}`;

export const cellKey = (r: number, c: number) => `${r},${c}`;

export function parseKey(key: string): Pos {
  const i = key.indexOf(",");
  return { r: Number(key.slice(0, i)), c: Number(key.slice(i + 1)) };
}

export function rangeOf(a: Pos, b: Pos): Range {
  return {
    r0: Math.min(a.r, b.r),
    c0: Math.min(a.c, b.c),
    r1: Math.max(a.r, b.r),
    c1: Math.max(a.c, b.c),
  };
}

export function rangeA1(r: Range): string {
  const start = a1({ r: r.r0, c: r.c0 });
  return r.r0 === r.r1 && r.c0 === r.c1 ? start : `${start}:${a1({ r: r.r1, c: r.c1 })}`;
}

export const inRange = (r: Range, p: Pos) => p.r >= r.r0 && p.r <= r.r1 && p.c >= r.c0 && p.c <= r.c1;

export const rangeSize = (r: Range) => ({ rows: r.r1 - r.r0 + 1, cols: r.c1 - r.c0 + 1 });

export function clampPos(p: Pos): Pos {
  return {
    r: Math.max(0, Math.min(MAX_ROWS - 1, p.r)),
    c: Math.max(0, Math.min(MAX_COLS - 1, p.c)),
  };
}

/** Parse a plain number as typed by a person ("1,24,580.5", "-3", ".5"). Null if not a number. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return null;
  return Number(s);
}
