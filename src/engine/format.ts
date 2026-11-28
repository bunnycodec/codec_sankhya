import type { CellStyle, NumFmt } from "../model/types";

/**
 * Number formats, Indian locale: 1,24,580.50 · ₹1,24,580.50 · 12.5% ·
 * DD/MM/YYYY · HH:MM. Dates are spreadsheet serials (day 0 = 30/12/1899,
 * HyperFormula's and Excel's convention).
 */

const groupers = new Map<number, Intl.NumberFormat>();
function grouped(n: number, dp: number): string {
  let f = groupers.get(dp);
  if (!f) {
    f = new Intl.NumberFormat("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });
    groupers.set(dp, f);
  }
  return f.format(n);
}

const pad = (n: number) => String(n).padStart(2, "0");
const EPOCH = Date.UTC(1899, 11, 30);

export function serialToDate(serial: number): string {
  const d = new Date(EPOCH + Math.floor(serial) * 86_400_000);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

export function serialToTime(serial: number): string {
  const mins = Math.round((serial - Math.floor(serial)) * 24 * 60) % (24 * 60);
  return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
}

export const DEFAULT_DP: Partial<Record<NumFmt, number>> = { number: 2, currency: 2, percent: 0 };

/** Format a numeric value per the cell's number format (null = not handled). */
export function formatNumber(v: number, style: CellStyle | undefined): string | null {
  const fmt = style?.fmt;
  if (!fmt || fmt === "general" || fmt === "text") return null;
  const dp = style?.dp ?? DEFAULT_DP[fmt] ?? 0;
  switch (fmt) {
    case "number":
      return grouped(v, dp);
    case "currency":
      return (v < 0 ? "-₹" : "₹") + grouped(Math.abs(v), dp);
    case "percent":
      return `${grouped(v * 100, dp)}%`;
    case "date":
      return serialToDate(v);
    case "time":
      return serialToTime(v);
  }
}

/** Decimal places currently shown in a number's text (for +/- decimals). */
export function shownDecimals(text: string): number {
  const m = /\.(\d+)/.exec(text.replace(/[^\d.]/g, ""));
  return m ? m[1].length : 0;
}

export const NUMBER_FORMATS: { id: NumFmt; label: string; example: string }[] = [
  { id: "general", label: "General", example: "1234.5" },
  { id: "number", label: "Number", example: "1,234.50" },
  { id: "currency", label: "Currency", example: "₹1,234.50" },
  { id: "percent", label: "Percent", example: "12%" },
  { id: "date", label: "Date", example: "25/12/2026" },
  { id: "time", label: "Time", example: "14:30" },
  { id: "text", label: "Text", example: "as typed" },
];

/** "25/12/2026", "25-12-26" → date serial (null if not a real date). */
export function parseDate(text: string): number | null {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\s*$/.exec(text);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (m[3].length === 2) year += year < 30 ? 2000 : 1900;
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  if (d.getUTCDate() !== day || d.getUTCMonth() !== month - 1) return null;
  return Math.round((t - EPOCH) / 86_400_000);
}

/** Today's date serial (local calendar day). */
export function todaySerial(now = new Date()): number {
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EPOCH) / 86_400_000);
}

/** A typed rule input as a number (plain, ₹, %, or a date) — null when it's text. */
export function inputNumber(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const pct = /%$/.test(t);
  const n = Number.isFinite(Number(t.replace(/[₹,%\s]/g, ""))) && /\d/.test(t) && /^[-+₹\d.,%\s]+$/.test(t) ? Number(t.replace(/[₹,%\s]/g, "")) : null;
  if (n !== null) return pct ? n / 100 : n;
  return parseDate(t);
}
