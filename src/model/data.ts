import { current, isDraft, type Draft } from "immer";
import { engine, type CellVal } from "../engine/engine";
import { shiftFormula } from "../engine/refs";
import { MAX_COLS, MAX_ROWS, cellKey, parseKey, rangeOf, type Pos, type Range } from "./address";
import { selectActiveSheet, selectSelection, useWorkbook } from "./store";
import { overlaps } from "./style";
import type { Cell, Filter, Sheet } from "./types";

/**
 * Sort & filter. A sheet has at most one filter: a header row plus the data
 * below it. Sorting reorders whole rows of the table (formulas keep pointing
 * the same way relative to their row); filtering hides rows whose shown
 * value is unticked, recalculated only when a filter or sort is applied.
 */

const st = () => useWorkbook.getState();

const hasValue = (sheet: Sheet, r: number, c: number) => !!sheet.cells[cellKey(r, c)]?.raw;

/** The contiguous block of data around a cell (Excel's "current region"). */
export function currentRegion(sheet: Sheet, p: Pos): Range {
  const r: Range = { r0: p.r, r1: p.r, c0: p.c, c1: p.c };
  const rowHas = (row: number, c0: number, c1: number) => {
    for (let c = Math.max(0, c0); c <= Math.min(MAX_COLS - 1, c1); c++) if (hasValue(sheet, row, c)) return true;
    return false;
  };
  const colHas = (col: number, r0: number, r1: number) => {
    for (let row = Math.max(0, r0); row <= Math.min(MAX_ROWS - 1, r1); row++) if (hasValue(sheet, row, col)) return true;
    return false;
  };
  for (let grew = true; grew; ) {
    grew = false;
    if (r.r0 > 0 && rowHas(r.r0 - 1, r.c0 - 1, r.c1 + 1)) (r.r0--, (grew = true));
    if (r.r1 < MAX_ROWS - 1 && rowHas(r.r1 + 1, r.c0 - 1, r.c1 + 1)) (r.r1++, (grew = true));
    if (r.c0 > 0 && colHas(r.c0 - 1, r.r0 - 1, r.r1 + 1)) (r.c0--, (grew = true));
    if (r.c1 < MAX_COLS - 1 && colHas(r.c1 + 1, r.r0 - 1, r.r1 + 1)) (r.c1++, (grew = true));
  }
  return r;
}

/** Last row with any content in the sheet's columns c0..c1 (or -1). */
function lastRowIn(sheet: Sheet, c0: number, c1: number): number {
  let m = -1;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseKey(k);
    if (p.c >= c0 && p.c <= c1 && p.r > m && sheet.cells[k].raw) m = p.r;
  }
  return m;
}

/** The filter's table now: rows appended directly below are included. */
export function filterExtent(sheet: Sheet, f: Filter = sheet.filter!): Range {
  let r1 = f.range.r1;
  const rowHas = (row: number) => {
    for (let c = f.range.c0; c <= f.range.c1; c++) if (hasValue(sheet, row, c)) return true;
    return false;
  };
  while (r1 + 1 < MAX_ROWS && rowHas(r1 + 1)) r1++;
  return { ...f.range, r1 };
}

/** What a filter compares: the value as shown (blank → ""). */
export function shownText(sheetId: string, sheet: Sheet, r: number, c: number): string {
  const cell = sheet.cells[cellKey(r, c)];
  if (!cell?.raw) return "";
  return engine.display(sheetId, r, c, cell).text;
}

/** Rows of the table hidden by the filter's criteria. */
function hiddenRows(sheet: Sheet, f: Filter, text: (r: number, c: number) => string): number[] {
  const ext = filterExtent(sheet, f);
  const cols = Object.entries(f.columns)
    .filter(([, cf]) => cf.exclude.length)
    .map(([c, cf]) => ({ c: Number(c), out: new Set(cf.exclude) }));
  if (!cols.length) return [];
  const out: number[] = [];
  for (let r = ext.r0 + 1; r <= ext.r1; r++) if (cols.some(({ c, out: ex }) => ex.has(text(r, c)))) out.push(r);
  return out;
}

export interface FilterValue {
  value: string;
  count: number;
}

