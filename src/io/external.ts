import { inTauri } from "./storage";

/**
 * Files outside the Sankhya folder: the native Open / Save panels (the Mac
 * app reads or writes only the file the person picks), with browser
 * equivalents for development and automated checks.
 */

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export interface PickedFile {
  name: string;
  data: Uint8Array;
}

/** Ask for an .xlsx or .Sankhya file to import (null when cancelled). */
export async function pickImport(): Promise<PickedFile | null> {
  if (inTauri()) {
    const name = await invoke<string | null>("pick_import");
    if (!name) return null;
    const data = new Uint8Array(await invoke<ArrayBuffer>("read_picked"));
    return { name, data };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xlsx,.Sankhya,.sankhya";
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Test hook: the last browser "download" (name + bytes). */
export let lastDownload: { name: string; data: Uint8Array } | null = null;

/** Save bytes where the person chooses. Returns the saved file name, or null if cancelled. */
export async function saveExport(fileName: string, kind: "xlsx" | "sankhya", data: Uint8Array): Promise<string | null> {
  if (inTauri()) return invoke<string | null>("save_export", { fileName, kind, data: Array.from(data) });
  const ext = kind === "sankhya" ? "Sankhya" : "xlsx";
  const name = fileName.endsWith(`.${ext}`) ? fileName : `${fileName}.${ext}`;
  lastDownload = { name, data };
  // Automated checks read the bytes here instead of downloading.
  const w = window as { __noDownload?: boolean; __lastDownload?: typeof lastDownload };
  w.__lastDownload = lastDownload;
  if (w.__noDownload) return name;
  const url = URL.createObjectURL(new Blob([data as BlobPart]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

/** Open the system print panel (macOS offers "Save as PDF" there). */
export async function printPage() {
  if (inTauri()) await invoke("print_page");
  else window.print();
}
