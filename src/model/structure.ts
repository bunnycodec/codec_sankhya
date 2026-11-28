import { current, isDraft, type Draft } from "immer";
import { adjustForStructure } from "../engine/refs";
import { MAX_COLS, MAX_ROWS, cellKey, parseKey, type Range } from "./address";
import { adjustIndex, adjustRange } from "./ranges";
import type { Cell, Workbook } from "./types";

/**
 * Insert (n > 0) or delete (n < 0) rows / columns at `at` on one sheet,
 * keeping everything consistent: cells and formatting move, sizes and merges
 * follow, and formulas on every sheet are re-pointed (or become #REF!).
 */
export function insertDelete(wb: Draft<Workbook>, sheetId: string, axis: "r" | "c", at: number, n: number) {
  const sheet = wb.sheets.find((s) => s.id === sheetId)!;
  const max = axis === "r" ? MAX_ROWS : MAX_COLS;
  const k = Math.abs(n);
  const name = sheet.name.toLowerCase();

  const move = (v: number): number | null => {
    if (n > 0) return v >= at ? (v + n < max ? v + n : null) : v;
    if (v >= at && v < at + k) return null;
    return v >= at + k ? v - k : v;
  };

  // 1. Cells of the changed sheet move (formulas re-pointed on the way).
  const self = (s: string | null) => s === null || s.toLowerCase() === name;
  const plain: Record<string, Cell> = isDraft(sheet.cells) ? current(sheet.cells) : sheet.cells;
  const next: Record<string, Cell> = {};
  for (const [key, cell] of Object.entries(plain)) {
    const p = parseKey(key);
    const v = move(p[axis]);
    if (v === null) continue;
    const raw = cell.raw.startsWith("=") ? adjustForStructure(cell.raw, self, axis, at, n) : cell.raw;
    const r = axis === "r" ? v : p.r;
    const c = axis === "c" ? v : p.c;
    next[cellKey(r, c)] = raw === cell.raw ? cell : { ...cell, raw };
  }
  sheet.cells = next;

  // 2. Formulas on other sheets that point here.
  const other = (s: string | null) => s !== null && s.toLowerCase() === name;
  for (const s of wb.sheets) {
    if (s.id === sheetId) continue;
    for (const cell of Object.values(s.cells)) {
      if (!cell.raw.startsWith("=")) continue;
      const raw = adjustForStructure(cell.raw, other, axis, at, n);
      if (raw !== cell.raw) cell.raw = raw;
    }
  }

  // 3. Row heights / column widths follow.
  const sizes = axis === "r" ? sheet.rowHeights : sheet.colWidths;
  const moved: Record<number, number> = {};
  for (const [i, size] of Object.entries(sizes)) {
    const v = move(Number(i));
    if (v !== null) moved[v] = size;
  }
  if (axis === "r") sheet.rowHeights = moved;
  else sheet.colWidths = moved;

  // 4. Merges shift, grow (insert inside) or shrink / vanish (delete).
  sheet.merges = sheet.merges
    .map((m) => adjustRange(m, axis, at, n))
    .filter((m): m is Range => !!m && !(m.r0 === m.r1 && m.c0 === m.c1));

  // 5. Rules and validation follow their ranges.
  if (sheet.rules) {
    const rules = sheet.rules.flatMap((rule) => {
      const range = adjustRange(rule.range, axis, at, n);
      return range ? [{ ...rule, range }] : [];
    });
    if (rules.length) sheet.rules = rules;
    else delete sheet.rules;
  }
  if (sheet.validations) {
    const list = sheet.validations.flatMap((v) => {
      const range = adjustRange(v.range, axis, at, n);
      return range ? [{ ...v, range }] : [];
    });
    if (list.length) sheet.validations = list;
    else delete sheet.validations;
  }

  // 6. Charts keep charting the same data (gone if all its data is deleted).
  if (sheet.charts) {
    const charts = sheet.charts.flatMap((ch) => {
      const range = adjustRange(ch.range, axis, at, n);
      return range ? [{ ...ch, range }] : [];
    });
    if (charts.length) sheet.charts = charts;
    else delete sheet.charts;
  }

  // 7. The filter keeps its header row; columns, hidden rows and sort follow.
  if (sheet.filter) {
    const f = sheet.filter;
    const range = adjustRange(f.range, axis, at, n);
    const header = axis === "r" ? adjustIndex(f.range.r0, at, n, max) : f.range.r0;
    if (!range || header === null || range.r0 !== header) {
      delete sheet.filter;
    } else {
      const columns: typeof f.columns = {};
      for (const [c, cf] of Object.entries(f.columns)) {
        const v = axis === "c" ? adjustIndex(Number(c), at, n, max) : Number(c);
        if (v !== null) columns[v] = cf;
      }
      const hidden = axis === "r" ? f.hidden.map((r) => adjustIndex(r, at, n, max)).filter((r): r is number => r !== null) : [...f.hidden];
      const sortC = f.sort && axis === "c" ? adjustIndex(f.sort.c, at, n, max) : f.sort?.c;
      sheet.filter = { range, columns, hidden, ...(f.sort && sortC != null ? { sort: { ...f.sort, c: sortC } } : {}) };
    }
  }
}