/** Distinct shown values of one filter column, for its checklist (blanks last). */
export function filterValues(sheetId: string, sheet: Sheet, c: number): FilterValue[] {
  const ext = filterExtent(sheet);
  const counts = new Map<string, number>();
  const numeric = new Map<string, number>();
  for (let r = ext.r0 + 1; r <= ext.r1; r++) {
    const t = shownText(sheetId, sheet, r, c);
    counts.set(t, (counts.get(t) ?? 0) + 1);
    const v = engine.value(sheetId, r, c);
    if (typeof v === "number" && !numeric.has(t)) numeric.set(t, v);
  }
  // Values excluded earlier stay listed even if no row shows them now.
  for (const t of sheet.filter!.columns[c]?.exclude ?? []) if (!counts.has(t)) counts.set(t, 0);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => {
      if (!a.value || !b.value) return a.value ? -1 : b.value ? 1 : 0;
      const x = numeric.get(a.value);
      const y = numeric.get(b.value);
      if (x !== undefined && y !== undefined) return x - y;
      if (x !== undefined) return -1;
      if (y !== undefined) return 1;
      return collator.compare(a.value, b.value);
    });
}

// ---------- commands ----------

/** Turn the filter on (for the selection or the table around it) or off. Returns a message on failure. */
export function toggleFilter(): string | null {
  const s = st();
  const sheet = selectActiveSheet(s);
  if (sheet.filter) {
    s.commit("Remove filter", (wb) => {
      delete wb.sheets.find((x) => x.id === sheet.id)!.filter;
    });
    return null;
  }
  const sel = selectSelection(s);
  let range = rangeOf(sel.anchor, sel.focus);
  if (range.r0 === range.r1 && range.c0 === range.c1) range = currentRegion(sheet, sel.anchor);
  else {
    // Whole columns / rows shrink to the data actually there.
    if (range.r1 === MAX_ROWS - 1) range = { ...range, r1: Math.max(range.r0 + 1, lastRowIn(sheet, range.c0, range.c1)) };
    if (range.c1 === MAX_COLS - 1) range = { ...range, c1: Math.max(range.c0, lastColIn(sheet)) };
  }
  if (range.r0 === range.r1 && !hasValue(sheet, range.r0, range.c0)) return "Click inside a table with a header row first";
  const filter: Filter = { range, columns: {}, hidden: [] };
  s.commit("Add filter", (wb) => {
    wb.sheets.find((x) => x.id === sheet.id)!.filter = filter;
  });
  return null;
}

function lastColIn(sheet: Sheet): number {
  let m = 0;
  for (const k of Object.keys(sheet.cells)) m = Math.max(m, parseKey(k).c);
  return m;
}

/** Show only rows whose column `c` value isn't in `exclude`. */
export function setColumnFilter(c: number, exclude: string[]) {
  const s = st();
  const sheet = selectActiveSheet(s);
  if (!sheet.filter) return;
  const columns = { ...sheet.filter.columns };
  if (exclude.length) columns[c] = { exclude };
  else delete columns[c];
  const f: Filter = { ...sheet.filter, columns, range: filterExtent(sheet) };
  const hidden = hiddenRows(sheet, f, (r, cc) => shownText(sheet.id, sheet, r, cc));
  s.commit(exclude.length ? "Filter" : "Clear filter", (wb) => {
    wb.sheets.find((x) => x.id === sheet.id)!.filter = { ...f, hidden };
  });
}

/** Clear every column's criteria (keeps the filter buttons). */
export function clearAllFilters() {
  const s = st();
  const sheet = selectActiveSheet(s);
  if (!sheet.filter) return;
  s.commit("Clear filters", (wb) => {
    const f = wb.sheets.find((x) => x.id === sheet.id)!.filter!;
    f.columns = {};
    f.hidden = [];
  });
}

// ---------- sorting ----------

const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

/** Blanks sort last whichever the direction; then numbers, text, booleans, errors. */
function rank(v: CellVal): number {
  if (v === null || v === "") return 4;
  if (typeof v === "number") return 0;
  if (typeof v === "string") return 1;
  if (typeof v === "boolean") return 2;
  return 3;
}

export function compareValues(a: CellVal, b: CellVal, dir: "asc" | "desc"): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra === 4 || rb === 4) return ra - rb;
  const sign = dir === "asc" ? 1 : -1;
  if (ra !== rb) return sign * (ra - rb);
  if (ra === 0) return sign * ((a as number) - (b as number));
  if (ra === 1) return sign * collator.compare(a as string, b as string);
  if (ra === 2) return sign * (Number(a) - Number(b));
  return 0;
}

/**
 * Reorder rows data.r0..data.r1 by column `c` (stable). Only the table's
 * columns move; formulas are re-pointed as their rows move. Returns the
 * new→old row mapping.
 */
