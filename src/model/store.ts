import { applyPatches, enablePatches, produce, produceWithPatches, type Draft, type Patch } from "immer";
import { create } from "zustand";
import { cellKey, clampPos, rangeOf, type Pos, type Range } from "./address";
import type { CellStyle, Selection, Sheet, Workbook } from "./types";

enablePatches();

/**
 * The workbook store. Every document change goes through `commit`, which
 * records Immer patches, so one undo step = one user action, however many
 * cells it touched. UI state (selection, editing, clipboard marquee) lives
 * alongside but is never part of history.
 */

export const TAB_COLOURS = ["#2A8A8F", "#C9A227", "#C2603D", "#6C7BD0", "#5E9E6E", "#9A6FB0", "#C25A7C", "#7A868C"];

interface HistoryEntry {
  label: string;
  sheetId: string;
  patches: Patch[];
  inverse: Patch[];
  selBefore: Selection;
  selAfter: Selection;
}

export interface EditState {
  pos: Pos;
  value: string;
  /** "enter": started by typing, arrows commit+move. "edit": F2/double-click, arrows move the caret. */
  mode: "enter" | "edit";
  source: "cell" | "bar";
  /** Caret position in the edited text (tracked for autocomplete and pointing). */
  caret?: number;
  /** Span of a reference inserted by clicking cells, replaced by the next click. */
  point?: { start: number; end: number };
}

export interface ClipMarquee {
  sheetId: string;
  range: Range;
  cut: boolean;
}

export interface CellUpdate {
  r: number;
  c: number;
  raw: string;
  /** undefined = keep the cell's formatting; null = clear it; object = replace it. */
  style?: CellStyle | null;
}

interface State {
  workbook: Workbook;
  activeSheetId: string;
  selections: Record<string, Selection>;
  editing: EditState | null;
  clip: ClipMarquee | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Bumped to ask the grid to take keyboard focus. */
  focusTick: number;
  /** Bumped to ask the grid to scroll the active cell into view. */
  revealTick: number;
}

interface Actions {
  commit: (label: string, recipe: (wb: Draft<Workbook>) => void, selAfter?: Selection) => void;
  setCells: (updates: CellUpdate[], label?: string, selAfter?: Selection) => void;
  setColWidth: (c: number, width: number) => void;
  setRowHeight: (r: number, height: number) => void;
  addSheet: () => void;
  setActiveSheet: (id: string) => void;
  /** Replace the open workbook (opening a file): history and UI state start fresh. */
  load: (wb: Workbook, activeSheetId?: string) => void;
  /** The workbook's name mirrors its file name; renaming is not an undo step. */
  setWorkbookName: (name: string) => void;
  /** View-only sheet settings (gridlines, zoom): applied directly, not undoable. */
  updateSheetView: (id: string, patch: { gridlines?: boolean; zoom?: number }) => void;
  select: (sel: Selection) => void;
  startEdit: (e: EditState) => void;
  updateEdit: (value: string, caret?: number) => void;
  patchEdit: (patch: Partial<EditState>) => void;
  cancelEdit: () => void;
  /** Writes the edit to the cell; returns the edited position, or null (nothing to commit, or refused by validation). */
  commitEdit: () => Pos | null;
  setClip: (clip: ClipMarquee | null) => void;
  undo: () => void;
  redo: () => void;
  focusGrid: () => void;
  /** Show a cell: switch to its sheet, select it, scroll it into view. */
  goTo: (sheetId: string, p: Pos, focus?: Pos) => void;
}

const HISTORY_LIMIT = 200;

/**
 * Checks typed entries before they are written (data validation). Returns the
 * value to store, or null to refuse it; the guard tells the person why.
 */
type EditGuard = (sheetId: string, pos: Pos, raw: string) => string | null;
let editGuard: EditGuard | null = null;
export function registerEditGuard(fn: EditGuard) {
  editGuard = fn;
}
const uid = () => Math.random().toString(36).slice(2, 10);

export function newSheet(index: number): Sheet {
  return {
    id: uid(),
    name: `Sheet ${index + 1}`,
    colour: TAB_COLOURS[index % TAB_COLOURS.length],
    cells: {},
    colWidths: {},
    rowHeights: {},
    merges: [],
  };
}

export function newWorkbook(name = "Untitled workbook"): Workbook {
  return { id: uid(), name, sheets: [newSheet(0)] };
}

export { uid };

/** The wanted sheet if it exists and is visible, else its nearest visible neighbour. */
export function visibleSheetId(wb: Workbook, wanted: string): string {
  const i = wb.sheets.findIndex((x) => x.id === wanted);
  if (i >= 0 && !wb.sheets[i].hidden) return wanted;
  const visible = wb.sheets.filter((x) => !x.hidden);
  if (i < 0) return (visible[0] ?? wb.sheets[0]).id;
  return (wb.sheets.slice(i + 1).find((x) => !x.hidden) ?? [...wb.sheets.slice(0, i)].reverse().find((x) => !x.hidden) ?? wb.sheets[0]).id;
}

const ORIGIN: Selection = { anchor: { r: 0, c: 0 }, focus: { r: 0, c: 0 } };

