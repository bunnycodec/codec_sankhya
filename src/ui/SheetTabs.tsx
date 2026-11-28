import { LayoutGrid, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  TAB_COLOURS,
  addSheet,
  deleteSheet,
  duplicateSheet,
  moveSheet,
  renameSheet,
  setSheetColour,
  setSheetHidden,
} from "../model/sheets";
import { sendSheet, openWorkbook, useSession } from "../io/session";
import { storage } from "../io/storage";
import { useWorkbook } from "../model/store";
import type { Sheet } from "../model/types";
import { openMenu, showToast, undoToast, type MenuEntry } from "./overlays";
import "./tabs.css";

/**
 * Pill sheet tabs. Click to switch · double-click to rename · drag to reorder
 * · × to delete instantly (with Undo) · right-click for everything else.
 */
export function SheetTabs({ onOverview }: { onOverview: () => void }) {
  const sheets = useWorkbook((s) => s.workbook.sheets);
  const active = useWorkbook((s) => s.activeSheetId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sending, setSending] = useState<Sheet | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; slot: number } | null>(null);
  const tabRefs = useRef(new Map<string, HTMLElement>());
  const visible = sheets.filter((s) => !s.hidden);
  const hiddenCount = sheets.length - visible.length;

  const activate = (id: string) => {
    useWorkbook.getState().setActiveSheet(id);
    useWorkbook.getState().focusGrid();
  };

  const quickDelete = (sheet: Sheet) => {
    const err = deleteSheet(sheet.id);
    if (err) showToast(err);
    else undoToast(`Deleted “${sheet.name}”`);
  };

  // ---- drag to reorder ----
  const onTabMouseDown = (e: React.MouseEvent, sheet: Sheet) => {
    if (e.button !== 0 || renaming) return;
    const startX = e.clientX;
    let dragging = false;
    let slot = -1;
    const others = visible.filter((s) => s.id !== sheet.id);

    const onMove = (ev: MouseEvent) => {
      if (!dragging && Math.abs(ev.clientX - startX) < 5) return;
      dragging = true;
      slot = others.length;
      for (let i = 0; i < others.length; i++) {
        const r = tabRefs.current.get(others[i].id)?.getBoundingClientRect();
        if (r && ev.clientX < r.left + r.width / 2) {
          slot = i;
          break;
        }
      }
      setDrag({ id: sheet.id, x: ev.clientX, slot });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDrag(null);
      if (!dragging) return activate(sheet.id);
      // Map the visible slot to an index in the full list (hidden sheets keep their places).
      const rest = useWorkbook.getState().workbook.sheets.filter((s) => s.id !== sheet.id);
      const toIndex =
        slot < others.length ? rest.findIndex((s) => s.id === others[slot].id) : rest.findIndex((s) => s.id === others.at(-1)?.id) + 1;
      moveSheet(sheet.id, toIndex);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const menuFor = (sheet: Sheet): MenuEntry[] => {
    const i = sheets.indexOf(sheet);
    const hidden = sheets.filter((s) => s.hidden);
    return [
      { label: "Rename", keys: "double-click", onSelect: () => setRenaming(sheet.id) },
      { label: "Duplicate", onSelect: () => duplicateSheet(sheet.id) },
      { label: "Move or copy to another workbook…", onSelect: () => setSending(sheet) },
      {
        custom: (
          <div className="tab-colours" aria-label="Tab colour">
            {TAB_COLOURS.map((c) => (
              <button
                key={c}
                className={sheet.colour === c ? "is-on" : ""}
                style={{ background: c }}
                aria-label={`Tab colour ${c}`}
                onClick={() => setSheetColour(sheet.id, c)}
              />
            ))}
          </div>
        ),
      },
      "sep",
      { label: "Move left", disabled: i === 0, onSelect: () => moveSheet(sheet.id, i - 1) },
      { label: "Move right", disabled: i === sheets.length - 1, onSelect: () => moveSheet(sheet.id, i + 1) },
      {
        label: "Hide",
        disabled: visible.length <= 1,
        onSelect: () => {
          const err = setSheetHidden(sheet.id, true);
          if (err) showToast(err);
        },
      },
      ...hidden.map((h) => ({ label: `Unhide “${h.name}”`, onSelect: () => setSheetHidden(h.id, false) })),
      "sep",
      { label: "Delete sheet", danger: true, disabled: visible.length <= 1, onSelect: () => quickDelete(sheet) },
    ];
  };

  return (
    <div className="tabs-wrap">
      <button className="tab-icon" title="All sheets" aria-label="All sheets" onClick={onOverview}>
        <LayoutGrid size={15} strokeWidth={1.75} />
        {hiddenCount > 0 && <span className="tab-badge">{hiddenCount}</span>}
      </button>
      <nav className="tabs" aria-label="Sheets">
        {visible.map((sheet, i) => (
          <div
            key={sheet.id}
            ref={(el) => {
              if (el) tabRefs.current.set(sheet.id, el);
              else tabRefs.current.delete(sheet.id);
            }}
            className={[
              "tab",
              sheet.id === active ? "is-active" : "",
              drag?.id === sheet.id ? "is-dragging" : "",
              drag && drag.id !== sheet.id && slotIndex(visible, drag) === i ? "drop-before" : "",
              drag && drag.slot >= visible.length - 1 && i === visible.length - 1 && drag.id !== sheet.id ? "drop-after" : "",
            ].join(" ")}
            role="tab"
            aria-selected={sheet.id === active}
            onMouseDown={(e) => onTabMouseDown(e, sheet)}
            onDoubleClick={() => setRenaming(sheet.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(e, menuFor(sheet));
            }}
          >
            <i style={{ background: sheet.colour }} />
            {renaming === sheet.id ? (
              <RenameInput sheet={sheet} done={() => setRenaming(null)} />
            ) : (
              <span className="tab-name">{sheet.name}</span>
            )}
            {visible.length > 1 && renaming !== sheet.id && (
              <button
                className="tab-close"
                title={`Delete “${sheet.name}”`}
                aria-label={`Delete ${sheet.name}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  quickDelete(sheet);
                }}
              >
                <X size={12} strokeWidth={2.2} />
              </button>
            )}
          </div>
        ))}
        <button className="tab tab--add" onClick={addSheet} title="Add sheet" aria-label="Add sheet">
          <Plus size={14} />
        </button>
      </nav>
      {sending && <SendSheetDialog sheet={sending} canMove={visible.length > 1 || sheets.length > 1} done={() => setSending(null)} />}
    </div>
  );
}

/** Pick a destination workbook for a copy (or move) of a sheet. */
function SendSheetDialog({ sheet, canMove, done }: { sheet: Sheet; canMove: boolean; done: () => void }) {
  const current = useSession((s) => s.file);
  const [files, setFiles] = useState<string[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [move, setMove] = useState(false);

  useEffect(() => {
    void storage.list().then((l) => setFiles(l.map((f) => f.name).filter((n) => n !== current)));
  }, [current]);

  const go = async () => {
    const name = await sendSheet(sheet.id, target, move && canMove);
    done();
    showToast(`${move && canMove ? "Moved" : "Copied"} “${sheet.name}” to “${name}”`, { label: "Open", run: () => void openWorkbook(name) });
  };

  return (
    <div className="ask-backdrop" onMouseDown={(e) => e.target === e.currentTarget && done()}>
      <div className="ask send" role="dialog" aria-label="Move or copy sheet">
        <label>Move or copy “{sheet.name}” to…</label>
        <div className="send-list" role="radiogroup">
          <button role="radio" aria-checked={target === null} className={target === null ? "is-on" : ""} onClick={() => setTarget(null)}>
            <Plus size={14} /> New workbook
          </button>
          {files?.map((f) => (
            <button key={f} role="radio" aria-checked={target === f} className={target === f ? "is-on" : ""} onClick={() => setTarget(f)}>
              {f}
            </button>
          ))}
        </div>
        <label className="send-move">
          <input type="checkbox" checked={move && canMove} disabled={!canMove} onChange={(e) => setMove(e.target.checked)} /> Move (remove it from
          this workbook)
        </label>
        <div className="ask-actions">
          <button className="btn-ghost" onClick={done}>
            Cancel
          </button>
          <button className="btn-primary" onClick={() => void go()}>
            {move && canMove ? "Move" : "Copy"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Which visible tab the drop indicator sits before. */
function slotIndex(visible: Sheet[], drag: { id: string; slot: number }): number {
  const others = visible.filter((s) => s.id !== drag.id);
  const target = others[drag.slot];
  return target ? visible.indexOf(target) : -1;
}

function RenameInput({ sheet, done }: { sheet: Sheet; done: () => void }) {
  const [value, setValue] = useState(sheet.name);
  const ref = useRef<HTMLInputElement>(null);
  const settled = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = () => {
    if (settled.current) return;
    const err = renameSheet(sheet.id, value);
    if (err) {
      showToast(err);
      ref.current?.focus();
      return;
    }
    settled.current = true;
    done();
    useWorkbook.getState().focusGrid();
  };

  return (
    <input
      ref={ref}
      className="tab-rename"
      value={value}
      size={Math.max(4, value.length)}
      maxLength={31}
      spellCheck={false}
      aria-label="Sheet name"
      onChange={(e) => setValue(e.target.value)}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          settled.current = true;
          done();
          useWorkbook.getState().focusGrid();
        }
      }}
      onBlur={() => {
        // Clicking away keeps a valid name; an invalid one is abandoned.
        if (!settled.current && !renameSheet(sheet.id, value)) settled.current = true;
        done();
      }}
    />
  );
}