export function sortRowsDraft(sheet: Draft<Sheet>, sheetId: string, data: Range, c: number, dir: "asc" | "desc"): number[] {
  const rows: number[] = [];
  for (let r = data.r0; r <= data.r1; r++) rows.push(r);
  const key = new Map(rows.map((r) => [r, engine.value(sheetId, r, c)]));
  const order = [...rows].sort((x, y) => compareValues(key.get(x)!, key.get(y)!, dir) || x - y);

  // Work from a plain snapshot so moved cells never alias draft proxies.
  const plain: Record<string, Cell> = isDraft(sheet.cells) ? current(sheet.cells) : sheet.cells;
  const taken: Record<string, Cell> = {};
  for (let r = data.r0; r <= data.r1; r++)
    for (let cc = data.c0; cc <= data.c1; cc++) {
      const k = cellKey(r, cc);
      if (plain[k]) {
        taken[k] = plain[k];
        delete sheet.cells[k];
      }
    }
  order.forEach((from, i) => {
    const to = data.r0 + i;
    for (let cc = data.c0; cc <= data.c1; cc++) {
      const cell = taken[cellKey(from, cc)];
      if (!cell) continue;
      const raw = cell.raw.startsWith("=") && to !== from ? shiftFormula(cell.raw, to - from, 0) : cell.raw;
      sheet.cells[cellKey(to, cc)] = { ...cell, raw };
    }
  });
  return order;
}

/** A header row is likely when the first row is all text and a row below has numbers or blanks under it. */
export function looksLikeHeader(sheetId: string, range: Range): boolean {
  if (range.r1 <= range.r0) return false;
  let text = 0;
  let differs = false;
  for (let c = range.c0; c <= range.c1; c++) {
    const top = engine.value(sheetId, range.r0, c);
    if (typeof top === "number" || typeof top === "boolean") return false;
    if (typeof top === "string" && top) text++;
    const below = engine.value(sheetId, range.r0 + 1, c);
    if (typeof below !== "string") differs = true;
  }
  return text > 0 && (differs || text === range.c1 - range.c0 + 1);
}

/**
 * Sort by the active cell's column. Inside a filter: the filter's table.
 * Otherwise the selection (or the table around the active cell), keeping a
 * header row in place when there seems to be one.
 */
export function sortBy(dir: "asc" | "desc", column?: number): string | null {
  const s = st();
  const sheet = selectActiveSheet(s);
  const sel = selectSelection(s);
  const c = column ?? sel.anchor.c;
  const f = sheet.filter;
  let data: Range;
  if (f && c >= f.range.c0 && c <= f.range.c1 && (column !== undefined || inTable(filterExtent(sheet), sel.anchor))) {
    const ext = filterExtent(sheet);
    data = { ...ext, r0: ext.r0 + 1 };
  } else {
    let range = rangeOf(sel.anchor, sel.focus);
    const single = range.r0 === range.r1 && range.c0 === range.c1;
    if (single || range.r1 === MAX_ROWS - 1 || range.c1 === MAX_COLS - 1) {
      const region = currentRegion(sheet, sel.anchor);
      range = single ? region : { ...range, r0: Math.max(range.r0, region.r0), r1: Math.min(range.r1, region.r1), c0: Math.max(range.c0, region.c0), c1: Math.min(range.c1, region.c1) };
      if (single && looksLikeHeader(sheet.id, range)) range = { ...range, r0: range.r0 + 1 };
    }
    data = range;
  }
  if (data.r1 <= data.r0) return data.r1 < data.r0 ? "Nothing to sort here" : null;
  if (sheet.merges.some((m) => overlaps(m, data))) return "Can't sort a range that contains merged cells";

  s.commit(dir === "asc" ? "Sort A → Z" : "Sort Z → A", (wb) => {
    const draft = wb.sheets.find((x) => x.id === sheet.id)!;
    const order = sortRowsDraft(draft, sheet.id, data, c, dir);
    const df = draft.filter;
    if (df && f && data.r0 === filterExtent(sheet).r0 + 1 && data.c0 === f.range.c0) {
      // Re-apply the filter with each row's values in its new place.
      const fNow: Filter = { ...f, range: filterExtent(sheet) };
      const hidden = hiddenRows(sheet, fNow, (r, cc) => {
        const from = r >= data.r0 && r <= data.r1 ? order[r - data.r0] : r;
        return shownText(sheet.id, sheet, from, cc);
      });
      draft.filter = { ...fNow, hidden, sort: { c, dir } };
    }
  });
  return null;
}

const inTable = (r: Range, p: Pos) => p.r >= r.r0 && p.r <= r.r1 && p.c >= r.c0 && p.c <= r.c1;

/** Rows currently hidden by the active sheet's filter (fast lookup). */
export function hiddenSet(sheet: Sheet): Set<number> {
  return new Set(sheet.filter?.hidden ?? []);
}
