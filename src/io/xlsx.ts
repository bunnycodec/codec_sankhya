import type * as EJ from "exceljs";
import { engine } from "../engine/engine";
import { inputNumber, parseDate, serialToDate, serialToTime } from "../engine/format";
import { findRefs } from "../engine/refs";
import { MAX_COLS, MAX_ROWS, cellKey, colName, parseKey, parseNumber, type Range } from "../model/address";
import { listItems } from "../model/validation";
import { newSheet, uid } from "../model/store";
import { FILL_COLOURS, FONT_SIZES, TEXT_COLOURS, cleanStyle, swatch } from "../model/style";
import {
  DEFAULT_COL_WIDTH,
  type CellStyle,
  type CfRule,
  type Sheet,
  type Validation,
  type Workbook,
} from "../model/types";

/**
 * Excel (.xlsx) import and export via ExcelJS, loaded only when needed.
 * Values, formulas, formatting, sizes, merges, filters, conditional
 * formatting and validation travel both ways; charts stay in Sankhya
 * (ExcelJS can't write them).
 */

type ExcelJS = typeof EJ;
let lib: Promise<ExcelJS> | null = null;
const load = () =>
  (lib ??= import("exceljs").then((m) => ((m as unknown as { default?: ExcelJS }).default ?? m) as ExcelJS));

const EPOCH = Date.UTC(1899, 11, 30);
const argb = (hex: string) => "FF" + hex.replace("#", "").toUpperCase();
const pxToChars = (px: number) => Math.max(1, Math.round(((px - 5) / 7) * 100) / 100);
const charsToPx = (w: number) => Math.round(w * 7 + 5);

// ---------- export ----------

function numFmt(st: CellStyle | undefined, detected: string): string | undefined {
  const dp = st?.dp;
  const dec = (n: number) => (n > 0 ? "." + "0".repeat(n) : "");
  switch (st?.fmt) {
    case "number":
      return "#,##0" + dec(dp ?? 2);
    case "currency":
      return '"₹"#,##0' + dec(dp ?? 2);
    case "percent":
      return "0" + dec(dp ?? 0) + "%";
    case "date":
      return "dd/mm/yyyy";
    case "time":
      return "hh:mm";
    case "text":
      return "@";
  }
  // Typed dates / times / percentages keep looking the same in Excel.
  if (detected === "NUMBER_DATE") return "dd/mm/yyyy";
  if (detected === "NUMBER_DATETIME") return "dd/mm/yyyy hh:mm";
  if (detected === "NUMBER_TIME") return "hh:mm";
  if (detected === "NUMBER_PERCENT") return "0%";
  if (detected === "NUMBER_CURRENCY") return '"₹"#,##0.00';
  return undefined;
}

const absolute = (ref: string) => ref.replace(/(\$?)([A-Za-z]{1,2})(\$?)(\d+)/g, "$$$2$$$4");

function exportValidation(ws: EJ.Worksheet, v: Validation, wb: Workbook, sheet: Sheet) {
  const ref = rangeRef(v.range);
  const base = {
    allowBlank: true,
    showErrorMessage: true,
    errorStyle: v.strict ? "stop" : "warning",
  };
  const between = (lo?: string, hi?: string, conv: (s: string) => number | null = inputNumber) => {
    const a = lo ? conv(lo) : null;
    const b = hi ? conv(hi) : null;
    if (a !== null && b !== null) return { operator: "between" as const, formulae: [a, b] };
    if (a !== null) return { operator: "greaterThanOrEqual" as const, formulae: [a] };
    if (b !== null) return { operator: "lessThanOrEqual" as const, formulae: [b] };
    return { operator: "between" as const, formulae: [-1e15, 1e15] };
  };
  let dv: EJ.DataValidation | null = null;
  switch (v.kind) {
    case "list": {
      const src = v.source ?? "";
      const formula = src.startsWith("=") ? absolute(src.slice(1)) : `"${listItems(wb, sheet, v).join(",").replace(/"/g, "")}"`;
      dv = { type: "list", formulae: [formula], ...base };
      break;
    }
    case "checkbox":
      dv = { type: "list", formulae: ['"TRUE,FALSE"'], ...base };
      break;
    case "number":
      dv = { type: v.whole ? "whole" : "decimal", ...between(v.min, v.max), ...base };
      break;
    case "date": {
      const b = between(v.min, v.max);
      dv = { type: "date", ...b, formulae: b.formulae.map((n) => new Date(EPOCH + n * 86_400_000)), ...base };
      break;
    }
    case "length":
      dv = { type: "textLength", ...between(v.min, v.max), ...base };
      break;
  }
  if (dv) (ws as unknown as { dataValidations: { add: (a: string, d: EJ.DataValidation) => void } }).dataValidations.add(ref, dv);
}