export const useWorkbook = create<State & Actions>()((set, get) => {
  const initial = newWorkbook();

  const activeSel = () => get().selections[get().activeSheetId] ?? ORIGIN;

  const travel = (from: "past" | "future") => {
    const s = get();
    const stack = s[from];
    const entry = stack[stack.length - 1];
    if (!entry) return;
    const undoing = from === "past";
    const workbook = applyPatches(s.workbook, undoing ? entry.inverse : entry.patches);
    set({
      workbook,
      activeSheetId: visibleSheetId(workbook, entry.sheetId),
      selections: { ...s.selections, [entry.sheetId]: undoing ? entry.selBefore : entry.selAfter },
      editing: null,
      clip: null,
      past: undoing ? s.past.slice(0, -1) : [...s.past, entry],
      future: undoing ? [...s.future, entry] : s.future.slice(0, -1),
    });
  };

  return {
    workbook: initial,
    activeSheetId: initial.sheets[0].id,
    selections: {},
    editing: null,
    clip: null,
    past: [],
    future: [],
    focusTick: 0,
    revealTick: 0,

    commit(label, recipe, selAfter) {
      const s = get();
      const [next, patches, inverse] = produceWithPatches(s.workbook, recipe);
      if (patches.length === 0) return;
      const selBefore = activeSel();
      const after = selAfter ?? selBefore;
      set({
        workbook: next,
        selections: { ...s.selections, [s.activeSheetId]: after },
        past: [...s.past, { label, sheetId: s.activeSheetId, patches, inverse, selBefore, selAfter: after }].slice(
          -HISTORY_LIMIT,
        ),
        future: [],
      });
    },

    setCells(updates, label = "Edit", selAfter) {
      const id = get().activeSheetId;
      get().commit(
        label,
        (wb) => {
          const sheet = wb.sheets.find((x) => x.id === id)!;
          for (const u of updates) {
            const k = cellKey(u.r, u.c);
            const cell = sheet.cells[k];
            const style = u.style === undefined ? cell?.style : (u.style ?? undefined);
            // Clearing content keeps formatting (as in Excel); a cell with neither is removed.
            if (u.raw === "" && !style) {
              if (cell) delete sheet.cells[k];
            } else if (!cell) {
              sheet.cells[k] = style ? { raw: u.raw, style } : { raw: u.raw };
            } else {
              if (cell.raw !== u.raw) cell.raw = u.raw;
              if (u.style !== undefined) {
                if (style) cell.style = style;
                else delete cell.style;
              }
            }
          }
        },
        selAfter,
      );
    },

    setColWidth(c, width) {
      const id = get().activeSheetId;
      get().commit("Resize column", (wb) => {
        wb.sheets.find((x) => x.id === id)!.colWidths[c] = Math.round(width);
      });
    },

    setRowHeight(r, height) {
      const id = get().activeSheetId;
      get().commit("Resize row", (wb) => {
        wb.sheets.find((x) => x.id === id)!.rowHeights[r] = Math.round(height);
      });
    },

    addSheet() {
      const sheet = newSheet(get().workbook.sheets.length);
      get().commit("Add sheet", (wb) => {
        wb.sheets.push(sheet);
      });
      set({ activeSheetId: sheet.id, editing: null });
    },

    setActiveSheet(id) {
      if (get().editing) get().commitEdit();
      set({ activeSheetId: visibleSheetId(get().workbook, id), editing: null, clip: null });
    },

    load(wb, activeSheetId) {
      set({
        workbook: wb,
        activeSheetId: visibleSheetId(wb, activeSheetId ?? wb.sheets[0].id),
        selections: {},
        editing: null,
        clip: null,
        past: [],
        future: [],
      });
    },

    setWorkbookName(name) {
      set({ workbook: produce(get().workbook, (wb) => void (wb.name = name)) });
    },

    updateSheetView(id, patch) {
      set({
        workbook: produce(get().workbook, (wb) => {
          Object.assign(wb.sheets.find((x) => x.id === id)!, patch);
        }),
      });
    },

    select(sel) {
      const next: Selection = { anchor: clampPos(sel.anchor), focus: clampPos(sel.focus) };
      if (sel.more?.length) next.more = sel.more;
      set({ selections: { ...get().selections, [get().activeSheetId]: next } });
    },

    startEdit(e) {
      set({ editing: e, clip: null });
    },

    updateEdit(value, caret) {
      const e = get().editing;
      if (e) set({ editing: { ...e, value, caret: caret ?? value.length, point: undefined } });
    },

    patchEdit(patch) {
      const e = get().editing;
      if (e) set({ editing: { ...e, ...patch } });
    },

    cancelEdit() {
      set({ editing: null });
    },

    commitEdit() {
      const e = get().editing;
      if (!e) return null;
      const raw = editGuard ? editGuard(get().activeSheetId, e.pos, e.value) : e.value;
      if (raw === null) return null; // refused: keep editing
      set({ editing: null });
      get().setCells([{ r: e.pos.r, c: e.pos.c, raw }], "Edit cell");
      return e.pos;
    },

    setClip(clip) {
      set({ clip });
    },

    undo: () => travel("past"),
    redo: () => travel("future"),

    focusGrid() {
      set({ focusTick: get().focusTick + 1 });
    },

    goTo(sheetId, p, focus) {
      if (get().activeSheetId !== sheetId) get().setActiveSheet(sheetId);
      const id = get().activeSheetId;
      set({ selections: { ...get().selections, [id]: { anchor: clampPos(p), focus: clampPos(focus ?? p) } }, revealTick: get().revealTick + 1 });
    },
  };
});

// ---------- selectors ----------

export const selectActiveSheet = (s: State) => s.workbook.sheets.find((x) => x.id === s.activeSheetId)!;
export const selectSelection = (s: State) => s.selections[s.activeSheetId] ?? ORIGIN;
export const selectRange = (sel: Selection) => rangeOf(sel.anchor, sel.focus);

/** Every selected block, earlier ⌘-selected ones first, the active block last. */
export const selectionRanges = (sel: Selection): Range[] => [...(sel.more ?? []), rangeOf(sel.anchor, sel.focus)];
