import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowDownZA,
  Bold,
  CalendarDays,
  ChartColumn,
  ChartLine,
  ChartPie,
  Clock,
  Copy,
  Download,
  Eraser,
  Paintbrush,
  EyeOff,
  FileDown,
  FileUp,
  FilePlus,
  Funnel,
  Grid2x2,
  Highlighter,
  History,
  House,
  IndianRupee,
  Italic,
  Keyboard,
  LayoutGrid,
  ListChecks,
  ListFilter,
  Monitor,
  Moon,
  Percent,
  Plus,
  Printer,
  Redo2,
  Replace,
  Rows3,
  Search,
  Sheet,
  Sigma,
  SquareCheck,
  Strikethrough,
  Sun,
  TableCellsMerge,
  TableColumnsSplit,
  TextWrap,
  Trash2,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { closeWorkbook, createWorkbook, exportExcel, importFile, revealWorkbook, saveCopy, useSession } from "../io/session";
import { inTauri } from "../io/storage";
import { MAX_COLS, MAX_ROWS } from "../model/address";
import { changeDecimals, clearFormatting, setAlign, setBorders, setFont, setNumberFormat, toggle, toggleMerge } from "../model/commands";
import { clearAllFilters, sortBy, toggleFilter } from "../model/data";
import {
  addSheet,
  deleteCells,
  deleteSheet,
  duplicateSheet,
  insertCells,
  setSheetHidden,
  setZoom,
  structureTarget,
  toggleGridlines,
  zoomStep,
} from "../model/sheets";
import { selectActiveSheet, useWorkbook } from "../model/store";
import type { Mode } from "../theme/palettes";
import { openFind } from "./FindBar";
import { addChart, insertCheckboxes, promptSaveVersion } from "./menu";
import { showToast, undoToast } from "./overlays";
import { copyFormatting, pasteFormatting, startPainting } from "../model/paintFormat";
import { openPanel } from "./panels";
import { autoSum } from "./Toolbar";
import { openOverlay } from "./ui";

/**
 * Every action Sankhya offers, in one list: the ⌘K palette searches it and
 * the keyboard-shortcut sheet is built from it, so they never drift apart.
 */

export interface Command {
  id: string;
  group: string;
  label: string;
  icon?: LucideIcon;
  keys?: string;
  /** Extra words the palette matches ("excel" finds Export as Excel). */
  words?: string;
  run: () => void;
}

const st = () => useWorkbook.getState();
const report = (err: string | null) => err && showToast(err);

export async function runImport() {
  try {
    const res = await importFile();
    if (res) showToast(`Imported “${res.name}”${res.notes.length ? ". " + res.notes.join(". ") : ""}`);
  } catch (e) {
    showToast(`Couldn't import: ${(e as Error).message}`);
  }
}

export async function runExportExcel() {
  try {
    const { name, notes } = await exportExcel();
    if (name) showToast(`Exported “${name}”${notes.length ? ". " + notes.join(". ") : ""}`);
  } catch (e) {
    showToast(`Couldn't export: ${(e as Error).message}`);
  }
}

export async function runSaveCopy() {
  try {
    const name = await saveCopy();
    if (name) showToast(`Saved a copy as “${name}”`);
  } catch (e) {
    showToast(`Couldn't save the copy: ${(e as Error).message}`);
  }
}

