import { engine } from "../engine/engine";
import { Axis } from "../grid/axis";
import { MAX_COLS, MAX_ROWS, cellKey, parseKey, rangeOf, type Range } from "./address";
import { currentRegion } from "./data";
import { selectActiveSheet, selectSelection, uid, useWorkbook } from "./store";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type ChartSpec, type ChartType, type Sheet } from "./types";

/**
 * Charts: a range on the sheet turned into labels + numeric series. A text
 * first column becomes the labels (categories); a text first row names the
 * series. Each remaining column is one series (pie charts use the first).
 */

/** Series colours, in order: theme-aware text swatch ids (strong enough for marks). */
export const CHART_PALETTE = ["teal", "blue", "amber", "coral", "violet", "green", "rose", "muted"];

export interface ChartData {
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
}

const isNum = (v: unknown) => typeof v === "number";

/** Read a chart's range from the sheet as labels and series. */
export function chartData(sheet: Sheet, range: Range): ChartData {
  // Charts on whole columns / rows read only as far as the data goes.
  const r = clampToData(sheet, range);
  const val = (row: number, c: number) => (sheet.cells[cellKey(row, c)]?.raw ? engine.value(sheet.id, row, c) : null);
  const text = (row: number, c: number) => {
    const cell = sheet.cells[cellKey(row, c)];
    return cell?.raw ? engine.display(sheet.id, row, c, cell).text : "";
  };

  // A header row: some text in the first row where a later row holds numbers.
  let header = false;
  if (r.r1 > r.r0) {
    for (let c = r.c0; c <= r.c1 && !header; c++) {
      const top = val(r.r0, c);
      if (typeof top === "string" && top) for (let row = r.r0 + 1; row <= r.r1; row++) if (isNum(val(row, c))) (header = true);
    }
  }
  const d0 = header ? r.r0 + 1 : r.r0;

  // A label column: the first column isn't numeric (or shows dates), and there's more to chart.
  let labelCol = false;
  if (r.c1 > r.c0) {
    const fmt = sheet.cells[cellKey(d0, r.c0)]?.style?.fmt;
    labelCol = fmt === "date" || fmt === "time";
    for (let row = d0; row <= r.r1 && !labelCol; row++) {
      const v = val(row, r.c0);
      if (v !== null && !isNum(v)) labelCol = true;
    }
  }
  const s0 = labelCol ? r.c0 + 1 : r.c0;

  const labels: string[] = [];
  for (let row = d0; row <= r.r1; row++) labels.push(labelCol ? text(row, r.c0) : String(row - d0 + 1));
  const series: ChartData["series"] = [];
  for (let c = s0; c <= r.c1; c++) {
    const values: (number | null)[] = [];
    for (let row = d0; row <= r.r1; row++) {
      const v = val(row, c);
      values.push(typeof v === "number" ? v : null);
    }
    if (values.some((v) => v !== null)) series.push({ name: header ? text(r.r0, c) || `Series ${series.length + 1}` : `Series ${series.length + 1}`, values });
  }
  return { labels, series };
}

/** Whole-column/row ranges shrink to the data actually there. */
function clampToData(sheet: Sheet, r: Range): Range {
  if (r.r1 < MAX_ROWS - 1 && r.c1 < MAX_COLS - 1) return r;
  let rMax = r.r0;
  let cMax = r.c0;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseKey(k);
    if (p.r < r.r0 || p.r > r.r1 || p.c < r.c0 || p.c > r.c1 || !sheet.cells[k].raw) continue;
    rMax = Math.max(rMax, p.r);
    cMax = Math.max(cMax, p.c);
  }
  return { ...r, r1: Math.min(r.r1, rMax), c1: Math.min(r.c1, cMax) };
}

// ---------- commands ----------

const st = () => useWorkbook.getState();

function edit(label: string, id: string, fn: (ch: ChartSpec, sheet: Sheet) => void) {
  const sheetId = st().activeSheetId;
  st().commit(label, (wb) => {
    const sheet = wb.sheets.find((x) => x.id === sheetId)!;
    const ch = sheet.charts?.find((x) => x.id === id);
    if (ch) fn(ch, sheet as Sheet);
  });
}

/** A chart of the selection (or the table around the active cell), placed beside the data. */
export function insertChart(type: ChartType = "bar"): ChartSpec | string {
  const s = st();
  const sheet = selectActiveSheet(s);
  const sel = selectSelection(s);
  let range = rangeOf(sel.anchor, sel.focus);
  if (range.r0 === range.r1 && range.c0 === range.c1) range = currentRegion(sheet, sel.anchor);
  range = clampToData(sheet, range);
  const data = chartData(sheet, range);
  if (!data.series.length) return "Select some numbers to chart (with labels beside them, if you like)";

  const cols = new Axis(MAX_COLS, DEFAULT_COL_WIDTH, sheet.colWidths);
  const rows = new Axis(MAX_ROWS, DEFAULT_ROW_HEIGHT, sheet.rowHeights);
  const n = sheet.charts?.length ?? 0;
  const spec: ChartSpec = {
    id: uid(),
    type,
    range,
    x: cols.start(range.c1 + 1) + 24 + n * 24,
    y: rows.start(range.r0) + n * 24,
    w: 480,
    h: 300,
    legend: data.series.length > 1 || type === "pie",
  };
  s.commit("Insert chart", (wb) => {
    const draft = wb.sheets.find((x) => x.id === sheet.id)!;
    (draft.charts ??= []).push(spec);
  });
  return spec;
}

export function updateChart(id: string, patch: Partial<ChartSpec>, label = "Edit chart") {
  edit(label, id, (ch) => {
    for (const [k, v] of Object.entries(patch) as [keyof ChartSpec, never][]) {
      if (v === undefined) delete ch[k];
      else ch[k] = v;
    }
  });
}

export const moveChart = (id: string, x: number, y: number) =>
  updateChart(id, { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) }, "Move chart");

export const resizeChart = (id: string, w: number, h: number) =>
  updateChart(id, { w: Math.max(MIN_W, Math.round(w)), h: Math.max(MIN_H, Math.round(h)) }, "Resize chart");

export const MIN_W = 220;
export const MIN_H = 160;

export function removeChart(id: string) {
  const sheetId = st().activeSheetId;
  st().commit("Delete chart", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === sheetId)!;
    sheet.charts = sheet.charts?.filter((x) => x.id !== id);
    if (!sheet.charts?.length) delete sheet.charts;
  });
}

export function duplicateChart(id: string): string | null {
  const sheet = selectActiveSheet(st());
  const src = sheet.charts?.find((x) => x.id === id);
  if (!src) return null;
  const copy = { ...structuredClone(src), id: uid(), x: src.x + 24, y: src.y + 24 };
  st().commit("Duplicate chart", (wb) => {
    wb.sheets.find((x) => x.id === sheet.id)!.charts!.push(copy);
  });
  return copy.id;
}

export function bringToFront(id: string) {
  const sheetId = st().activeSheetId;
  st().commit("Bring to front", (wb) => {
    const list = wb.sheets.find((x) => x.id === sheetId)!.charts!;
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0 && i < list.length - 1) list.push(...list.splice(i, 1));
  });
}
