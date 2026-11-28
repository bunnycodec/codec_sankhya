import type { Draft } from "immer";
import { MAX_COLS, MAX_ROWS, cellKey, parseKey, type Pos, type Range } from "./address";
import type { Cell, CellStyle, Sheet } from "./types";

/**
 * Formatting vocabulary + pure helpers.
 * Swatches are semantic: each has a light- and dark-mode value so formatted
 * sheets stay calm and legible whichever appearance is active.
 */

export interface Swatch {
  id: string;
  label: string;
  light: string;
  dark: string;
}

export const TEXT_COLOURS: Swatch[] = [
  { id: "muted", label: "Muted", light: "#696E71", dark: "#9AA3A8" },
  { id: "teal", label: "Teal", light: "#1F7378", dark: "#5CC2C7" },
  { id: "green", label: "Green", light: "#2F7A4A", dark: "#7DCB96" },
  { id: "amber", label: "Amber", light: "#9A6B0A", dark: "#E7B95A" },
  { id: "coral", label: "Coral", light: "#B4472B", dark: "#F0907A" },
  { id: "rose", label: "Rose", light: "#B23A64", dark: "#EE8FB0" },
  { id: "violet", label: "Violet", light: "#6A4FC7", dark: "#B5A3F5" },
  { id: "blue", label: "Blue", light: "#2F62C4", dark: "#8AB0F5" },
];

export const FILL_COLOURS: Swatch[] = [
  { id: "slate", label: "Slate", light: "#EEF1F3", dark: "#243035" },
  { id: "teal", label: "Teal", light: "#DFF1F1", dark: "#173A3C" },
  { id: "green", label: "Green", light: "#E2F3E7", dark: "#1C3A26" },
  { id: "amber", label: "Amber", light: "#FBF0D5", dark: "#3E3216" },
  { id: "coral", label: "Coral", light: "#FBE5DE", dark: "#432419" },
  { id: "rose", label: "Rose", light: "#FBE3EC", dark: "#41202C" },
  { id: "violet", label: "Violet", light: "#ECE7FB", dark: "#2C2645" },
  { id: "blue", label: "Blue", light: "#E2EBFB", dark: "#1E2C47" },
];

export function swatch(list: Swatch[], id: string | undefined, mode: "light" | "dark"): string | undefined {
  const s = id ? list.find((x) => x.id === id) : undefined;
  return s ? s[mode] : undefined;
}

export const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32];

export const FONT_FAMILIES = [
  { id: "sans", label: "Inter", css: "var(--font-ui)" },
  { id: "serif", label: "Source Serif", css: "var(--font-serif)" },
  { id: "mono", label: "JetBrains Mono", css: "var(--font-mono)" },
] as const;

/** Remove default/empty fields so cells stay small and comparable. */
export function cleanStyle(s: CellStyle): CellStyle | undefined {
  const out: CellStyle = {};
  for (const [k, v] of Object.entries(s) as [keyof CellStyle, unknown][]) {
    if (v === undefined || v === false) continue;
    if (k === "border") {
      const b = v as NonNullable<CellStyle["border"]>;
      if (b.t || b.r || b.b || b.l) out.border = { ...(b.t && { t: true }), ...(b.r && { r: true }), ...(b.b && { b: true }), ...(b.l && { l: true }) };
      continue;
    }
    if (k === "fmt" && v === "general") continue;
    (out as Record<string, unknown>)[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Whole-row/column selections are clamped to the used area so formatting a
 * column never materialises 10,000 empty cells.
 */
export function clampToUsed(sheet: Sheet, r: Range): Range {
  let maxR = 0;
  let maxC = 0;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseKey(k);
    if (p.r > maxR) maxR = p.r;
    if (p.c > maxC) maxC = p.c;
  }
  return {
    ...r,
    r1: r.r1 === MAX_ROWS - 1 ? Math.max(r.r0, maxR) : r.r1,
    c1: r.c1 === MAX_COLS - 1 ? Math.max(r.c0, maxC) : r.c1,
  };
}

/** Apply a style change to each cell of a range (inside an Immer draft). */
export function styleRange(sheet: Draft<Sheet>, r: Range, fn: (s: CellStyle, p: Pos) => CellStyle) {
  for (let row = r.r0; row <= r.r1; row++) {
    for (let c = r.c0; c <= r.c1; c++) {
      const k = cellKey(row, c);
      const cell: Cell | undefined = sheet.cells[k];
      const next = cleanStyle(fn({ ...(cell?.style ?? {}) }, { r: row, c }));
      if (cell) {
        if (next) cell.style = next;
        else if (cell.style) delete cell.style;
        if (!cell.raw && !cell.style) delete sheet.cells[k];
      } else if (next) {
        sheet.cells[k] = { raw: "", style: next };
      }
    }
  }
}

export type BorderKind = "all" | "outline" | "bottom" | "none";

export function applyBorders(sheet: Draft<Sheet>, r: Range, kind: BorderKind) {
  styleRange(sheet, r, (s, p) => {
    const b = { ...(s.border ?? {}) };
    if (kind === "none") return { ...s, border: undefined };
    if (kind === "all") return { ...s, border: { t: true, r: true, b: true, l: true } };
    if (kind === "bottom") return p.r === r.r1 ? { ...s, border: { ...b, b: true } } : s;
    // outline
    if (p.r === r.r0) b.t = true;
    if (p.r === r.r1) b.b = true;
    if (p.c === r.c0) b.l = true;
    if (p.c === r.c1) b.r = true;
    return { ...s, border: b };
  });
}

// ---------- merges ----------

export const overlaps = (a: Range, b: Range) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;

export function mergeAt(merges: Range[], p: Pos): Range | undefined {
  return merges.find((m) => p.r >= m.r0 && p.r <= m.r1 && p.c >= m.c0 && p.c <= m.c1);
}

/** Grow a range until no merge is partly inside it (Excel's selection behaviour). */
export function expandForMerges(r: Range, merges: Range[]): Range {
  let out = { ...r };
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of merges) {
      if (!overlaps(out, m)) continue;
      const next = {
        r0: Math.min(out.r0, m.r0),
        c0: Math.min(out.c0, m.c0),
        r1: Math.max(out.r1, m.r1),
        c1: Math.max(out.c1, m.c1),
      };
      if (next.r0 !== out.r0 || next.c0 !== out.c0 || next.r1 !== out.r1 || next.c1 !== out.c1) {
        out = next;
        changed = true;
      }
    }
  }
  return out;
}
