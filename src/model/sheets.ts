import { dropSheetRefs, renameSheetRefs } from "../engine/refs";
import { MAX_COLS, MAX_ROWS, rangeOf, type Range } from "./address";
import { TAB_COLOURS, newSheet, selectActiveSheet, selectSelection, useWorkbook } from "./store";
import { expandForMerges } from "./style";
import { insertDelete } from "./structure";
import { renameInSources } from "./validation";
import type { Workbook } from "./types";

/**
 * Sheet management and structural commands. Every document change is one
 * undoable step; failures return a short message for the UI to show.
 */

const st = () => useWorkbook.getState();
const visibleCount = (wb: Workbook) => wb.sheets.filter((s) => !s.hidden).length;

/** Excel's rules: 1–31 chars, none of : \ / ? * [ ], not starting/ending with ', unique (any case). */
export function sheetNameError(name: string, wb: Workbook, selfId?: string): string | null {
  const n = name.trim();
  if (!n) return "Sheet name can't be empty";
  if (n.length > 31) return "Keep sheet names to 31 characters";
  if (/[:\\/?*[\]]/.test(n)) return "Sheet names can't contain : \\ / ? * [ ]";
  if (n.startsWith("'") || n.endsWith("'")) return "Sheet names can't start or end with '";
  if (wb.sheets.some((s) => s.id !== selfId && s.name.toLowerCase() === n.toLowerCase())) return "Another sheet already has that name";
  return null;
}

function uniqueName(base: string, wb: Workbook): string {
  const stem = base.replace(/ \(\d+\)$/, "");
  for (let i = 2; ; i++) {
    const candidate = `${stem} (${i})`;
    if (!wb.sheets.some((s) => s.name.toLowerCase() === candidate.toLowerCase())) return candidate;
  }
}

export function addSheet() {
  const wb = st().workbook;
  let i = wb.sheets.length;
  let sheet = newSheet(i);
  while (wb.sheets.some((s) => s.name.toLowerCase() === sheet.name.toLowerCase())) sheet = { ...sheet, name: `Sheet ${++i + 1}` };
  st().commit("Add sheet", (draft) => {
    draft.sheets.push(sheet);
  });
  st().setActiveSheet(sheet.id);
}

export function renameSheet(id: string, name: string): string | null {
  const wb = st().workbook;
  const err = sheetNameError(name, wb, id);
  if (err) return err;
  const from = wb.sheets.find((s) => s.id === id)!.name;
  const to = name.trim();
  if (from === to) return null;
  st().commit("Rename sheet", (draft) => {
    draft.sheets.find((s) => s.id === id)!.name = to;
    for (const s of draft.sheets) if (s.validations) s.validations = s.validations.map((v) => renameInSources(v, from, to));
    // Formulas everywhere follow the new name.
    for (const s of draft.sheets)
      for (const cell of Object.values(s.cells))
        if (cell.raw.startsWith("=")) {
          const raw = renameSheetRefs(cell.raw, from, to);
          if (raw !== cell.raw) cell.raw = raw;
        }
  });
  return null;
}

export function deleteSheet(id: string): string | null {
  const wb = st().workbook;
  const sheet = wb.sheets.find((s) => s.id === id);
  if (!sheet) return null;
  if (!sheet.hidden && visibleCount(wb) <= 1) return "A workbook needs at least one visible sheet";
  const index = wb.sheets.indexOf(sheet);
  const wasActive = st().activeSheetId === id;
  st().commit("Delete sheet", (draft) => {
    draft.sheets.splice(index, 1);
    for (const s of draft.sheets)
      for (const cell of Object.values(s.cells))
        if (cell.raw.startsWith("=")) {
          const raw = dropSheetRefs(cell.raw, sheet.name);
          if (raw !== cell.raw) cell.raw = raw;
        }
  });
  if (wasActive) {
    const after = st().workbook.sheets;
    const next = after.slice(index).find((s) => !s.hidden) ?? [...after.slice(0, index)].reverse().find((s) => !s.hidden);
    st().setActiveSheet(next!.id);
  }
  return null;
}

export function duplicateSheet(id: string) {
  const wb = st().workbook;
  const src = wb.sheets.find((s) => s.id === id)!;
  const copy = {
    ...structuredClone(src),
    id: Math.random().toString(36).slice(2, 10),
    name: uniqueName(src.name, wb),
    hidden: false,
  };
  st().commit("Duplicate sheet", (draft) => {
    draft.sheets.splice(draft.sheets.findIndex((s) => s.id === id) + 1, 0, copy);
  });
  st().setActiveSheet(copy.id);
}

export function moveSheet(id: string, toIndex: number) {
  const from = st().workbook.sheets.findIndex((s) => s.id === id);
  if (from < 0 || from === toIndex) return;
  st().commit("Move sheet", (draft) => {
    const [s] = draft.sheets.splice(from, 1);
    draft.sheets.splice(Math.max(0, Math.min(draft.sheets.length, toIndex)), 0, s);
  });
}