const rangeRef = (r: Range) => {
  const a = `${colName(r.c0)}${r.r0 + 1}`;
  return r.r0 === r.r1 && r.c0 === r.c1 ? a : `${a}:${colName(r.c1)}${r.r1 + 1}`;
};

function exportRule(rule: CfRule, priority: number): EJ.ConditionalFormattingRule | null {
  const top = `${colName(rule.range.c0)}${rule.range.r0 + 1}`;
  const style: Partial<EJ.Style> = {};
  if (rule.style.fill) style.fill = { type: "pattern", pattern: "solid", bgColor: { argb: argb(swatch(FILL_COLOURS, rule.style.fill, "light")!) } };
  if (rule.style.color || rule.style.b)
    style.font = { ...(rule.style.color && { color: { argb: argb(swatch(TEXT_COLOURS, rule.style.color, "light")!) } }), ...(rule.style.b && { bold: true }) };
  const val = (s?: string) => {
    const n = inputNumber(s ?? "");
    return n !== null ? n : `"${(s ?? "").replace(/"/g, '""')}"`;
  };
  const expr = (f: string): EJ.ConditionalFormattingRule => ({ type: "expression", formulae: [f], style, priority });
  switch (rule.kind) {
    case "gt":
    case "lt":
    case "eq":
    case "ne": {
      const operator = ({ gt: "greaterThan", lt: "lessThan", eq: "equal", ne: "notEqual" } as const)[rule.kind];
      // ExcelJS writes any Excel operator; its typings list only four.
      return { type: "cellIs", operator: operator as "equal", formulae: [val(rule.a)], style, priority };
    }
    case "between":
      return { type: "cellIs", operator: "between", formulae: [val(rule.a), val(rule.b)], style, priority };
    case "contains":
      return { type: "containsText", operator: "containsText", text: rule.a ?? "", style, priority };
    case "overdue":
      return expr(`AND(ISNUMBER(${top}),${top}<TODAY())`);
    case "today":
      return { type: "timePeriod", timePeriod: "today", style, priority };
    case "next7":
      return expr(`AND(ISNUMBER(${top}),${top}>=TODAY(),${top}<=TODAY()+7)`);
    case "blank":
      return expr(`LEN(TRIM(${top}))=0`);
    case "notblank":
      return expr(`LEN(TRIM(${top}))>0`);
    case "duplicate":
      return expr(`AND(${top}<>"",COUNTIF(${absolute(rangeRef(rule.range))},${top})>1)`);
    case "bar":
      return {
        type: "dataBar",
        cfvo: [{ type: "min" }, { type: "max" }],
        color: { argb: argb(swatch(TEXT_COLOURS, rule.style.fill ?? "teal", "light")!) },
        priority,
      } as EJ.ConditionalFormattingRule;
    case "scale":
      return {
        type: "colorScale",
        cfvo: [{ type: "min" }, { type: "max" }],
        color: [{ argb: "FFFFFFFF" }, { argb: argb(swatch(TEXT_COLOURS, rule.style.fill ?? "teal", "light")!) }],
        priority,
      };
  }
}