export function getCommands(ctx: { setMode: (m: Mode) => void }): Command[] {
  const sheet = selectActiveSheet(st());
  const wb = st().workbook;
  const list: Command[] = [
    // File
    { id: "new", group: "File", label: "New workbook", icon: FilePlus, keys: "⌘N", run: () => void createWorkbook() },
    { id: "home", group: "File", label: "All workbooks", icon: House, keys: "⇧⌘H", words: "home open close", run: () => void closeWorkbook() },
    { id: "import", group: "File", label: "Import Excel or Sankhya file…", icon: FileUp, keys: "⌘O", words: "open xlsx", run: () => void runImport() },
    { id: "export", group: "File", label: "Export as Excel…", icon: FileDown, keys: "⇧⌘E", words: "xlsx save download", run: () => void runExportExcel() },
    { id: "copy", group: "File", label: "Save a copy…", icon: Download, keys: "⇧⌘S", words: "save as duplicate", run: () => void runSaveCopy() },
    { id: "print", group: "File", label: "Print or save as PDF…", icon: Printer, keys: "⌘P", words: "pdf", run: () => openOverlay("print") },
    { id: "version", group: "File", label: "Save version…", icon: History, keys: "⌘S", words: "snapshot", run: () => void promptSaveVersion() },
    {
      id: "history",
      group: "File",
      label: "Version history",
      icon: Clock,
      keys: "⌥⌘S",
      words: "restore",
      run: () => useSession.setState({ versionsOpen: true }),
    },
    ...(inTauri()
      ? [{ id: "reveal", group: "File", label: "Show in Finder", icon: FileUp, run: () => void revealWorkbook(useSession.getState().file ?? undefined) }]
      : []),

    // Edit
    { id: "undo", group: "Edit", label: "Undo", icon: Undo2, keys: "⌘Z", run: () => st().undo() },
    { id: "redo", group: "Edit", label: "Redo", icon: Redo2, keys: "⇧⌘Z", run: () => st().redo() },
    { id: "find", group: "Edit", label: "Find…", icon: Search, keys: "⌘F", words: "search", run: () => openFind(false) },
    { id: "replace", group: "Edit", label: "Find and replace…", icon: Replace, keys: "⌥⌘F", run: () => openFind(true) },
    {
      id: "selectall",
      group: "Edit",
      label: "Select all",
      keys: "⌘A",
      run: () => st().select({ anchor: { r: 0, c: 0 }, focus: { r: MAX_ROWS - 1, c: MAX_COLS - 1 } }),
    },
    { id: "autosum", group: "Edit", label: "AutoSum", icon: Sigma, words: "sum total", run: autoSum },

    // Format
    { id: "bold", group: "Format", label: "Bold", icon: Bold, keys: "⌘B", run: () => toggle("b") },
    { id: "italic", group: "Format", label: "Italic", icon: Italic, keys: "⌘I", run: () => toggle("i") },
    { id: "underline", group: "Format", label: "Underline", icon: Underline, keys: "⌘U", run: () => toggle("u") },
    { id: "strike", group: "Format", label: "Strikethrough", icon: Strikethrough, keys: "⇧⌘X", run: () => toggle("s") },
    { id: "wrap", group: "Format", label: "Wrap text", icon: TextWrap, run: () => toggle("wrap") },
    { id: "merge", group: "Format", label: "Merge & centre / unmerge", icon: TableCellsMerge, run: toggleMerge },
    { id: "left", group: "Format", label: "Align left", icon: AlignLeft, run: () => setAlign("left") },
    { id: "center", group: "Format", label: "Align centre", icon: AlignCenter, words: "center", run: () => setAlign("center") },
    { id: "right", group: "Format", label: "Align right", icon: AlignRight, run: () => setAlign("right") },
    { id: "f-general", group: "Format", label: "Number format: General", run: () => setNumberFormat("general") },
    { id: "f-number", group: "Format", label: "Number format: Number (1,234.50)", run: () => setNumberFormat("number") },
    { id: "f-currency", group: "Format", label: "Number format: Currency (₹)", icon: IndianRupee, words: "rupee money", run: () => setNumberFormat("currency") },
    { id: "f-percent", group: "Format", label: "Number format: Percent", icon: Percent, run: () => setNumberFormat("percent") },
    { id: "f-date", group: "Format", label: "Number format: Date (DD/MM/YYYY)", icon: CalendarDays, run: () => setNumberFormat("date") },
    { id: "f-time", group: "Format", label: "Number format: Time", icon: Clock, run: () => setNumberFormat("time") },
    { id: "f-text", group: "Format", label: "Number format: Text", run: () => setNumberFormat("text") },
    { id: "dp+", group: "Format", label: "More decimal places", run: () => changeDecimals(1) },
    { id: "dp-", group: "Format", label: "Fewer decimal places", run: () => changeDecimals(-1) },
    { id: "b-all", group: "Format", label: "Borders: all", icon: Grid2x2, run: () => setBorders("all") },
    { id: "b-out", group: "Format", label: "Borders: outline", run: () => setBorders("outline") },
    { id: "b-bottom", group: "Format", label: "Borders: bottom", run: () => setBorders("bottom") },
    { id: "b-none", group: "Format", label: "Borders: none", run: () => setBorders("none") },
    { id: "font-sans", group: "Format", label: "Font: Inter", run: () => setFont("sans") },
    { id: "font-serif", group: "Format", label: "Font: Source Serif", run: () => setFont("serif") },
    { id: "font-mono", group: "Format", label: "Font: JetBrains Mono", run: () => setFont("mono") },
    { id: "clearfmt", group: "Format", label: "Clear formatting", icon: Eraser, run: clearFormatting },
    { id: "paint", group: "Format", label: "Copy formatting with the paintbrush", icon: Paintbrush, words: "format painter style", run: () => startPainting() },
    { id: "copyfmt", group: "Format", label: "Copy formatting", icon: Paintbrush, keys: "⌥⌘C", words: "format painter style", run: copyFormatting },
    { id: "pastefmt", group: "Format", label: "Paste formatting", icon: Paintbrush, keys: "⌥⌘V", words: "format painter style", run: () => {
      const note = pasteFormatting();
      if (note) showToast(note);
    } },

    // Data
    { id: "sort-asc", group: "Data", label: "Sort A → Z", icon: ArrowDownAZ, words: "ascending", run: () => report(sortBy("asc")) },
    { id: "sort-desc", group: "Data", label: "Sort Z → A", icon: ArrowDownZA, words: "descending", run: () => report(sortBy("desc")) },
    {
      id: "filter",
      group: "Data",
      label: sheet.filter ? "Remove filter" : "Add filter",
      icon: sheet.filter ? ListFilter : Funnel,
      keys: "⇧⌘F",
      run: () => report(toggleFilter()),
    },
    ...(sheet.filter ? [{ id: "clearfilters", group: "Data", label: "Clear all filters", icon: ListFilter, run: clearAllFilters }] : []),
    { id: "cf", group: "Data", label: "Conditional formatting…", icon: Highlighter, words: "highlight rules colour", run: () => openPanel("cf") },
    { id: "dv", group: "Data", label: "Data validation…", icon: ListChecks, words: "rules", run: () => openPanel("dv") },
    { id: "dropdown", group: "Data", label: "Dropdown list…", icon: ListChecks, words: "validation choices", run: () => openPanel("dv", true) },
    { id: "checkbox", group: "Data", label: "Insert checkboxes", icon: SquareCheck, words: "tick todo", run: insertCheckboxes },

    // Insert
    { id: "chart-bar", group: "Insert", label: "Bar chart", icon: ChartColumn, words: "graph column", run: () => addChart("bar") },
    { id: "chart-line", group: "Insert", label: "Line chart", icon: ChartLine, words: "graph trend", run: () => addChart("line") },
    { id: "chart-pie", group: "Insert", label: "Pie chart", icon: ChartPie, words: "graph doughnut donut", run: () => addChart("pie") },
    {
      id: "ins-row",
      group: "Insert",
      label: "Insert rows",
      icon: Rows3,
      keys: "⇧⌘=",
      run: () => {
        const t = structureTarget();
        insertCells("r", t.axis === "r" ? t.at : 0, t.axis === "r" ? t.count : 1);
      },
    },
    {
      id: "ins-col",
      group: "Insert",
      label: "Insert columns",
      icon: TableColumnsSplit,
      run: () => {
        const sel = st().selections[st().activeSheetId];
        const c0 = Math.min(sel?.anchor.c ?? 0, sel?.focus.c ?? 0);
        const c1 = Math.max(sel?.anchor.c ?? 0, sel?.focus.c ?? 0);
        insertCells("c", c0, c1 - c0 + 1);
      },
    },
    {
      id: "del-row",
      group: "Insert",
      label: "Delete rows",
      keys: "⇧⌘−",
      run: () => {
        const sel = st().selections[st().activeSheetId];
        const r0 = Math.min(sel?.anchor.r ?? 0, sel?.focus.r ?? 0);
        const r1 = Math.max(sel?.anchor.r ?? 0, sel?.focus.r ?? 0);
        deleteCells("r", r0, r1 - r0 + 1);
      },
    },
    {
      id: "del-col",
      group: "Insert",
      label: "Delete columns",
      run: () => {
        const sel = st().selections[st().activeSheetId];
        const c0 = Math.min(sel?.anchor.c ?? 0, sel?.focus.c ?? 0);
        const c1 = Math.max(sel?.anchor.c ?? 0, sel?.focus.c ?? 0);
        deleteCells("c", c0, c1 - c0 + 1);
      },
    },

    // Sheets
    { id: "add-sheet", group: "Sheets", label: "Add sheet", icon: Plus, words: "new tab", run: addSheet },
    { id: "dup-sheet", group: "Sheets", label: `Duplicate “${sheet.name}”`, icon: Copy, run: () => duplicateSheet(sheet.id) },
    {
      id: "hide-sheet",
      group: "Sheets",
      label: `Hide “${sheet.name}”`,
      icon: EyeOff,
      run: () => report(setSheetHidden(sheet.id, true)),
    },
    {
      id: "del-sheet",
      group: "Sheets",
      label: `Delete “${sheet.name}”`,
      icon: Trash2,
      run: () => {
        const err = deleteSheet(sheet.id);
        if (err) showToast(err);
        else undoToast(`Deleted “${sheet.name}”`);
      },
    },
    { id: "overview", group: "Sheets", label: "All sheets", icon: LayoutGrid, keys: "⇧⌘O", words: "overview tabs", run: () => openOverlay("overview") },
    ...wb.sheets
      .filter((x) => x.id !== sheet.id)
      .map((x) => ({
        id: `go-${x.id}`,
        group: "Sheets",
        label: `Go to “${x.name}”${x.hidden ? " (hidden)" : ""}`,
        icon: Sheet,
        words: "switch tab",
        run: () => (x.hidden ? setSheetHidden(x.id, false) : st().setActiveSheet(x.id)),
      })),

    // View
    { id: "zoom-in", group: "View", label: "Zoom in", icon: ZoomIn, keys: "⌘=", run: () => zoomStep(1) },
    { id: "zoom-out", group: "View", label: "Zoom out", icon: ZoomOut, keys: "⌘−", run: () => zoomStep(-1) },
    { id: "zoom-100", group: "View", label: "Actual size (100%)", keys: "⌘0", run: () => setZoom(1) },
    { id: "grid", group: "View", label: sheet.gridlines === false ? "Show gridlines" : "Hide gridlines", icon: Grid2x2, run: toggleGridlines },
    { id: "m-auto", group: "View", label: "Appearance: match macOS", icon: Monitor, words: "theme auto", run: () => ctx.setMode("auto") },
    { id: "m-light", group: "View", label: "Appearance: light", icon: Sun, words: "theme", run: () => ctx.setMode("light") },
    { id: "m-dark", group: "View", label: "Appearance: dark", icon: Moon, words: "theme night", run: () => ctx.setMode("dark") },
    { id: "keys", group: "Help", label: "Keyboard shortcuts", icon: Keyboard, keys: "⌘/", words: "help", run: () => openOverlay("shortcuts") },
  ];
  return list;
}

/** Palette matching: every typed word must appear; label starts rank first. */
export function searchCommands(list: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  const words = q.split(/\s+/);
  const scored: { c: Command; score: number }[] = [];
  for (const c of list) {
    const label = c.label.toLowerCase();
    const hay = `${label} ${c.group.toLowerCase()} ${c.words ?? ""}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const score = (label.startsWith(q) ? 0 : label.split(/\W+/).some((w) => w.startsWith(words[0])) ? 1 : 2) * 1000 + label.length;
    scored.push({ c, score });
  }
  return scored.sort((a, b) => a.score - b.score).map((x) => x.c);
}
