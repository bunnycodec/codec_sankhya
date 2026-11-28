import { Printer } from "lucide-react";
import { useState } from "react";
import { printPage } from "../io/external";
import { buildPrint, type PrintOptions } from "../io/print";
import { rangeOf } from "../model/address";
import { selectSelection, useWorkbook } from "../model/store";
import { showToast } from "./overlays";
import { closeOverlay, useUi } from "./ui";
import "./find.css";

// Choices are remembered for the session.
let last: PrintOptions = { scope: "sheet", landscape: false, fit: true, gridlines: false };

/** ⌘P: what to print, then the macOS print panel (with Save as PDF). */
export function PrintDialog() {
  const open = useUi((s) => s.print);
  return open ? <Dialog /> : null;
}

function Dialog() {
  const [o, setO] = useState(last);
  const set = (p: Partial<PrintOptions>) => setO((prev) => (last = { ...prev, ...p }));
  const multi = useWorkbook((s) => s.workbook.sheets.filter((x) => !x.hidden).length > 1);
  const close = () => {
    closeOverlay("print");
    useWorkbook.getState().focusGrid();
  };

  const go = async () => {
    const s = useWorkbook.getState();
    const sel = selectSelection(s);
    const n = buildPrint(s.workbook, s.activeSheetId, rangeOf(sel.anchor, sel.focus), o);
    close();
    if (!n) return showToast("Nothing to print here yet");
    // Let the layout settle before the print panel captures it.
    await new Promise((r) => setTimeout(r, 50));
    try {
      await printPage();
    } catch (e) {
      showToast(`Couldn't open printing: ${(e as Error).message}`);
    }
  };

  const Seg = <K extends keyof PrintOptions>({ k, options }: { k: K; options: [PrintOptions[K], string][] }) => (
    <div className={`rp-seg ${options.length === 2 ? "rp-seg--2" : ""}`} role="radiogroup">
      {options.map(([v, label]) => (
        <button key={label} type="button" role="radio" aria-checked={o[k] === v} className={o[k] === v ? "is-on" : ""} onClick={() => set({ [k]: v } as Partial<PrintOptions>)}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="ask-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="ask print-dlg rp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
        onKeyDown={(e) => e.key === "Escape" && close()}
      >
        <h2>Print or save as PDF</h2>
        <div className="rp-field">
          <span>Print</span>
          <Seg
            k="scope"
            options={[
              ["sheet", "This sheet"],
              ...(multi ? ([["all", "All sheets"]] as [PrintOptions["scope"], string][]) : []),
              ["selection", "Selection"],
            ]}
          />
        </div>
        <div className="rp-field">
          <span>Orientation</span>
          <Seg
            k="landscape"
            options={[
              [false, "Portrait"],
              [true, "Landscape"],
            ]}
          />
        </div>
        <label className="rp-toggle">
          <input type="checkbox" checked={o.fit} onChange={(e) => set({ fit: e.target.checked })} /> Fit to page width
        </label>
        <label className="rp-toggle">
          <input type="checkbox" checked={o.gridlines} onChange={(e) => set({ gridlines: e.target.checked })} /> Print gridlines
        </label>
        <p className="rp-hint">The macOS print panel opens next — choose “Save as PDF” there for a PDF.</p>
        <div className="ask-actions">
          <button type="button" className="btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" autoFocus>
            <Printer size={14} /> Print…
          </button>
        </div>
      </form>
    </div>
  );
}
