import { create } from "zustand";
import { engine } from "../engine/engine";
import { useWorkbook, newWorkbook as blankWorkbook, uid } from "../model/store";
import type { Sheet, Workbook } from "../model/types";
import { decode, encode, makePreview, type SankhyaFile } from "./format";
import { inTauri, storage, workbookFolder, type FileInfo, type FolderInfo } from "./storage";

/**
 * The document session: which workbook is open, autosave, the home screen's
 * file list, and version history. The workbook store stays the single source
 * of truth for content; this layer only moves it to and from disk.
 */

export type SaveStatus = "saved" | "saving" | "unsaved" | "error";

export interface FileCard extends FileInfo {
  preview: string[][];
  sheets: number;
  colour?: string;
}

interface SessionState {
  screen: "home" | "workbook";
  file: string | null;
  status: SaveStatus;
  files: FileCard[];
  loadingFiles: boolean;
  /** The workbooks folder (null in the browser). */
  folder: FolderInfo | null;
  versionsOpen: boolean;
}

export const useSession = create<SessionState>()(() => ({
  screen: "home",
  file: null,
  status: "saved",
  files: [],
  loadingFiles: true,
  folder: null,
  versionsOpen: false,
}));

const AUTOSAVE_MS = 500;
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;

let lastSaved: Workbook | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let changedSinceSnapshot = false;
let lastSnapshotAt = Date.now();
let loading = false;

// ---------- names ----------

export function workbookNameError(name: string, taken: string[], self?: string): string | null {
  const n = name.trim();
  if (!n) return "Name can't be empty";
  if (n.length > 100) return "Keep names under 100 characters";
  if (/[/\\:]/.test(n) || n.startsWith(".")) return "Names can't contain / \\ : or start with a dot";
  if (taken.some((t) => t.toLowerCase() === n.toLowerCase() && t !== self)) return "A workbook with that name already exists";
  return null;
}

function uniqueName(base: string, taken: string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  const stem = base.replace(/ \d+$/, "");
  for (let i = 2; ; i++) if (!lower.has(`${stem} ${i}`.toLowerCase())) return `${stem} ${i}`;
}

// ---------- encoding the open workbook ----------

function encodeCurrent(): Uint8Array {
  const s = useWorkbook.getState();
  const wb = s.workbook;
  const first = wb.sheets.find((x) => !x.hidden) ?? wb.sheets[0];
  const preview = makePreview(first, (r, c) => engine.display(first.id, r, c, first.cells[`${r},${c}`]).text);
  return encode({ workbook: wb, activeSheetId: s.activeSheetId, preview });
}

// ---------- file list ----------

export async function refreshFiles() {
  useSession.setState({ loadingFiles: true });
  const folder = await workbookFolder().catch(() => null);
  useSession.setState({ folder });
  if (folder && !folder.found) return useSession.setState({ files: [], loadingFiles: false });
  try {
    const list = await storage.list();
    const cards = await Promise.all(
      list.map(async (f): Promise<FileCard> => {
        try {
          const file = decode(await storage.read(f.name));
          const first = file.workbook.sheets.find((x) => !x.hidden) ?? file.workbook.sheets[0];
          return { ...f, preview: file.preview ?? [], sheets: file.workbook.sheets.length, colour: first?.colour };
        } catch {
          return { ...f, preview: [], sheets: 0 };
        }
      }),
    );
    useSession.setState({ files: cards, loadingFiles: false });
  } catch {
    useSession.setState({ files: [], loadingFiles: false });
  }
}

// ---------- open / new / close ----------

function adopt(wb: Workbook, name: string, activeSheetId?: string, keepPanel = false) {
  loading = true;
  const named = wb.name === name ? wb : { ...wb, name };
  useWorkbook.getState().load(named, activeSheetId);
  lastSaved = useWorkbook.getState().workbook;
  loading = false;
  changedSinceSnapshot = false;
  lastSnapshotAt = Date.now();
  useSession.setState({ screen: "workbook", file: name, status: "saved", versionsOpen: keepPanel && useSession.getState().versionsOpen });
  useWorkbook.getState().focusGrid();
}

export async function openWorkbook(name: string) {
  await flush();
  const file = decode(await storage.read(name));
  adopt(file.workbook, name, file.activeSheetId);
}

export async function createWorkbook(): Promise<string> {
  await flush();
  const taken = (await storage.list()).map((f) => f.name);
  const name = uniqueName("Untitled workbook", taken);
  const wb = blankWorkbook(name);
  adopt(wb, name);
  lastSaved = null; // brand new: nothing on disk yet, so the first save must write
  await saveNow();
  return name;
}