export interface ExportResult {
  data: Uint8Array;
  notes: string[];
}

export async function exportXlsx(wb: Workbook): Promise<ExportResult> {
  const X = await load();
  const book = new X.Workbook();
  book.creator = "Sankhya";
  const notes: string[] = [];
  let charts = 0;

  for (const sheet of wb.sheets) {
    const ws = book.addWorksheet(sheet.name, {
      properties: { tabColor: { argb: argb(sheet.colour) } },
      state: sheet.hidden ? "hidden" : "visible",
      views: [{ showGridLines: sheet.gridlines !== false, zoomScale: Math.round((sheet.zoom ?? 1) * 100) }],
    });
    for (const [c, w] of Object.entries(sheet.colWidths)) ws.getColumn(Number(c) + 1).width = pxToChars(w);
    for (const [r, h] of Object.entries(sheet.rowHeights)) ws.getRow(Number(r) + 1).height = Math.round(h * 0.75 * 100) / 100;

    for (const [k, cell] of Object.entries(sheet.cells)) {
      const p = parseKey(k);
      const xc = ws.getCell(p.r + 1, p.c + 1);
      const raw = cell.raw;
      const st = cell.style;
      if (raw.startsWith("=")) {
        const v = engine.value(sheet.id, p.r, p.c);
        const result = v !== null && typeof v !== "object" ? v : undefined;
        xc.value = { formula: raw.slice(1), ...(result !== undefined && { result }) } as EJ.CellFormulaValue;
      } else if (raw !== "") {
        const v = st?.fmt === "text" ? raw : engine.value(sheet.id, p.r, p.c);
        xc.value = typeof v === "number" || typeof v === "boolean" ? v : raw;
      }
      const fmt = raw ? numFmt(st, engine.valueType(sheet.id, p.r, p.c)) : numFmt(st, "");
      if (fmt) xc.numFmt = fmt;
      if (!st) continue;
      if (st.b || st.i || st.u || st.s || st.size || st.color || st.font)
        xc.font = {
          name: st.font === "serif" ? "Georgia" : st.font === "mono" ? "Menlo" : "Inter",
          size: st.size ?? 13,
          ...(st.b && { bold: true }),
          ...(st.i && { italic: true }),
          ...(st.u && { underline: true }),
          ...(st.s && { strike: true }),
          ...(st.color && { color: { argb: argb(swatch(TEXT_COLOURS, st.color, "light")!) } }),
        };
      if (st.fill) xc.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(swatch(FILL_COLOURS, st.fill, "light")!) } };
      if (st.h || st.v || st.wrap)
        xc.alignment = { ...(st.h && { horizontal: st.h }), ...(st.v && { vertical: st.v }), ...(st.wrap && { wrapText: true }) };
      if (st.border) {
        const thin = { style: "thin" as const, color: { argb: "FF1B2328" } };
        xc.border = { ...(st.border.t && { top: thin }), ...(st.border.r && { right: thin }), ...(st.border.b && { bottom: thin }), ...(st.border.l && { left: thin }) };
      }
    }

    for (const m of sheet.merges) ws.mergeCells(m.r0 + 1, m.c0 + 1, m.r1 + 1, m.c1 + 1);
    if (sheet.filter) ws.autoFilter = rangeRef(sheet.filter.range);
    sheet.validations?.forEach((v) => exportValidation(ws, v, wb, sheet));
    sheet.rules?.forEach((rule, i) => {
      const x = exportRule(rule, i + 1);
      if (x) ws.addConditionalFormatting({ ref: rangeRef(rule.range), rules: [x] });
    });
    charts += sheet.charts?.length ?? 0;
  }
  if (charts) notes.push(`${charts} chart${charts > 1 ? "s" : ""} stay in Sankhya (Excel files from Sankhya don't include charts)`);
  const buf = await book.xlsx.writeBuffer();
  return { data: new Uint8Array(buf as ArrayBuffer), notes };
}

