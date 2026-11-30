/**
 * Where workbooks live. In the Mac app: the workbooks folder (Documents ›
 * Sankhya unless the person picks another) via the Rust commands in
 * src-tauri/src/files.rs. In a plain browser (development and
 * automated UI checks): an in-browser store with the same behaviour.
 */

export interface FileInfo {
  name: string;
  modified: number;
  size: number;
}

export interface Storage {
  list(): Promise<FileInfo[]>;
  read(name: string): Promise<Uint8Array>;
  write(name: string, data: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Moves to the Trash; returns a token for `untrash`. */
  trash(name: string): Promise<string>;
  untrash(token: string, name: string): Promise<void>;
  reveal(name?: string): Promise<void>;
  saveVersion(id: string, label: string | undefined, data: Uint8Array): Promise<void>;
  listVersions(id: string): Promise<FileInfo[]>;
  readVersion(id: string, file: string): Promise<Uint8Array>;
}

export const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Test hook: forget the browser store. */
export function resetBrowserStore() {
  mem = { files: {}, trash: {}, versions: {} };
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const tauriStorage: Storage = {
  list: () => invoke("list_workbooks"),
  read: async (name) => new Uint8Array(await invoke<ArrayBuffer>("read_workbook", { name })),
  write: (name, data) => invoke("write_workbook", { name, data: Array.from(data) }),
  rename: (from, to) => invoke("rename_workbook", { from, to }),
  trash: (name) => invoke("trash_workbook", { name }),
  untrash: (trashed, name) => invoke("untrash_workbook", { trashed, name }),
  reveal: (name) => invoke("reveal_workbook", { name: name ?? null }),
  saveVersion: (id, label, data) => invoke("save_version", { id, label: label ?? null, data: Array.from(data) }),
  listVersions: (id) => invoke("list_versions", { id }),
  readVersion: async (id, file) => new Uint8Array(await invoke<ArrayBuffer>("read_version", { id, file })),
};

// ---------- browser fallback ----------

const KEY = "sankhya.fs";
interface Mem {
  files: Record<string, { b64: string; modified: number }>;
  trash: Record<string, string>;
  versions: Record<string, Record<string, { b64: string; modified: number }>>;
}

function load(): Mem {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* unavailable: start empty */
  }
  return { files: {}, trash: {}, versions: {} };
}
let mem: Mem | null = null;
const db = () => (mem ??= load());
const persist = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(db()));
  } catch {
    /* storage full or blocked: keep in memory */
  }
};
const b64 = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const size = (b: string) => Math.floor((b.length * 3) / 4);

const browserStorage: Storage = {
  async list() {
    return Object.entries(db().files)
      .map(([name, f]) => ({ name, modified: f.modified, size: size(f.b64) }))
      .sort((a, b) => b.modified - a.modified);
  },
  async read(name) {
    const f = db().files[name];
    if (!f) throw new Error(`No workbook named ${name}`);
    return unb64(f.b64);
  },
  async write(name, data) {
    db().files[name] = { b64: b64(data), modified: Date.now() };
    persist();
  },
  async rename(from, to) {
    const d = db();
    if (d.files[to] && from.toLowerCase() !== to.toLowerCase()) throw new Error("A workbook with that name already exists");
    d.files[to] = { ...d.files[from], modified: d.files[from].modified };
    delete d.files[from];
    persist();
  },
  async trash(name) {
    const d = db();
    const token = `${name}-${Date.now()}`;
    d.trash[token] = d.files[name].b64;
    delete d.files[name];
    persist();
    return token;
  },
  async untrash(token, name) {
    const d = db();
    d.files[name] = { b64: d.trash[token], modified: Date.now() };
    delete d.trash[token];
    persist();
  },
  async reveal() {},
  async saveVersion(id, label, data) {
    const d = db();
    const v = (d.versions[id] ??= {});
    const clean = label?.replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 60);
    v[`${Date.now()}${clean ? "~" + clean : ""}.Sankhya.gz`] = { b64: b64(data), modified: Date.now() };
    const autos = Object.keys(v).filter((k) => !k.includes("~")).sort();
    for (const old of autos.slice(0, Math.max(0, autos.length - 50))) delete v[old];
    persist();
  },
  async listVersions(id) {
    return Object.entries(db().versions[id] ?? {})
      .map(([name, f]) => ({ name, modified: f.modified, size: size(f.b64) }))
      .sort((a, b) => (a.name < b.name ? 1 : -1));
  },
  async readVersion(id, file) {
    return unb64(db().versions[id][file].b64);
  },
};

export const storage: Storage = inTauri() ? tauriStorage : browserStorage;

// ---------- the workbooks folder (Mac app only) ----------

export interface FolderInfo {
  path: string;
  /** "Documents › Sankhya", "iCloud Drive › Sheets" */
  display: string;
  /** False when the chosen folder is missing (e.g. its drive isn't connected). */
  found: boolean;
  isDefault: boolean;
}

export interface PickedFolder {
  display: string;
  workbooksHere: number;
}

export interface MoveReport {
  moved: string[];
  skipped: string[];
}

export const workbookFolder = (): Promise<FolderInfo | null> => (inTauri() ? invoke("workbook_folder") : Promise.resolve(null));
/** Shows the macOS folder panel; null when cancelled. */
export const pickFolder = (): Promise<PickedFolder | null> => invoke("pick_folder");
/** Switches to the folder just picked, optionally moving the workbooks across. */
export const setFolder = (moveExisting: boolean): Promise<MoveReport> => invoke("set_folder", { moveExisting });

/** Version file name → { time, label }. "1732600000000~Before launch.Sankhya.gz" (older files: ".sankhya.gz") */
export function parseVersionName(file: string): { time: number; label: string | null } {
  const base = file.replace(/\.sankhya\.gz$/i, "");
  const [stamp, ...rest] = base.split("~");
  return { time: Number(stamp), label: rest.length ? rest.join("~") : null };
}