export async function closeWorkbook() {
  if (useSession.getState().screen !== "workbook") return;
  useWorkbook.getState().commitEdit();
  await flush();
  if (changedSinceSnapshot) await saveVersion(undefined);
  useSession.setState({ screen: "home", file: null, versionsOpen: false });
  await refreshFiles();
}

// ---------- saving ----------

export async function saveNow() {
  const name = useSession.getState().file;
  if (!name) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const wb = useWorkbook.getState().workbook;
  if (wb === lastSaved) return;
  useSession.setState({ status: "saving" });
  const bytes = encodeCurrent();
  const run = storage
    .write(name, bytes)
    .then(() => {
      lastSaved = wb;
      // Edits that arrived while writing keep the document "unsaved".
      useSession.setState({ status: useWorkbook.getState().workbook === wb ? "saved" : "unsaved" });
    })
    .catch(() => useSession.setState({ status: "error" }));
  saving = run;
  await run;
}

/** Finish any pending autosave right now. */
export async function flush() {
  if (saving) await saving;
  if (useSession.getState().file && (saveTimer || useWorkbook.getState().workbook !== lastSaved)) await saveNow();
}

useWorkbook.subscribe((s, prev) => {
  if (loading || s.workbook === prev.workbook || !useSession.getState().file) return;
  changedSinceSnapshot = true;
  useSession.setState({ status: "unsaved" });
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow(), AUTOSAVE_MS);
});

// Automatic snapshots: every 10 minutes while a workbook is being changed.
if (typeof window !== "undefined") setInterval(() => {
  if (useSession.getState().file && changedSinceSnapshot && Date.now() - lastSnapshotAt >= SNAPSHOT_EVERY_MS) void saveVersion(undefined);
}, 60_000);

// ---------- rename / duplicate / trash ----------

export async function renameWorkbook(from: string, to: string): Promise<string | null> {
  const target = to.trim();
  if (target === from) return null;
  const taken = (await storage.list()).map((f) => f.name);
  const err = workbookNameError(target, taken, from);
  if (err) return err;
  await flush();
  try {
    await storage.rename(from, target);
  } catch (e) {
    return String((e as Error)?.message ?? e);
  }
  if (useSession.getState().file === from) {
    loading = true;
    useWorkbook.getState().setWorkbookName(target);
    lastSaved = null;
    loading = false;
    useSession.setState({ file: target });
    await saveNow();
  }
  await refreshFiles();
  return null;
}

export async function duplicateWorkbook(name: string) {
  const file = decode(await storage.read(name));
  const taken = (await storage.list()).map((f) => f.name);
  const copyName = uniqueName(`${name} copy`, taken);
  await storage.write(copyName, encode({ ...file, workbook: { ...file.workbook, id: uid(), name: copyName } }));
  await refreshFiles();
}

export async function trashWorkbook(name: string): Promise<{ undo: () => Promise<void> }> {
  if (useSession.getState().file === name) await closeWorkbook();
  const token = await storage.trash(name);
  await refreshFiles();
  return {
    undo: async () => {
      await storage.untrash(token, name);
      await refreshFiles();
    },
  };
}

export const revealWorkbook = (name?: string) => storage.reveal(name);

// ---------- versions ----------

export async function saveVersion(label: string | undefined) {
  const wb = useWorkbook.getState().workbook;
  if (!useSession.getState().file) return;
  await storage.saveVersion(wb.id, label, encodeCurrent());
  changedSinceSnapshot = false;
  lastSnapshotAt = Date.now();
}

export const listVersions = () => storage.listVersions(useWorkbook.getState().workbook.id);

export async function readVersion(file: string): Promise<SankhyaFile> {
  return decode(await storage.readVersion(useWorkbook.getState().workbook.id, file));
}

/** Restore keeps the current state as a version first, so it can be undone. */
export async function restoreVersion(file: string) {
  const name = useSession.getState().file!;
  const version = await readVersion(file);
  await flush();
  await saveVersion("Before restore");
  const current = useWorkbook.getState().workbook;
  adopt({ ...version.workbook, id: current.id, name }, name, version.activeSheetId, true);
  lastSaved = null;
  await saveNow();
}

export async function openVersionAsCopy(file: string, when: string) {
  const version = await readVersion(file);
  const taken = (await storage.list()).map((f) => f.name);
  const name = uniqueName(`${useSession.getState().file} (${when})`, taken);
  await flush();
  await storage.write(name, encode({ workbook: { ...version.workbook, id: uid(), name }, activeSheetId: version.activeSheetId, preview: version.preview }));
  await openWorkbook(name);
}