// ---------- import ----------

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function hsl(hex: string): Hsl | null {
  const m = /^(?:FF)?([0-9A-F]{6})$/i.exec(hex.replace("#", ""));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l };
}

const HUES: [string, number][] = [
  ["coral", 12],
  ["amber", 45],
  ["green", 130],
  ["teal", 180],
  ["blue", 215],
  ["violet", 260],
  ["rose", 335],
];

/** An Excel colour → the nearest semantic swatch (or none for white/black/grey ink). */
function nearestSwatch(argbHex: string | undefined, kind: "fill" | "text"): string | undefined {
  if (!argbHex) return undefined;
  const c = hsl(argbHex);
  if (!c) return undefined;
  if (c.s < 0.15) {
    if (kind === "fill") return c.l > 0.97 ? undefined : "slate";
    return c.l < 0.3 ? undefined : "muted";
  }
  if (kind === "text" && c.l < 0.18) return undefined;
  let best = HUES[0][0];
  let dist = 999;
  for (const [id, h] of HUES) {
    const d = Math.min(Math.abs(c.h - h), 360 - Math.abs(c.h - h));
    if (d < dist) [best, dist] = [id, d];
  }
  return best;
}

const nearestSize = (n: number) => FONT_SIZES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), 13);

function fmtFrom(numFmt: string | undefined): Pick<CellStyle, "fmt" | "dp"> {
  if (!numFmt || numFmt === "General") return {};
  const f = numFmt.replace(/"[^"]*"|\[[^\]]*\]|\\./g, (m) => (/[₹$€£]/.test(m) ? "₹" : ""));
  const dp = (/\.(0+)/.exec(f)?.[1].length ?? 0) as number;
  if (f === "@") return { fmt: "text" };
  if (/%/.test(f)) return { fmt: "percent", ...(dp && { dp }) };
  if (/[₹$€£]/.test(f)) return { fmt: "currency", ...(dp !== 2 && { dp }) };
  if (/[dy]/i.test(f)) return { fmt: "date" };
  if (/h/i.test(f) && /m/i.test(f)) return { fmt: "time" };
  if (/[#0]/.test(f) && (f.includes(",") || dp)) return { fmt: "number", ...(dp !== 2 && { dp }) };
  return {};
}

function argbOf(c: Partial<EJ.Color> | undefined): string | undefined {
  return c && typeof c.argb === "string" ? c.argb : undefined;
}

function styleFrom(xc: EJ.Cell): CellStyle | undefined {
  const st: CellStyle = { ...fmtFrom(xc.numFmt) };
  const f = xc.font;
  if (f) {
    if (f.bold) st.b = true;
    if (f.italic) st.i = true;
    if (f.underline) st.u = true;
    if (f.strike) st.s = true;
    if (f.size && Math.round(f.size) !== 11 && Math.round(f.size) !== 13) st.size = nearestSize(f.size);
    const name = (f.name ?? "").toLowerCase();
    if (/mono|courier|menlo|consol/.test(name)) st.font = "mono";
    else if (/serif|times|georgia|cambria|garamond/.test(name) && !/sans/.test(name)) st.font = "serif";
    const col = nearestSwatch(argbOf(f.color), "text");
    if (col) st.color = col;
  }
  const fill = xc.fill as EJ.FillPattern | undefined;
  if (fill?.type === "pattern" && fill.pattern === "solid") {
    const col = nearestSwatch(argbOf(fill.fgColor), "fill");
    if (col) st.fill = col;
  }
  const a = xc.alignment;
  if (a) {
    if (a.horizontal === "left" || a.horizontal === "center" || a.horizontal === "right") st.h = a.horizontal;
    if (a.horizontal === "centerContinuous") st.h = "center";
    if (a.vertical === "top" || a.vertical === "bottom") st.v = a.vertical;
    if (a.vertical === "middle") st.v = undefined;
    if (a.wrapText) st.wrap = true;
  }
  const b = xc.border;
  if (b && (b.top?.style || b.right?.style || b.bottom?.style || b.left?.style))
    st.border = { ...(b.top?.style && { t: true }), ...(b.right?.style && { r: true }), ...(b.bottom?.style && { b: true }), ...(b.left?.style && { l: true }) };
  return cleanStyle(st);
}

function serialOf(d: Date): number {
  return (d.getTime() - EPOCH) / 86_400_000;
}

/** What a person would have typed to get this Excel cell. */
function rawFrom(xc: EJ.Cell, style: CellStyle | undefined): { raw: string; style: CellStyle | undefined } {
  const v = xc.value as EJ.CellValue;
  if (v === null || v === undefined) return { raw: "", style };
  if (typeof v === "number") return { raw: String(v), style };
  if (typeof v === "boolean") return { raw: v ? "TRUE" : "FALSE", style };
  if (typeof v === "string") {
    // Text that would otherwise read as a number or date stays text.
    const looksNumeric = parseNumber(v) !== null || parseDate(v) !== null;
    return { raw: v, style: looksNumeric && style?.fmt !== "text" ? { ...style, fmt: "text" } : style };
  }
  if (v instanceof Date) {
    const s = serialOf(v);
    if (s < 1 && s >= 0) return { raw: serialToTime(s), style: { ...style, fmt: style?.fmt ?? "time" } };
    return { raw: serialToDate(s), style: style?.fmt === "date" ? style : { ...style, fmt: "date" } };
  }
  if ("formula" in v || "sharedFormula" in v) {
    const f = xc.formula;
    if (f) return { raw: "=" + f, style };
    const r = (v as EJ.CellFormulaValue).result;
    return { raw: r === undefined || r === null ? "" : r instanceof Date ? serialToDate(serialOf(r)) : typeof r === "object" ? String((r as { error: string }).error) : String(r), style };
  }
  if ("richText" in v) return { raw: v.richText.map((t) => t.text).join(""), style };
  if ("hyperlink" in v) return { raw: String((v as EJ.CellHyperlinkValue).text ?? ""), style };
  if ("error" in v) return { raw: String(v.error), style };
  return { raw: String(v), style };
}

/** Group per-cell validations (ExcelJS expands ranges) back into rectangles. */
function importValidations(ws: EJ.Worksheet, sheet: Sheet) {
  const model = (ws as unknown as { dataValidations: { model: Record<string, EJ.DataValidation | undefined> } }).dataValidations.model;
  const groups = new Map<EJ.DataValidation, Range>();
  for (const [addr, dv] of Object.entries(model)) {
    if (!dv) continue;
    const ref = findRefs("=" + addr)[0];
    if (!ref) continue;
    const g = groups.get(dv);
    const r = ref.range;
    groups.set(dv, g ? { r0: Math.min(g.r0, r.r0), c0: Math.min(g.c0, r.c0), r1: Math.max(g.r1, r.r1), c1: Math.max(g.c1, r.c1) } : r);
  }
  const out: Validation[] = [];
  for (const [dv, range0] of groups) {
    const range = { ...range0, r1: Math.min(range0.r1, MAX_ROWS - 1), c1: Math.min(range0.c1, MAX_COLS - 1) };
    if (range.r0 >= MAX_ROWS || range.c0 >= MAX_COLS) continue;
    const strict = !dv.errorStyle || dv.errorStyle === "stop";
    const f = dv.formulae ?? [];
    const lims = (conv: (x: unknown) => string) => {
      const op = dv.operator ?? "between";
      if (op === "between") return { min: conv(f[0]), max: conv(f[1]) };
      if (op === "greaterThan" || op === "greaterThanOrEqual") return { min: conv(f[0]) };
      if (op === "lessThan" || op === "lessThanOrEqual") return { max: conv(f[0]) };
      return {};
    };
    const num = (x: unknown) => (x === undefined || x === null || Math.abs(Number(x)) >= 1e15 ? "" : String(x));
    const date = (x: unknown) => (x instanceof Date ? serialToDate(serialOf(x)) : typeof x === "number" ? serialToDate(x) : "");
    const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== "" && x !== undefined)) as Partial<T>;
    if (dv.type === "list") {
      const src = String(f[0] ?? "");
      if (src.startsWith('"')) {
        const items = src.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
        if (items.length === 2 && items.every((s) => /^(true|false)$/i.test(s))) out.push({ id: uid(), range, kind: "checkbox", strict: true });
        else out.push({ id: uid(), range, kind: "list", source: items.join("\n"), strict });
      } else if (src) out.push({ id: uid(), range, kind: "list", source: "=" + src.replace(/\$/g, ""), strict });
    } else if (dv.type === "whole" || dv.type === "decimal")
      out.push({ id: uid(), range, kind: "number", ...clean(lims(num)), ...(dv.type === "whole" && { whole: true }), strict });
    else if (dv.type === "date") out.push({ id: uid(), range, kind: "date", ...clean(lims(date)), strict });
    else if (dv.type === "textLength") out.push({ id: uid(), range, kind: "length", ...clean(lims(num)), strict });
  }
  if (out.length) sheet.validations = out;
}

