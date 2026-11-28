import { engine } from "../engine/engine";
import { cellKey, parseKey, type Pos } from "./address";
import { useWorkbook } from "./store";
import type { Workbook } from "./types";

/**
 * Find & replace. A cell matches when what it shows, or what was typed
 * (the formula, for formula cells), contains the query. Replacing edits
 * what was typed, so formulas and numbers stay live. Hidden sheets are
 * skipped.
 */

export interface FindOptions {
  query: string;
  matchCase: boolean;
  /** The whole cell must equal the query. */
  wholeCell: boolean;
  allSheets: boolean;
}

export interface Match extends Pos {
  sheetId: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcher(o: FindOptions): ((text: string) => boolean) | null {
  if (!o.query) return null;
  const q = o.matchCase ? o.query : o.query.toLowerCase();
  return (text) => {
    const t = o.matchCase ? text : text.toLowerCase();
    return o.wholeCell ? t.trim() === q.trim() : t.includes(q);
  };
}

/** Every match, sheet by sheet (current sheet only unless allSheets), row by row. */
export function findAll(wb: Workbook, activeSheetId: string, o: FindOptions): Match[] {
  const test = matcher(o);
  if (!test) return [];
  const out: Match[] = [];
  const sheets = o.allSheets ? wb.sheets.filter((s) => !s.hidden || s.id === activeSheetId) : wb.sheets.filter((s) => s.id === activeSheetId);
  for (const sheet of sheets) {
    const found: Match[] = [];
    for (const [k, cell] of Object.entries(sheet.cells)) {
      if (!cell.raw) continue;
      const p = parseKey(k);
      const shown = engine.display(sheet.id, p.r, p.c, cell).text;
      if (test(shown) || test(cell.raw)) found.push({ sheetId: sheet.id, ...p });
    }
    found.sort((a, b) => a.r - b.r || a.c - b.c);
    out.push(...found);
  }
  return out;
}

/** What typed text becomes after replacing (unchanged when only the shown value matched). */
export function replaceText(raw: string, o: FindOptions, replacement: string): string {
  if (!o.query) return raw;
  if (o.wholeCell) {
    const same = o.matchCase ? raw.trim() === o.query.trim() : raw.trim().toLowerCase() === o.query.trim().toLowerCase();
    return same ? replacement : raw;
  }
  return raw.replace(new RegExp(escape(o.query), o.matchCase ? "g" : "gi"), () => replacement);
}

/** Replace in one cell. Returns true when the cell changed. */
export function replaceOne(m: Match, o: FindOptions, replacement: string): boolean {
  const s = useWorkbook.getState();
  const cell = s.workbook.sheets.find((x) => x.id === m.sheetId)?.cells[cellKey(m.r, m.c)];
  if (!cell) return false;
  const raw = replaceText(cell.raw, o, replacement);
  if (raw === cell.raw) return false;
  s.commit("Replace", (wb) => {
    const c = wb.sheets.find((x) => x.id === m.sheetId)!.cells[cellKey(m.r, m.c)];
    if (raw === "" && !c.style) delete wb.sheets.find((x) => x.id === m.sheetId)!.cells[cellKey(m.r, m.c)];
    else c.raw = raw;
  });
  return true;
}

/** Replace everywhere the search reaches, as one undo step. Returns how many cells changed. */
export function replaceAll(o: FindOptions, replacement: string): number {
  const s = useWorkbook.getState();
  const matches = findAll(s.workbook, s.activeSheetId, o);
  const edits = matches
    .map((m) => {
      const cell = s.workbook.sheets.find((x) => x.id === m.sheetId)!.cells[cellKey(m.r, m.c)];
      return { m, raw: replaceText(cell.raw, o, replacement) };
    })
    .filter((e) => e.raw !== s.workbook.sheets.find((x) => x.id === e.m.sheetId)!.cells[cellKey(e.m.r, e.m.c)].raw);
  if (!edits.length) return 0;
  s.commit(`Replace all (${edits.length})`, (wb) => {
    for (const { m, raw } of edits) {
      const sheet = wb.sheets.find((x) => x.id === m.sheetId)!;
      const k = cellKey(m.r, m.c);
      if (raw === "" && !sheet.cells[k].style) delete sheet.cells[k];
      else sheet.cells[k].raw = raw;
    }
  });
  return edits.length;
}