// ---------- sheets between workbooks ----------

/**
 * Copy (or move) a sheet into another workbook, or into a new one when
 * `target` is null. The copy gets a unique name there; formulas pointing to
 * sheets that don't exist in the target show #REF! until they do.
 */
export async function sendSheet(sheetId: string, target: string | null, move: boolean): Promise<string> {
  const s = useWorkbook.getState();
  const sheet = s.workbook.sheets.find((x) => x.id === sheetId)!;
  const copy: Sheet = { ...structuredClone(sheet), id: uid(), hidden: false };
  await flush();
  let name: string;
  if (target === null) {
    const taken = (await storage.list()).map((f) => f.name);
    name = uniqueName(sheet.name, taken);
    // Preview from the source sheet's computed values (the engine knows it).
    const preview = makePreview(copy, (r, c) => engine.display(sheet.id, r, c, sheet.cells[`${r},${c}`]).text);
    await storage.write(name, encode({ workbook: { id: uid(), name, sheets: [copy] }, preview }));
  } else {
    name = target;
    const file = decode(await storage.read(target));
    const names = new Set(file.workbook.sheets.map((x) => x.name.toLowerCase()));
    let n = 2;
    while (names.has(copy.name.toLowerCase())) copy.name = `${sheet.name} (${n++})`;
    file.workbook.sheets.push(copy);
    await storage.write(target, encode(file));
  }
  if (move) {
    const { deleteSheet } = await import("../model/sheets");
    deleteSheet(sheetId);
  }
  return name;
}

// ---------- import / export (files outside the Sankhya folder) ----------

/** Turn an imported file into a new workbook in the Sankhya folder, and open it. */
export async function importBytes(fileName: string, data: Uint8Array): Promise<{ name: string; notes: string[] }> {
  const base = fileName.replace(/\.(xlsx|sankhya)$/i, "").replace(/[/\\:]/g, "-").replace(/^\.+/, "").trim().slice(0, 100) || "Imported workbook";
  let wb: Workbook;
  let active: string | undefined;
  let notes: string[] = [];
  if (/\.sankhya$/i.test(fileName)) {
    const file = decode(data);
    wb = { ...file.workbook, id: uid() };
    active = file.activeSheetId;
  } else if (/\.xlsx$/i.test(fileName)) {
    const { importXlsx } = await import("./xlsx");
    ({ workbook: wb, notes } = await importXlsx(data, base));
  } else throw new Error("Sankhya can import .xlsx and .sankhya files");
  await flush();
  const taken = (await storage.list()).map((f) => f.name);
  const name = uniqueName(base, taken);
  adopt({ ...wb, name }, name, active);
  lastSaved = null;
  await saveNow();
  return { name, notes };
}

/** File › Import…: pick a file, import it. Null when cancelled. */
export async function importFile(): Promise<{ name: string; notes: string[] } | null> {
  const { pickImport } = await import("./external");
  const picked = await pickImport();
  return picked ? importBytes(picked.name, picked.data) : null;
}

/** File › Export as Excel…: returns the saved file name (null if cancelled) and any notes. */
export async function exportExcel(): Promise<{ name: string | null; notes: string[] }> {
  useWorkbook.getState().commitEdit();
  const { exportXlsx } = await import("./xlsx");
  const { saveExport } = await import("./external");
  const { data, notes } = await exportXlsx(useWorkbook.getState().workbook);
  const name = await saveExport(`${useSession.getState().file ?? "Workbook"}.xlsx`, "xlsx", data);
  return { name, notes };
}

/** File › Save a Copy…: the .Sankhya file, anywhere. */
export async function saveCopy(): Promise<string | null> {
  useWorkbook.getState().commitEdit();
  const { saveExport } = await import("./external");
  return saveExport(`${useSession.getState().file ?? "Workbook"}.Sankhya`, "sankhya", encodeCurrent());
}

// ---------- quitting ----------

export async function flushAndQuit() {
  try {
    useWorkbook.getState().commitEdit();
    await flush();
    if (changedSinceSnapshot) await saveVersion(undefined);
  } finally {
    if (inTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("quit_now");
    }
  }
}

if (inTauri()) {
  void import("@tauri-apps/api/event").then(({ listen }) => listen("quit-requested", () => void flushAndQuit()));
}
// Browser fallback: best-effort save when the page goes away.
if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flush());