function importRules(ws: EJ.Worksheet, sheet: Sheet) {
  const list = (ws as unknown as { conditionalFormattings?: EJ.ConditionalFormattingOptions[] }).conditionalFormattings ?? [];
  const out: CfRule[] = [];
  for (const cf of list) {
    const ref = findRefs("=" + cf.ref.split(/\s+/)[0])[0];
    if (!ref) continue;
    const range = { ...ref.range, r1: Math.min(ref.range.r1, MAX_ROWS - 1), c1: Math.min(ref.range.c1, MAX_COLS - 1) };
    for (const rule of [...cf.rules].sort((a, b) => a.priority - b.priority)) {
      const st = rule.style;
      const fill = nearestSwatch(argbOf((st?.fill as EJ.FillPattern | undefined)?.bgColor) ?? argbOf((st?.fill as EJ.FillPattern | undefined)?.fgColor), "fill");
      const color = nearestSwatch(argbOf(st?.font?.color), "text");
      const style: CfRule["style"] = { ...(fill && { fill }), ...(color && { color }), ...(st?.font?.bold && { b: true }) };
      if (!style.fill && !style.color && !style.b) style.fill = "amber";
      const str = (x: unknown) => String(x ?? "").replace(/^"|"$/g, "");
      const push = (r: Omit<CfRule, "id" | "range">) => out.push({ id: uid(), range, ...r });
      if (rule.type === "cellIs") {
        const f = rule.formulae ?? [];
        const kind = ({ greaterThan: "gt", lessThan: "lt", equal: "eq", notEqual: "ne", between: "between" } as Record<string, CfRule["kind"]>)[rule.operator ?? ""];
        if (kind) push({ kind, a: str(f[0]), ...(kind === "between" && { b: str(f[1]) }), style });
      } else if (rule.type === "containsText") {
        if (rule.operator === "containsBlanks") push({ kind: "blank", style });
        else if (rule.operator === "notContainsBlanks") push({ kind: "notblank", style });
        else if (rule.text) push({ kind: "contains", a: rule.text, style });
      } else if (rule.type === "timePeriod" && rule.timePeriod === "today") push({ kind: "today", style });
      else if (rule.type === "dataBar") push({ kind: "bar", style: { fill: nearestSwatch(argbOf((rule as { color?: Partial<EJ.Color> }).color), "text") ?? "teal" } });
      else if (rule.type === "colorScale") push({ kind: "scale", style: { fill: nearestSwatch(argbOf(rule.color?.at(-1)), "text") ?? "teal" } });
      else if (rule.type === "expression") {
        const f = String(rule.formulae?.[0] ?? "").toUpperCase();
        if (/COUNTIF\(.*\)>1/.test(f)) push({ kind: "duplicate", style });
        else if (/<TODAY\(\)/.test(f)) push({ kind: "overdue", style });
        else if (/LEN\(TRIM\(.*\)\)=0/.test(f)) push({ kind: "blank", style });
      }
    }
  }
  if (out.length) sheet.rules = out;
}

