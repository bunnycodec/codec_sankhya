import { engine } from "../engine/engine";
import { DEFAULT_DP, shownDecimals } from "../engine/format";
import { cellKey, rangeOf, type Range } from "./address";
import { selectActiveSheet, selectSelection, selectionRanges, useWorkbook } from "./store";
import { applyBorders, clampToUsed, expandForMerges, overlaps, styleRange, type BorderKind } from "./style";
import type { CellStyle, NumFmt } from "./types";

/**
 * Formatting commands for the toolbar, keyboard shortcuts and command
 * palette. Each one is a single undoable step over the current selection.
 */

/** Every selected block (⌘-selected ones too), grown over merges and clamped to the used area. */
function targets(): { ranges: Range[]; sheetId: string } {
  const s = useWorkbook.getState();
  const sheet = selectActiveSheet(s);
  const ranges = selectionRanges(selectSelection(s)).map((r) => clampToUsed(sheet, expandForMerges(r, sheet.merges)));
  return { ranges, sheetId: sheet.id };
}

/** Style of the active cell (what the toolbar reflects). */
export function activeStyle(): CellStyle {
  const s = useWorkbook.getState();
  const sel = selectSelection(s);
  return selectActiveSheet(s).cells[cellKey(sel.anchor.r, sel.anchor.c)]?.style ?? {};
}

function format(label: string, fn: (s: CellStyle) => CellStyle) {
  const { ranges, sheetId } = targets();
  useWorkbook.getState().commit(label, (wb) => {
    const sh = wb.sheets.find((x) => x.id === sheetId)!;
    // A cell inside two overlapping blocks is changed once.
    const done = new Set<string>();
    for (const range of ranges)
      styleRange(sh, range, (st, p) => {
        const k = cellKey(p.r, p.c);
        if (done.has(k)) return st;
        done.add(k);
        return fn(st);
      });
  });
}

type Flag = "b" | "i" | "u" | "s" | "wrap";
const FLAG_LABEL: Record<Flag, string> = { b: "Bold", i: "Italic", u: "Underline", s: "Strikethrough", wrap: "Wrap text" };

/** Toggle based on the active cell, then apply to the whole selection (Excel's rule). */
export function toggle(flag: Flag) {
  const on = !activeStyle()[flag];
  format(FLAG_LABEL[flag], (st) => ({ ...st, [flag]: on }));
  if (flag === "wrap") autoFitWrappedRows();
}

export const setFont = (font: CellStyle["font"]) => format("Font", (st) => ({ ...st, font: font === "sans" ? undefined : font }));
export const setSize = (size: number) => format("Font size", (st) => ({ ...st, size: size === 13 ? undefined : size }));
export const setColor = (color?: string) => format("Text colour", (st) => ({ ...st, color }));
export const setFill = (fill?: string) => format("Fill colour", (st) => ({ ...st, fill }));
export const setAlign = (h?: CellStyle["h"]) => {
  const same = activeStyle().h === h;
  format("Align", (st) => ({ ...st, h: same ? undefined : h }));
};
export const setVAlign = (v?: CellStyle["v"]) => format("Vertical align", (st) => ({ ...st, v: v === "middle" ? undefined : v }));
export const setNumberFormat = (fmt: NumFmt) => format("Number format", (st) => ({ ...st, fmt, dp: undefined }));

export function toggleNumberFormat(fmt: NumFmt) {
  const cur = activeStyle().fmt ?? "general";
  setNumberFormat(cur === fmt ? "general" : fmt);
}

/** More/fewer decimals: General numbers switch to Number with the decimals currently shown. */
export function changeDecimals(delta: 1 | -1) {
  const s = useWorkbook.getState();
  const sheet = selectActiveSheet(s);
  const sel = selectSelection(s);
  const st = activeStyle();
  const cell = sheet.cells[cellKey(sel.anchor.r, sel.anchor.c)];
  let fmt = st.fmt ?? "general";
  let base: number;
  if (fmt === "number" || fmt === "currency" || fmt === "percent") base = st.dp ?? DEFAULT_DP[fmt] ?? 0;
  else {
    fmt = "number";
    base = cell ? shownDecimals(engine.display(sheet.id, sel.anchor.r, sel.anchor.c, cell).text) : 0;
  }
  const dp = Math.max(0, Math.min(10, base + delta));
  format(delta > 0 ? "More decimals" : "Fewer decimals", (x) => ({ ...x, fmt, dp }));
}

export function setBorders(kind: BorderKind) {
  const { ranges, sheetId } = targets();
  useWorkbook.getState().commit("Borders", (wb) => {
    const sh = wb.sheets.find((x) => x.id === sheetId)!;
    for (const range of ranges) applyBorders(sh, range, kind);
  });
}

export function clearFormatting() {
  format("Clear formatting", () => ({}));
}

/** Merge & centre the selection, or unmerge if it is already merged. */
export function toggleMerge() {
  const s = useWorkbook.getState();
  const sheet = selectActiveSheet(s);
  const sel = selectSelection(s);
  const range = expandForMerges(rangeOf(sel.anchor, sel.focus), sheet.merges);
  const inside = sheet.merges.filter((m) => overlaps(m, range));
  if (inside.length) {
    s.commit("Unmerge", (wb) => {
      const sh = wb.sheets.find((x) => x.id === sheet.id)!;
      sh.merges = sh.merges.filter((m) => !overlaps(m, range));
    });
    return;
  }
  if (range.r0 === range.r1 && range.c0 === range.c1) return;
  const anchor = { anchor: { r: range.r0, c: range.c0 }, focus: { r: range.r1, c: range.c1 } };
  s.commit(
    "Merge cells",
    (wb) => {
      const sh = wb.sheets.find((x) => x.id === sheet.id)!;
      // Only the top-left value survives, as in Excel.
      for (let r = range.r0; r <= range.r1; r++)
        for (let c = range.c0; c <= range.c1; c++) {
          if (r === range.r0 && c === range.c0) continue;
          const cell = sh.cells[cellKey(r, c)];
          if (cell?.raw) {
            if (cell.style) cell.raw = "";
            else delete sh.cells[cellKey(r, c)];
          }
        }
      sh.merges.push(range);
      styleRange(sh, { r0: range.r0, c0: range.c0, r1: range.r0, c1: range.c0 }, (st) => ({ ...st, h: "center" }));
    },
    anchor,
  );
}

// ---------- wrapped rows auto-height ----------

let measureLines: ((text: string, width: number, style: CellStyle) => number) | null = null;
/** The grid registers its text measurer so commands can size wrapped rows. */
export function registerLineMeasurer(fn: typeof measureLines) {
  measureLines = fn;
}

export function autoFitWrappedRows() {
  if (!measureLines) return;
  const s = useWorkbook.getState();
  const sheet = selectActiveSheet(s);
  const { ranges } = targets();
  const heights = new Map<number, number>();
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(",").map(Number);
    if (!ranges.some((range) => r >= range.r0 && r <= range.r1) || !cell.style?.wrap || !cell.raw) continue;
    const width = sheet.colWidths[c] ?? 104;
    const text = engine.display(sheet.id, r, c, cell).text;
    const size = cell.style.size ?? 13;
    const lines = measureLines(text, width - 12, cell.style);
    heights.set(r, Math.max(heights.get(r) ?? 24, Math.ceil(lines * size * 1.3 + 7)));
  }
  if (!heights.size) return;
  s.commit("Fit rows", (wb) => {
    const sh = wb.sheets.find((x) => x.id === sheet.id)!;
    for (const [r, h] of heights) sh.rowHeights[r] = h;
  });
}
