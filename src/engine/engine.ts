import { DetailedCellError, HyperFormula, type RawCellContent } from "hyperformula";
import { parseKey, parseNumber } from "../model/address";
import { useWorkbook } from "../model/store";
import type { Cell, Workbook } from "../model/types";
import { formatNumber } from "./format";
import { registerPlugins, rewriteFormula } from "./plugins";

/**
 * Bridge between the workbook (source of truth: what people typed) and
 * HyperFormula (dependency graph + evaluation). After every workbook change
 * the engine applies only the cells that changed, using Immer's structural
 * sharing to diff cheaply.
 */

registerPlugins();

export type CellVal = number | string | boolean | null | { error: string };

export type DisplayKind = "number" | "text" | "bool" | "error";
export interface Display {
  text: string;
  kind: DisplayKind;
}

const CONFIG = {
  licenseKey: "gpl-v3",
  dateFormats: ["DD/MM/YYYY", "DD/MM/YY"],
  timeFormats: ["hh:mm", "hh:mm:ss"],
  currencySymbol: ["₹"],
  functionArgSeparator: ",",
  decimalSeparator: "." as const,
  thousandSeparator: "" as const,
  undoLimit: 0,
  precisionRounding: 10,
  smartRounding: true,
  useStats: false,
};

type YMD = { year: number; month: number; day: number };
type HM = { hours: number; minutes: number };

const pad = (n: number) => String(n).padStart(2, "0");
const inr2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Excel-like "General" for computed numbers: up to 10 significant digits. */
export function general(n: number): string {
  if (!Number.isFinite(n)) return "#NUM!";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e11 || abs < 1e-9) return n.toExponential(4).replace(/\.?0+e/, "e");
  if (Number.isInteger(n)) return String(n);
  return String(parseFloat(n.toPrecision(10)));
}

class Engine {
  readonly hf = HyperFormula.buildEmpty(CONFIG);
  private ids = new Map<string, number>();
  private prev: Workbook | null = null;

  private input(cell: Cell | undefined): RawCellContent {
    const raw = cell?.raw ?? "";
    if (raw === "") return null;
    if (cell?.style?.fmt === "text") return "'" + raw; // apostrophe = literal text
    if (raw.startsWith("=")) return rewriteFormula(raw);
    const n = parseNumber(raw);
    return n !== null ? n : raw;
  }

  sync(wb: Workbook) {
    if (wb === this.prev) return;
    const prev = this.prev;
    const live = new Set(wb.sheets.map((s) => s.id));

    this.hf.batch(() => {
      // Ordered passes so cross-sheet formulas always find the sheets they name:
      // removals → renames → additions → cell changes.
      for (const [sid, hid] of [...this.ids]) {
        if (!live.has(sid)) {
          this.hf.removeSheet(hid);
          this.ids.delete(sid);
        }
      }
      const before = new Map(prev?.sheets.map((s) => [s.id, s]) ?? []);
      for (const sheet of wb.sheets) {
        const id = this.ids.get(sheet.id);
        const old = before.get(sheet.id);
        if (id !== undefined && old && old.name !== sheet.name) {
          // Park on a temporary name first so swaps (A↔B) never collide.
          this.hf.renameSheet(id, `__sankhya_${sheet.id}`);
        }
      }
      for (const sheet of wb.sheets) {
        const id = this.ids.get(sheet.id);
        if (id !== undefined && this.hf.getSheetName(id) !== sheet.name) this.hf.renameSheet(id, sheet.name);
      }
      const fresh = new Set<string>();
      for (const sheet of wb.sheets) {
        if (this.ids.has(sheet.id)) continue;
        this.ids.set(sheet.id, this.hf.getSheetId(this.hf.addSheet(sheet.name))!);
        fresh.add(sheet.id);
      }
      for (const sheet of wb.sheets) {
        const id = this.ids.get(sheet.id)!;
        const old = fresh.has(sheet.id) ? undefined : before.get(sheet.id);
        if (old?.cells === sheet.cells) continue;
        const oldCells = old?.cells ?? {};
        for (const k of new Set([...Object.keys(oldCells), ...Object.keys(sheet.cells)])) {
          const a = oldCells[k];
          const b = sheet.cells[k];
          // Style-only edits don't touch the engine (unless "Text" format changes how input parses).
          if (a === b || (a?.raw === b?.raw && (a?.style?.fmt === "text") === (b?.style?.fmt === "text"))) continue;
          const p = parseKey(k);
          this.hf.setCellContents({ sheet: id, row: p.r, col: p.c }, [[this.input(b)]]);
        }
      }
    });
    this.prev = wb;
  }