export interface ImportResult {
  workbook: Workbook;
  notes: string[];
}

export async function importXlsx(data: Uint8Array, name: string): Promise<ImportResult> {
  const X = await load();
  const book = new X.Workbook();
  await book.xlsx.load(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  const notes: string[] = [];
  let clipped = false;
  const sheets: Sheet[] = [];

  book.eachSheet((ws) => {
    const sheet: Sheet = { ...newSheet(sheets.length), name: ws.name.slice(0, 31) };
    const tab = argbOf(ws.properties?.tabColor);
    if (tab && /^FF[0-9A-F]{6}$/i.test(tab)) sheet.colour = "#" + tab.slice(2);
    if (ws.state === "hidden" || ws.state === "veryHidden") sheet.hidden = true;
    const view = ws.views?.[0];
    if (view && view.showGridLines === false) sheet.gridlines = false;

    ws.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn > MAX_ROWS) return void (clipped = true);
      if (row.height && Math.abs(row.height - 15) > 0.5) sheet.rowHeights[rn - 1] = Math.max(18, Math.round(row.height / 0.75));
      row.eachCell({ includeEmpty: false }, (xc, cn) => {
        if (cn > MAX_COLS) return void (clipped = true);
        if (xc.isMerged && xc.master !== xc) return;
        const { raw, style } = rawFrom(xc, styleFrom(xc));
        if (raw === "" && !style) return;
        sheet.cells[cellKey(rn - 1, cn - 1)] = style ? { raw, style } : { raw };
      });
    });
    for (let c = 1; c <= Math.min(ws.columnCount, MAX_COLS); c++) {
      const w = ws.getColumn(c).width;
      if (w && Math.abs(charsToPx(w) - DEFAULT_COL_WIDTH) > 2) sheet.colWidths[c - 1] = Math.max(32, charsToPx(w));
    }
    const merges = Object.values((ws as unknown as { _merges: Record<string, { top: number; left: number; bottom: number; right: number }> })._merges ?? {});
    sheet.merges = merges
      .filter((m) => m.top <= MAX_ROWS && m.left <= MAX_COLS)
      .map((m) => ({ r0: m.top - 1, c0: m.left - 1, r1: Math.min(MAX_ROWS, m.bottom) - 1, c1: Math.min(MAX_COLS, m.right) - 1 }));
    const af = ws.autoFilter as string | { from: string; to: string } | undefined;
    const afRef = typeof af === "string" ? af : af && typeof af.from === "string" ? `${af.from}:${af.to}` : null;
    const fr = afRef ? findRefs("=" + afRef.replace(/\$/g, ""))[0] : null;
    if (fr) sheet.filter = { range: fr.range, columns: {}, hidden: [] };
    try {
      importValidations(ws, sheet);
    } catch {
      notes.push(`Some validation on “${ws.name}” couldn't be read`);
    }
    try {
      importRules(ws, sheet);
    } catch {
      notes.push(`Some conditional formatting on “${ws.name}” couldn't be read`);
    }
    sheets.push(sheet);
  });

  if (!sheets.length) sheets.push(newSheet(0));
  if (sheets.every((s) => s.hidden)) delete sheets[0].hidden;
  if (clipped) notes.push(`Only the first ${MAX_ROWS.toLocaleString("en-IN")} rows and ${MAX_COLS} columns were imported`);
  return { workbook: { id: uid(), name, sheets }, notes };
}
