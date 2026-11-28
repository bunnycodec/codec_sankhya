import { Chart } from "chart.js";
import { engine } from "../engine/engine";
import { chartConfig } from "../grid/ChartLayer";
import { Axis } from "../grid/axis";
import { isCheckboxValue } from "../grid/render";
import { MAX_COLS, MAX_ROWS, cellKey, parseKey, type Range } from "../model/address";
import { cfEvaluator } from "../model/cf";
import { chartData } from "../model/chart";
import { FILL_COLOURS, TEXT_COLOURS, mergeAt, swatch } from "../model/style";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type CellStyle, type Sheet, type Workbook } from "../model/types";
import { validationAt } from "../model/validation";
import { PALETTES, deriveTokens } from "../theme/palettes";
import "./print.css";

/**
 * Print / PDF: a clean, light, print-only layout of the sheet(s) as HTML
 * tables (sharp text at any zoom), charts rendered as images below. macOS's
 * print panel then offers paper, margins and "Save as PDF".
 */

export interface PrintOptions {
  scope: "sheet" | "all" | "selection";
  landscape: boolean;
  /** Shrink wide sheets to the page width. */
  fit: boolean;
  gridlines: boolean;
}

const T = deriveTokens(PALETTES[0].light, "light");
const MM = 96 / 25.4;
const pageWidth = (landscape: boolean) => Math.floor(((landscape ? 297 : 210) - 24) * MM);

const FONT = { sans: '"Inter Variable", -apple-system, sans-serif', serif: '"Source Serif 4 Variable", Georgia, serif', mono: '"JetBrains Mono Variable", Menlo, monospace' };

