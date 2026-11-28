import { MAX_COLS, MAX_ROWS, colIndex, colName, rangeOf, type Range } from "../model/address";

/**
 * A1-reference tooling for formulas: find references (for highlighting and
 * point-mode), and shift relative references when formulas are filled,
 * copied or pasted. `$` pins a column or row, as in Excel.
 */

// [sheet!]cell[:cell], never inside a longer identifier or before "(".
const REF =
  /(?<![A-Za-z0-9_.$'!])((?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?[A-Za-z]{1,2}\$?\d+)(?::(\$?[A-Za-z]{1,2}\$?\d+))?(?![A-Za-z0-9_(!])/g;
const CELL = /^(\$?)([A-Za-z]{1,2})(\$?)(\d+)$/;

export interface FoundRef {
  /** Sheet name without quotes, if qualified. */
  sheet: string | null;
  range: Range;
  start: number;
  end: number;
  text: string;
}

/** Calls fn for each segment of a formula outside "string literals". */
function outsideStrings(formula: string, fn: (segment: string, offset: number) => string): string {
  let out = "";
  let i = 0;
  while (i < formula.length) {
    const q = formula.indexOf('"', i);
    const seg = q === -1 ? formula.slice(i) : formula.slice(i, q);
    out += fn(seg, i);
    if (q === -1) break;
    // copy the string literal verbatim ("" is an escaped quote)
    let j = q + 1;
    while (j < formula.length) {
      if (formula[j] === '"' && formula[j + 1] === '"') j += 2;
      else if (formula[j] === '"') break;
      else j++;
    }
    out += formula.slice(q, j + 1);
    i = j + 1;
  }
  return out;
}

function parseCell(s: string) {
  const m = CELL.exec(s)!;
  return { colAbs: m[1] === "$", c: colIndex(m[2]), rowAbs: m[3] === "$", r: Number(m[4]) - 1 };
}

const unquote = (s: string) => (s.startsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s);

export function findRefs(formula: string): FoundRef[] {
  const found: FoundRef[] = [];
  if (!formula.startsWith("=")) return found;
  outsideStrings(formula, (seg, offset) => {
    for (const m of seg.matchAll(REF)) {
      const a = parseCell(m[2]);
      const b = m[3] ? parseCell(m[3]) : a;
      if (a.c >= MAX_COLS || b.c >= MAX_COLS || a.r < 0 || b.r < 0) continue;
      found.push({
        sheet: m[1] ? unquote(m[1].slice(0, -1)) : null,
        range: rangeOf({ r: a.r, c: a.c }, { r: b.r, c: b.c }),
        start: offset + m.index!,
        end: offset + m.index! + m[0].length,
        text: m[0],
      });
    }
    return seg;
  });
  return found;
}

export interface CellParts {
  colAbs: boolean;
  c: number;
  rowAbs: boolean;
  r: number;
}

export interface RefMatch {
  /** Sheet name (unquoted) when qualified. */
  sheet: string | null;
  /** The qualifier as written, including "!" (or ""). */
  prefix: string;
  a: CellParts;
  b: CellParts | null;
  text: string;
}

export const cellText = (x: CellParts) => `${x.colAbs ? "$" : ""}${colName(x.c)}${x.rowAbs ? "$" : ""}${x.r + 1}`;

/** Rewrite every reference in a formula (string literals untouched). */
export function mapRefs(formula: string, fn: (ref: RefMatch) => string): string {
  if (!formula.startsWith("=")) return formula;
  return outsideStrings(formula, (seg) =>
    seg.replace(REF, (text: string, sheet: string | undefined, a: string, b: string | undefined) =>
      fn({ sheet: sheet ? unquote(sheet.slice(0, -1)) : null, prefix: sheet ?? "", a: parseCell(a), b: b ? parseCell(b) : null, text }),
    ),
  );
}

/** Shift relative references by (dr, dc). Out-of-sheet references become #REF!. */
export function shiftFormula(formula: string, dr: number, dc: number): string {
  if (dr === 0 && dc === 0) return formula;
  const shift = (x: CellParts): CellParts | null => {
    const c = x.colAbs ? x.c : x.c + dc;
    const r = x.rowAbs ? x.r : x.r + dr;
    return c < 0 || r < 0 || c >= MAX_COLS || r >= MAX_ROWS ? null : { ...x, c, r };
  };
  return mapRefs(formula, (ref) => {
    const a = shift(ref.a);
    const b = ref.b ? shift(ref.b) : null;
    if (!a || (ref.b && !b)) return "#REF!";
    return ref.prefix + cellText(a) + (b ? ":" + cellText(b) : "");
  });
}

/** Sheet names that need quoting in formulas ('Sheet 1'!A1). */
export function quoteSheet(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Point references at a renamed sheet. */
export function renameSheetRefs(formula: string, from: string, to: string): string {
  return mapRefs(formula, (ref) =>
    ref.sheet !== null && sameName(ref.sheet, from) ? quoteSheet(to) + "!" + ref.text.slice(ref.prefix.length) : ref.text,
  );
}

/** References to a deleted sheet become #REF!. */
export function dropSheetRefs(formula: string, name: string): string {
  return mapRefs(formula, (ref) => (ref.sheet !== null && sameName(ref.sheet, name) ? "#REF!" : ref.text));
}

/**
 * Re-point references after rows/columns are inserted (n > 0) or deleted
 * (n < 0) at index `at` on the sheet(s) for which `targets` is true. Like
 * Excel, $-pinned references move too; references wholly inside deleted
 * rows become #REF!, and ranges shrink or grow around the change.
 */
export function adjustForStructure(
  formula: string,
  targets: (sheet: string | null) => boolean,
  axis: "r" | "c",
  at: number,
  n: number,
): string {
  const max = axis === "r" ? MAX_ROWS : MAX_COLS;
  return mapRefs(formula, (ref) => {
    if (!targets(ref.sheet)) return ref.text;
    let a = { ...ref.a };
    let b = ref.b ? { ...ref.b } : null;
    if (b && b[axis] < a[axis]) [a, b] = [b, a];
    const lo = a[axis];
    const hi = b ? b[axis] : lo;
    let nlo: number;
    let nhi: number;
    if (n > 0) {
      nlo = lo >= at ? lo + n : lo;
      nhi = hi >= at ? hi + n : hi;
      if (nlo >= max) return "#REF!";
      nhi = Math.min(nhi, max - 1);
    } else {
      const k = -n;
      const end = at + k;
      if (lo >= at && hi < end) return "#REF!";
      nlo = lo < at ? lo : lo < end ? at : lo - k;
      nhi = hi < at ? hi : hi < end ? at - 1 : hi - k;
    }
    a[axis] = nlo;
    if (b) b[axis] = nhi;
    return ref.prefix + cellText(a) + (b ? ":" + cellText(b) : "");
  });
}

/** Reference text for pointing at a range while editing. */
export function refText(range: Range): string {
  const a = `${colName(range.c0)}${range.r0 + 1}`;
  return range.r0 === range.r1 && range.c0 === range.c1 ? a : `${a}:${colName(range.c1)}${range.r1 + 1}`;
}

/** True when the caret sits where a reference may be inserted by pointing. */
export function canInsertRef(value: string, caret: number): boolean {
  if (!value.startsWith("=")) return false;
  const before = value.slice(0, caret).trimEnd();
  return /[=(,+\-*/^&<>:;]$/.test(before);
}
