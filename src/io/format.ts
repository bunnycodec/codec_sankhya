import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { cellKey } from "../model/address";
import type { Sheet, Workbook } from "../model/types";

/**
 * The .Sankhya file: gzipped JSON. It carries the workbook exactly as the
 * app holds it, the sheet that was open, and a tiny text preview so the home
 * screen can draw thumbnails without running the formula engine.
 */

export const FORMAT = "sankhya";
export const FORMAT_VERSION = 1;

export interface SankhyaFile {
  format: typeof FORMAT;
  version: number;
  savedAt: number;
  workbook: Workbook;
  activeSheetId?: string;
  /** Displayed values of the first visible sheet's top-left corner. */
  preview?: string[][];
}

export function encode(file: Omit<SankhyaFile, "format" | "version" | "savedAt">): Uint8Array {
  const body: SankhyaFile = { format: FORMAT, version: FORMAT_VERSION, savedAt: Date.now(), ...file };
  return gzipSync(strToU8(JSON.stringify(body)), { level: 6 });
}

export class FileFormatError extends Error {}

export function decode(bytes: Uint8Array): SankhyaFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(gunzipSync(bytes)));
  } catch {
    throw new FileFormatError("This file isn't a readable Sankhya workbook");
  }
  const f = parsed as SankhyaFile;
  if (f?.format !== FORMAT || !f.workbook?.sheets?.length) throw new FileFormatError("This file isn't a Sankhya workbook");
  if (f.version > FORMAT_VERSION) throw new FileFormatError("This workbook was saved by a newer version of Sankhya");
  // Older/partial sheets get today's defaults.
  for (const s of f.workbook.sheets as Partial<Sheet>[]) {
    s.cells ??= {};
    s.colWidths ??= {};
    s.rowHeights ??= {};
    s.merges ??= [];
  }
  return f;
}

/** Top-left preview grid (rows × cols) of displayed values. */
export function makePreview(sheet: Sheet, show: (r: number, c: number) => string, rows = 12, cols = 6): string[][] {
  const out: string[][] = [];
  for (let r = 0; r < rows; r++) {
    const line: string[] = [];
    for (let c = 0; c < cols; c++) line.push(sheet.cells[cellKey(r, c)]?.raw ? show(r, c) : "");
    out.push(line);
  }
  while (out.length && out[out.length - 1].every((v) => !v)) out.pop();
  return out;
}
