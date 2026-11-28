import { useEffect } from "react";
import { MAX_COLS, MAX_ROWS } from "../model/address";
import { closeWorkbook, createWorkbook, revealWorkbook, saveVersion, useSession } from "../io/session";
import { setZoom, toggleGridlines, zoomStep } from "../model/sheets";
import { showToast } from "./overlays";
import { askName } from "./VersionPanel";
import { selectSelection, useWorkbook } from "../model/store";
import { clearAllFilters, sortBy, toggleFilter } from "../model/data";
import { addValidation } from "../model/validation";
import { rangeOf } from "../model/address";
import { openChartPanel, openPanel } from "./panels";
import { openOverlay } from "./ui";
import { openFind } from "./FindBar";
import { insertChart } from "../model/chart";
import { selectChart } from "../grid/ChartLayer";
import type { ChartType } from "../model/types";

/** Chart the selection, select the new chart and open its settings. */
export function addChart(type: ChartType) {
  const res = insertChart(type);
  if (typeof res === "string") return showToast(res);
  selectChart(res.id);
  openChartPanel(res.id);
}

const report = (err: string | null) => err && showToast(err);

/** Turn the selected cells into checkboxes in one step. */
export function insertCheckboxes() {
  const sel = selectSelection(useWorkbook.getState());
  addValidation({ range: rangeOf(sel.anchor, sel.focus), kind: "checkbox", strict: true });
}

/**
 * Bridges the native macOS menu (src-tauri/src/lib.rs) to the app. Keyboard
 * shortcuts are handled in JS first (WebKit lets the page claim them), so
 * these events mostly arrive from clicking the menu with the mouse.
 * Cut / Copy / Paste are native menu items and arrive as DOM clipboard events.
 */
const inTauri = () => "__TAURI_INTERNALS__" in window;

function textField(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement) return el;
  if (el instanceof HTMLTextAreaElement && !el.classList.contains("grid-focus")) return el;
  return null;
}

export function useMenuEvents() {
  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("menu", ({ payload }) => {
          const s = useWorkbook.getState();
          const field = textField();
          if (payload === "undo") field ? document.execCommand("undo") : s.undo();
          else if (payload === "redo") field ? document.execCommand("redo") : s.redo();
          else if (payload === "select_all")
            field ? field.select() : s.select({ anchor: { r: 0, c: 0 }, focus: { r: MAX_ROWS - 1, c: MAX_COLS - 1 } });
          else if (payload === "zoom_in") zoomStep(1);
          else if (payload === "zoom_out") zoomStep(-1);
          else if (payload === "zoom_reset") setZoom(1);
          else if (payload === "gridlines") toggleGridlines();
          else if (payload === "overview") openOverlay("overview");
          else if (payload === "palette") openOverlay("palette");
          else if (payload === "shortcuts") openOverlay("shortcuts");
          else if (payload === "print") openOverlay("print");
          else if (payload === "find") openFind(false);
          else if (payload === "replace") openFind(true);
          else if (payload === "import") void import("./commands").then((m) => m.runImport());
          else if (payload === "export_xlsx") void import("./commands").then((m) => m.runExportExcel());
          else if (payload === "save_copy") void import("./commands").then((m) => m.runSaveCopy());
          else if (payload === "new_workbook") void createWorkbook();
          else if (payload === "home" || payload === "close_workbook") void closeWorkbook();
          else if (payload === "save_version") void promptSaveVersion();
          else if (payload === "versions") useSession.setState({ versionsOpen: !useSession.getState().versionsOpen });
          else if (payload === "sort_asc") report(sortBy("asc"));
          else if (payload === "sort_desc") report(sortBy("desc"));
          else if (payload === "filter") report(toggleFilter());
          else if (payload === "clear_filters") clearAllFilters();
          else if (payload === "cond_format") openPanel("cf");
          else if (payload === "validation") openPanel("dv");
          else if (payload === "checkboxes") insertCheckboxes();
          else if (payload === "chart") addChart("bar");
          else if (payload === "reveal") void revealWorkbook(useSession.getState().file ?? undefined);
        }),
      )
      .then((u) => (cancelled ? u() : (unlisten = u)));
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** ⌘S: name and keep a version (Sankhya already autosaves every change). */
export async function promptSaveVersion() {
  if (!useSession.getState().file) return;
  const label = await askName("Name this version", "e.g. Before Q4 review");
  if (label === null) return;
  await saveVersion(label || "Saved version");
  showToast("Version saved");
}