export function setSheetColour(id: string, colour: string) {
  st().commit("Tab colour", (draft) => {
    draft.sheets.find((s) => s.id === id)!.colour = colour;
  });
}

export function setSheetHidden(id: string, hidden: boolean): string | null {
  const wb = st().workbook;
  if (hidden && visibleCount(wb) <= 1) return "A workbook needs at least one visible sheet";
  st().commit(hidden ? "Hide sheet" : "Unhide sheet", (draft) => {
    const s = draft.sheets.find((x) => x.id === id)!;
    if (hidden) s.hidden = true;
    else delete s.hidden;
  });
  if (hidden && st().activeSheetId === id) st().setActiveSheet(id); // moves to a visible neighbour
  if (!hidden) st().setActiveSheet(id);
  return null;
}

export { TAB_COLOURS };

// ---------- rows & columns ----------

/** Which axis/extent the current selection implies for insert/delete. */
export function structureTarget(): { axis: "r" | "c"; at: number; count: number } {
  const s = st();
  const sel = selectSelection(s);
  const r = expandForMerges(rangeOf(sel.anchor, sel.focus), selectActiveSheet(s).merges);
  const wholeCols = r.r0 === 0 && r.r1 === MAX_ROWS - 1 && !(r.c0 === 0 && r.c1 === MAX_COLS - 1);
  return wholeCols ? { axis: "c", at: r.c0, count: r.c1 - r.c0 + 1 } : { axis: "r", at: r.r0, count: r.r1 - r.r0 + 1 };
}

export function insertCells(axis: "r" | "c", at: number, count: number) {
  const id = st().activeSheetId;
  const sel =
    axis === "r"
      ? { anchor: { r: at, c: 0 }, focus: { r: at + count - 1, c: MAX_COLS - 1 } }
      : { anchor: { r: 0, c: at }, focus: { r: MAX_ROWS - 1, c: at + count - 1 } };
  st().commit(axis === "r" ? (count > 1 ? `Insert ${count} rows` : "Insert row") : count > 1 ? `Insert ${count} columns` : "Insert column", (wb) =>
    insertDelete(wb, id, axis, at, count),
  sel);
}

export function deleteCells(axis: "r" | "c", at: number, count: number) {
  const id = st().activeSheetId;
  const keep = axis === "r" ? { r: Math.min(at, MAX_ROWS - 1), c: 0 } : { r: 0, c: Math.min(at, MAX_COLS - 1) };
  const sel =
    axis === "r"
      ? { anchor: keep, focus: { r: keep.r, c: MAX_COLS - 1 } }
      : { anchor: keep, focus: { r: MAX_ROWS - 1, c: keep.c } };
  st().commit(axis === "r" ? (count > 1 ? `Delete ${count} rows` : "Delete row") : count > 1 ? `Delete ${count} columns` : "Delete column", (wb) =>
    insertDelete(wb, id, axis, at, -count),
  sel);
}

/**
 * Delete the rows (or columns) of several ⌘-selected blocks in one undo step.
 * Overlapping spans are joined; deleting bottom-up keeps the indices valid.
 */
export function deleteBlocks(axis: "r" | "c", blocks: Range[]) {
  const spans = blocks
    .map((b) => (axis === "r" ? [b.r0, b.r1] : [b.c0, b.c1]))
    .sort((a, b) => a[0] - b[0])
    .reduce<number[][]>((out, [a, b]) => {
      const last = out[out.length - 1];
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
      return out;
    }, []);
  if (spans.length === 1) return deleteCells(axis, spans[0][0], spans[0][1] - spans[0][0] + 1);
  const id = st().activeSheetId;
  const total = spans.reduce((n, [a, b]) => n + b - a + 1, 0);
  const keep = axis === "r" ? { r: Math.min(spans[0][0], MAX_ROWS - 1), c: 0 } : { r: 0, c: Math.min(spans[0][0], MAX_COLS - 1) };
  const sel = axis === "r" ? { anchor: keep, focus: { r: keep.r, c: MAX_COLS - 1 } } : { anchor: keep, focus: { r: MAX_ROWS - 1, c: keep.c } };
  st().commit(
    `Delete ${total} ${axis === "r" ? "rows" : "columns"}`,
    (wb) => {
      for (const [a, b] of [...spans].reverse()) insertDelete(wb, id, axis, a, -(b - a + 1));
    },
    sel,
  );
}

// ---------- view ----------

export const ZOOM_STEPS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];

export function setZoom(z: number) {
  st().updateSheetView(st().activeSheetId, { zoom: Math.max(0.5, Math.min(2, Math.round(z * 100) / 100)) });
}

export function zoomStep(dir: 1 | -1) {
  const cur = selectActiveSheet(st()).zoom ?? 1;
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > cur + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001);
  if (next) setZoom(next);
}

export function toggleGridlines() {
  const sheet = selectActiveSheet(st());
  st().updateSheetView(sheet.id, { gridlines: sheet.gridlines === false });
}
