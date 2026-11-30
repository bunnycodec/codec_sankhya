import type { Pos, Range } from "./address";

export type NumFmt = "general" | "number" | "currency" | "percent" | "date" | "time" | "text";
export type FontFamily = "sans" | "serif" | "mono";
export type HAlign = "left" | "center" | "right";
export type VAlign = "top" | "middle" | "bottom";

/**
 * Per-cell formatting. Every field is optional; absent = default. Colours are
 * semantic names from the theme-aware swatch set (see style.ts), so a "teal"
 * fill reads well in both light and dark mode.
 */
export interface CellStyle {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  font?: FontFamily;
  size?: number;
  color?: string;
  fill?: string;
  h?: HAlign;
  v?: VAlign;
  wrap?: boolean;
  fmt?: NumFmt;
  /** Decimal places for number / currency / percent. */
  dp?: number;
  border?: { t?: boolean; r?: boolean; b?: boolean; l?: boolean };
}

/** A cell stores exactly what the person typed plus optional formatting. */
export interface Cell {
  raw: string;
  style?: CellStyle;
}

export interface Sheet {
  id: string;
  name: string;
  colour: string;
  /** Sparse: key "r,c" → cell. Cells with neither content nor style are absent. */
  cells: Record<string, Cell>;
  /** Sparse size overrides in CSS px; missing = default. */
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  /** Merged areas; the top-left cell holds the content. */
  merges: Range[];
  hidden?: boolean;
  /** Auto-filter: header row + data below, with per-column criteria (M8). */
  filter?: Filter;
  /** Conditional formatting rules, highest priority first. */
  rules?: CfRule[];
  /** Data validation: dropdown lists, checkboxes, number/date limits. */
  validations?: Validation[];
  /** Floating charts, drawn above the grid (later = on top). */
  charts?: ChartSpec[];
  /** View settings (not part of undo history). */
  gridlines?: boolean;
  zoom?: number;
}

// ---------- data tools ----------

/** A column filter hides rows whose shown value is in `exclude` ("" = blanks). */
export interface ColumnFilter {
  exclude: string[];
}

export interface Filter {
  /** r0 is the header row; data rows follow (the range grows as rows are added below). */
  range: Range;
  /** Keyed by absolute column index. */
  columns: Record<number, ColumnFilter>;
  /** Rows hidden when the filter was last applied (Excel-like: editing doesn't re-filter). */
  hidden: number[];
  /** Last sort, shown as an arrow on the header button. */
  sort?: { c: number; dir: "asc" | "desc" };
}

export type CfKind =
  | "gt"
  | "lt"
  | "between"
  | "eq"
  | "ne"
  | "contains"
  | "overdue"
  | "today"
  | "next7"
  | "blank"
  | "notblank"
  | "duplicate"
  | "bar"
  | "scale";

export interface CfRule {
  id: string;
  range: Range;
  kind: CfKind;
  /** Comparison inputs (as typed: numbers, dates or text). */
  a?: string;
  b?: string;
  /** Highlight applied when the condition holds (swatch ids). Bars/scales use `fill` as their colour. */
  style: { fill?: string; color?: string; b?: boolean };
}

export type ValidationKind = "list" | "checkbox" | "number" | "date" | "length";

export interface Validation {
  id: string;
  range: Range;
  kind: ValidationKind;
  /** list: items typed directly, or `=A2:A10` / `=Lists!A1:A5` taking values from cells. */
  source?: string;
  min?: string;
  max?: string;
  /** Whole numbers only (kind "number"). */
  whole?: boolean;
  /** true: refuse invalid input. false: accept but flag it. */
  strict: boolean;
}

export type ChartType = "bar" | "line" | "pie";

export interface ChartSpec {
  id: string;
  type: ChartType;
  /** Data: optional header row and label column, then numeric series in columns. */
  range: Range;
  title?: string;
  /** Position and size in sheet pixels (unzoomed), from the top-left of cell A1. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Bar: horizontal bars / stacked series. Line: filled area / smooth. Pie: doughnut. */
  horizontal?: boolean;
  stacked?: boolean;
  area?: boolean;
  smooth?: boolean;
  donut?: boolean;
  legend?: boolean;
  /** First series colour (swatch id); the rest follow the palette. */
  colour?: string;
}

export interface Workbook {
  id: string;
  name: string;
  sheets: Sheet[];
}

/** Active cell = anchor; the range spans anchor → focus. */
export interface Selection {
  anchor: Pos;
  focus: Pos;
  /** Earlier blocks kept with ⌘-click / ⌘-drag (the active block is anchor → focus). */
  more?: Range[];
}

export const DEFAULT_COL_WIDTH = 104;
export const DEFAULT_ROW_HEIGHT = 24;
export const MIN_COL_WIDTH = 32;
export const MIN_ROW_HEIGHT = 18;
export const DEFAULT_FONT_SIZE = 13;