  private addr(sheetId: string, r: number, c: number) {
    const sheet = this.ids.get(sheetId);
    return sheet === undefined ? null : { sheet, row: r, col: c };
  }

  /** Computed value for sorting, filtering and rules: errors come back as { error }. */
  value(sheetId: string, r: number, c: number): CellVal {
    const a = this.addr(sheetId, r, c);
    if (!a) return null;
    const v = this.hf.getCellValue(a);
    if (v instanceof DetailedCellError) return { error: v.value };
    return v as number | string | boolean | null;
  }

  /** HyperFormula's detailed type ("NUMBER_DATE", "NUMBER_PERCENT", …) for exports. */
  valueType(sheetId: string, r: number, c: number): string {
    const a = this.addr(sheetId, r, c);
    return a ? String(this.hf.getCellValueDetailedType(a)) : "EMPTY";
  }

  /** Numeric value of a cell (for the status bar), or null. */
  number(sheetId: string, r: number, c: number): number | null {
    const a = this.addr(sheetId, r, c);
    if (!a) return null;
    const v = this.hf.getCellValue(a);
    return typeof v === "number" ? v : null;
  }

  /** What a cell shows: formatted per its number format, else as typed / General. */
  display(sheetId: string, r: number, c: number, cell: Cell): Display {
    const raw = cell.raw;
    const a = this.addr(sheetId, r, c);
    if (!a || raw === "") return { text: raw, kind: "text" };
    const v = this.hf.getCellValue(a);
    const formula = raw.startsWith("=");

    if (v instanceof DetailedCellError) return { text: v.value, kind: "error" };
    if (typeof v === "boolean") return { text: v ? "TRUE" : "FALSE", kind: "bool" };
    if (typeof v === "number") {
      const custom = formatNumber(v, cell.style);
      if (custom !== null) return { text: custom, kind: "number" };
      if (!formula) return { text: raw.trim(), kind: "number" };
      return { text: this.formatNumber(v, this.hf.getCellValueDetailedType(a)), kind: "number" };
    }
    if (v === null) return { text: "", kind: "text" };
    return { text: String(v).split("\n")[0], kind: "text" };
  }

  private formatNumber(v: number, type: string): string {
    switch (type) {
      case "NUMBER_DATE": {
        const d = this.hf.numberToDate(v) as YMD;
        return `${pad(d.day)}/${pad(d.month)}/${d.year}`;
      }
      case "NUMBER_DATETIME": {
        const d = this.hf.numberToDateTime(v) as YMD & HM;
        return `${pad(d.day)}/${pad(d.month)}/${d.year} ${pad(d.hours)}:${pad(d.minutes)}`;
      }
      case "NUMBER_TIME": {
        const t = this.hf.numberToTime(v) as HM;
        return `${pad(t.hours)}:${pad(t.minutes)}`;
      }
      case "NUMBER_PERCENT":
        return `${general(v * 100)}%`;
      case "NUMBER_CURRENCY":
        return `₹${inr2.format(v)}`;
      default:
        return general(v);
    }
  }
}

export const engine = new Engine();

// Keep the engine in step with the store. Zustand notifies synchronously, so
// values are fresh before React renders the change.
engine.sync(useWorkbook.getState().workbook);
useWorkbook.subscribe((s, prev) => {
  if (s.workbook !== prev.workbook) engine.sync(s.workbook);
});