/** Rows/columns that hold anything worth printing. */
export function usedRange(sheet: Sheet): Range | null {
  let r1 = -1;
  let c1 = -1;
  for (const [k, cell] of Object.entries(sheet.cells)) {
    if (!cell.raw && !cell.style?.fill && !cell.style?.border) continue;
    const p = parseKey(k);
    r1 = Math.max(r1, p.r);
    c1 = Math.max(c1, p.c);
  }
  for (const m of sheet.merges) {
    r1 = Math.max(r1, m.r1);
    c1 = Math.max(c1, m.c1);
  }
  return r1 < 0 ? null : { r0: 0, c0: 0, r1: Math.min(r1, MAX_ROWS - 1), c1: Math.min(c1, MAX_COLS - 1) };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function sheetTable(sheet: Sheet, range: Range, o: PrintOptions): { table: HTMLTableElement; width: number } {
  const cols = new Axis(MAX_COLS, DEFAULT_COL_WIDTH, sheet.colWidths);
  const rows = new Axis(MAX_ROWS, DEFAULT_ROW_HEIGHT, sheet.rowHeights);
  const hidden = new Set(sheet.filter?.hidden ?? []);
  const cf = cfEvaluator(sheet);
  const table = el("table", `print-table${o.gridlines ? " has-grid" : ""}`);
  const colgroup = el("colgroup");
  let width = 0;
  for (let c = range.c0; c <= range.c1; c++) {
    const col = el("col");
    col.style.width = `${cols.size(c)}px`;
    width += cols.size(c);
    colgroup.append(col);
  }
  table.append(colgroup);
  table.style.width = `${width}px`;

  const body = el("tbody");
  for (let r = range.r0; r <= range.r1; r++) {
    if (hidden.has(r)) continue;
    const tr = el("tr");
    tr.style.height = `${rows.size(r)}px`;
    for (let c = range.c0; c <= range.c1; c++) {
      const m = sheet.merges.length ? mergeAt(sheet.merges, { r, c }) : undefined;
      if (m && (m.r0 !== r || m.c0 !== c)) {
        // Covered by a merge that starts above the printed range: print the anchor's look here.
        if (!(m.r0 < range.r0 && r === range.r0 && c === m.c0)) continue;
      }
      const td = el("td");
      if (m) {
        const cs = Math.min(m.c1, range.c1) - c + 1;
        let rs = 0;
        for (let rr = r; rr <= Math.min(m.r1, range.r1); rr++) if (!hidden.has(rr)) rs++;
        if (cs > 1) td.colSpan = cs;
        if (rs > 1) td.rowSpan = rs;
      }
      const cell = sheet.cells[cellKey(m?.r0 ?? r, m?.c0 ?? c)];
      const look = cf?.(m?.r0 ?? r, m?.c0 ?? c) ?? null;
      const st: CellStyle = { ...cell?.style, ...(look?.color && { color: look.color }), ...(look?.b && { b: true }) };
      const v = validationAt(sheet, { r, c });
      let kind: "number" | "text" | "bool" | "error" = "text";
      if (v?.kind === "checkbox" && isCheckboxValue(cell?.raw)) {
        td.textContent = cell?.raw.trim().toUpperCase() === "TRUE" ? "☑" : "☐";
        td.style.textAlign = "center";
        td.classList.add("print-box");
      } else if (cell?.raw) {
        const d = engine.display(sheet.id, m?.r0 ?? r, m?.c0 ?? c, cell);
        kind = d.kind;
        td.textContent = st.wrap ? d.text : d.text.split("\n")[0];
      }
      const s = td.style;
      if (st.b) s.fontWeight = "650";
      if (st.i) s.fontStyle = "italic";
      if (st.u || st.s) s.textDecoration = [st.u && "underline", st.s && "line-through"].filter(Boolean).join(" ");
      if (st.font && st.font !== "sans") s.fontFamily = FONT[st.font];
      if (st.size) s.fontSize = `${st.size}px`;
      s.color = kind === "error" ? T.danger : (swatch(TEXT_COLOURS, st.color, "light") ?? T.ink);
      const fill = swatch(FILL_COLOURS, look?.fill ?? st.fill, "light");
      if (look?.scale) {
        const strong = swatch(TEXT_COLOURS, look.scale.colour, "light")!;
        s.background = `color-mix(in srgb, ${strong} ${Math.round(6 + look.scale.ratio * 36)}%, white)`;
      } else if (fill) s.background = fill;
      if (look?.bar && look.bar.ratio > 0) {
        const strong = swatch(TEXT_COLOURS, look.bar.colour, "light")!;
        const pct = Math.round(look.bar.ratio * 100);
        s.backgroundImage = `linear-gradient(to right, color-mix(in srgb, ${strong} 32%, transparent) ${pct}%, transparent ${pct}%)`;
      }
      if (!td.classList.contains("print-box")) s.textAlign = st.h ?? (kind === "number" ? "right" : kind === "text" ? "left" : "center");
      s.verticalAlign = st.v === "top" ? "top" : st.v === "bottom" ? "bottom" : "middle";
      if (st.wrap) s.whiteSpace = "pre-wrap";
      const b = st.border;
      const line = `1px solid ${T.ink}`;
      if (b?.t) s.borderTop = line;
      if (b?.r) s.borderRight = line;
      if (b?.b) s.borderBottom = line;
      if (b?.l) s.borderLeft = line;
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
  return { table, width };
}

/** Charts as crisp images (2×), in their sheet order. */
function chartImages(sheet: Sheet): HTMLElement | null {
  if (!sheet.charts?.length) return null;
  const wrap = el("div", "print-charts");
  for (const spec of sheet.charts) {
    const data = chartData(sheet, spec.range);
    if (!data.series.length) continue;
    const fig = el("figure", "print-chart");
    fig.style.width = `${spec.w}px`;
    if (spec.title) fig.append(el("figcaption", undefined, spec.title));
    const canvas = el("canvas");
    const h = spec.h - (spec.title ? 34 : 18);
    // Logical size; Chart.js scales the backing store by devicePixelRatio (2× for print).
    canvas.width = spec.w - 24;
    canvas.height = h;
    const cfg = chartConfig(spec, data, T, "light", 2);
    const chart = new Chart(canvas, { ...cfg, options: { ...cfg.options, responsive: false, devicePixelRatio: 2 } } as typeof cfg);
    const img = el("img");
    img.src = canvas.toDataURL("image/png");
    img.style.width = `${spec.w - 24}px`;
    chart.destroy();
    fig.append(img);
    wrap.append(fig);
  }
  return wrap.childElementCount ? wrap : null;
}

/**
 * Lay out what will print in #print-root (hidden on screen). Returns how
 * many sheets made it in, so the caller can say when there's nothing to print.
 */
export function buildPrint(wb: Workbook, activeSheetId: string, selection: Range, o: PrintOptions): number {
  let root = document.getElementById("print-root");
  if (!root) {
    root = el("div");
    root.id = "print-root";
    document.body.append(root);
  }
  root.replaceChildren();
  let page = document.getElementById("print-page") as HTMLStyleElement | null;
  if (!page) {
    page = el("style");
    page.id = "print-page";
    document.head.append(page);
  }
  page.textContent = `@page { size: A4 ${o.landscape ? "landscape" : "portrait"}; margin: 12mm; }`;

  const sheets = o.scope === "all" ? wb.sheets.filter((s) => !s.hidden) : wb.sheets.filter((s) => s.id === activeSheetId);
  const avail = pageWidth(o.landscape);
  let count = 0;
  for (const sheet of sheets) {
    const range = o.scope === "selection" ? clampSelection(sheet, selection) : usedRange(sheet);
    const charts = o.scope === "selection" ? null : chartImages(sheet);
    if (!range && !charts) continue;
    const section = el("section", "print-sheet");
    section.append(el("header", "print-head", `${wb.name} · ${sheet.name}`));
    const block = el("div", "print-block");
    if (range) {
      const { table, width } = sheetTable(sheet, range, o);
      block.append(table);
      if (o.fit && width > avail) block.style.zoom = String(Math.max(0.3, avail / width));
    }
    section.append(block);
    if (charts) section.append(charts);
    root.append(section);
    count++;
  }
  return count;
}

function clampSelection(sheet: Sheet, sel: Range): Range | null {
  const used = usedRange(sheet);
  if (!used) return null;
  const r = { r0: sel.r0, c0: sel.c0, r1: Math.min(sel.r1, used.r1), c1: Math.min(sel.c1, used.c1) };
  return r.r1 < r.r0 || r.c1 < r.c0 ? null : r;
}
