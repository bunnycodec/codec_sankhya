import { History, House } from "lucide-react";
import { useEffect, useState } from "react";
import { Logo } from "../brand/Logo";
import { CanvasGrid } from "../grid/CanvasGrid";
import { useWorkbook } from "../model/store";
import { closeWorkbook, renameWorkbook, useSession } from "../io/session";
import { FormulaBar } from "./FormulaBar";
import { useMenuEvents } from "./menu";
import { AppearanceButton } from "./Home";
import { ContextMenuHost, ToastHost, showToast } from "./overlays";
import { AskHost, VersionPanel } from "./VersionPanel";
import { RulesPanel } from "./RulesPanel";
import { FindBar, openFind } from "./FindBar";
import { CommandPalette, ShortcutSheet } from "./Palette";
import { PrintDialog } from "./PrintDialog";
import { closeOverlay, openOverlay, useUi } from "./ui";
import { runExportExcel, runImport, runSaveCopy } from "./commands";
import { SheetOverview } from "./SheetOverview";
import { SheetTabs } from "./SheetTabs";
import { StatusBar } from "./StatusBar";
import { Toolbar } from "./Toolbar";
import "./shell.css";

/**
 * The workbook window:
 *   title bar → floating toolbar → formula bar → grid → sheet tabs + status.
 */
export function AppShell() {
  const overview = useUi((u) => u.overview);
  useMenuEvents();
  useShellKeys();
  const name = useWorkbook((s) => s.workbook.name);
  const versionsOpen = useSession((s) => s.versionsOpen);

  useEffect(() => {
    document.title = `${name} — Sankhya`;
  }, [name]);

  return (
    <div className="shell">
      <TitleBar name={name} />
      <div className="shell-chrome">
        <Toolbar />
        <FormulaBar />
      </div>
      <div className="shell-grid">
        <CanvasGrid />
        {versionsOpen ? <VersionPanel /> : <RulesPanel />}
        <FindBar />
      </div>
      <footer className="shell-footer">
        <SheetTabs onOverview={() => openOverlay("overview")} />
        <StatusBar />
      </footer>
      {overview && <SheetOverview onClose={() => closeOverlay("overview")} />}
      <CommandPalette />
      <ShortcutSheet />
      <PrintDialog />
      <ContextMenuHost />
      <ToastHost />
      <AskHost />
    </div>
  );
}

function TitleBar({ name }: { name: string }) {
  const status = useSession((s) => s.status);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const versionsOpen = useSession((s) => s.versionsOpen);

  const commit = async () => {
    const file = useSession.getState().file;
    if (!file) return setEditing(false);
    const err = await renameWorkbook(file, value);
    if (err) showToast(err);
    else setEditing(false);
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <button className="tbar-btn" title="All workbooks  ⇧⌘H" aria-label="All workbooks" onClick={() => void closeWorkbook()}>
        <House size={15} strokeWidth={1.75} />
      </button>
      <div className="tbar-title" data-tauri-drag-region>
        <Logo size={15} />
        {editing ? (
          <input
            className="tbar-rename"
            autoFocus
            value={value}
            spellCheck={false}
            aria-label="Workbook name"
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void commit();
              if (e.key === "Escape") setEditing(false);
            }}
            onBlur={() => setEditing(false)}
          />
        ) : (
          <button
            className="tbar-name"
            title="Rename workbook"
            onClick={() => {
              setValue(name);
              setEditing(true);
            }}
          >
            {name}
          </button>
        )}
        <span className={`tbar-saved is-${status}`} data-tauri-drag-region>
          {status === "saving" ? "Saving…" : status === "unsaved" ? "Edited" : status === "error" ? "Couldn't save" : "Saved"}
        </span>
      </div>
      <div className="tbar-right">
        <button
          className={`tbar-btn ${versionsOpen ? "is-on" : ""}`}
          title="Version history  ⌥⌘S"
          aria-label="Version history"
          onClick={() => useSession.setState({ versionsOpen: !versionsOpen })}
        >
          <History size={15} strokeWidth={1.75} />
        </button>
        <AppearanceButton />
      </div>
    </header>
  );
}

/**
 * Window-wide shortcuts (they work from the grid, panels and the find bar).
 * The grid handles cell-level keys itself and lets these bubble up.
 */
function useShellKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.defaultPrevented) return;
      const k = e.key.toLowerCase();
      const code = e.code;
      let handled = true;
      if (k === "k" && !e.shiftKey) {
        if (useUi.getState().palette) closeOverlay("palette");
        else openOverlay("palette");
      } else if (code === "KeyF" && e.altKey) openFind(true);
      else if (k === "f" && !e.shiftKey) openFind(false);
      else if (k === "/" || code === "Slash") openOverlay("shortcuts");
      else if (k === "p" && !e.shiftKey) openOverlay("print");
      else if (k === "o" && !e.shiftKey) void runImport();
      else if (k === "e" && e.shiftKey) void runExportExcel();
      else if (k === "s" && e.shiftKey) void runSaveCopy();
      else if (k === "o" && e.shiftKey) openOverlay("overview");
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
