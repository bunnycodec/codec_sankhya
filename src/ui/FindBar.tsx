import { ChevronDown, ChevronRight, ChevronUp, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { a1 } from "../model/address";
import { findAll, replaceAll, replaceOne, type FindOptions, type Match } from "../model/find";
import { selectSelection, useWorkbook } from "../model/store";
import { showToast } from "./overlays";
import "./find.css";

/** Find (⌘F) and Replace (⌥⌘F), floating over the top-right of the grid. */

export const useFind = create<{ open: boolean; replace: boolean; tick: number }>()(() => ({ open: false, replace: false, tick: 0 }));

export function openFind(replace = false) {
  useFind.setState((s) => ({ open: true, replace: replace || (s.open && s.replace), tick: s.tick + 1 }));
}

const closeFind = () => {
  useFind.setState({ open: false });
  useWorkbook.getState().focusGrid();
};

// Options survive closing and reopening, like in most Mac apps.
let remembered: Omit<FindOptions, "query"> & { query: string; replacement: string } = {
  query: "",
  replacement: "",
  matchCase: false,
  wholeCell: false,
  allSheets: true,
};

export function FindBar() {
  const open = useFind((s) => s.open);
  return open ? <Bar /> : null;
}

function Bar() {
  const replaceMode = useFind((s) => s.replace);
  const tick = useFind((s) => s.tick);
  const workbook = useWorkbook((s) => s.workbook);
  const activeSheetId = useWorkbook((s) => s.activeSheetId);
  const [o, setO] = useState(remembered);
  const [index, setIndex] = useState(-1);
  const findRef = useRef<HTMLInputElement>(null);
  remembered = o;

  // Fresh results whenever the search or the document changes.
  const matches = useMemo(() => findAll(workbook, activeSheetId, o), [workbook, o.query, o.matchCase, o.wholeCell, o.allSheets, o.allSheets ? null : activeSheetId]);

  useEffect(() => {
    findRef.current?.focus();
    findRef.current?.select();
  }, [tick]);

  // Keep the index on the active cell when it is a match (after edits / replacing).
  useEffect(() => {
    const s = useWorkbook.getState();
    const at = selectSelection(s).anchor;
    const i = matches.findIndex((m) => m.sheetId === s.activeSheetId && m.r === at.r && m.c === at.c);
    setIndex(i);
  }, [matches]);

  const set = (patch: Partial<typeof o>) => setO((prev) => ({ ...prev, ...patch }));

  /** The match after (or before) the active cell, in reading order across sheets. */
  const nextFrom = (list: Match[], dir: 1 | -1): number => {
    if (!list.length) return -1;
    const s = useWorkbook.getState();
    const order = s.workbook.sheets.map((x) => x.id);
    const at = selectSelection(s).anchor;
    const here = [order.indexOf(s.activeSheetId), at.r, at.c];
    const cmp = (m: Match) => order.indexOf(m.sheetId) - here[0] || m.r - here[1] || m.c - here[2];
    let i = -1;
    if (dir > 0) i = list.findIndex((m) => cmp(m) > 0);
    else for (let j = list.length - 1; j >= 0 && i < 0; j--) if (cmp(list[j]) < 0) i = j;
    return i >= 0 ? i : dir > 0 ? 0 : list.length - 1;
  };

  const show = (m: Match) => useWorkbook.getState().goTo(m.sheetId, m);

  const go = (dir: 1 | -1) => {
    const i = nextFrom(matches, dir);
    if (i < 0) return;
    show(matches[i]);
    setIndex(i);
  };

  const replace = () => {
    const cur = matches[index];
    if (!cur) return go(1);
    replaceOne(cur, o, o.replacement);
    const s = useWorkbook.getState();
    const fresh = findAll(s.workbook, s.activeSheetId, o);
    const i = nextFrom(fresh, 1);
    if (i >= 0) show(fresh[i]);
  };

  const all = () => {
    const n = replaceAll(o, o.replacement);
    showToast(n ? `Replaced in ${n} cell${n > 1 ? "s" : ""}` : "Nothing to replace");
  };

  const sheetName = (id: string) => workbook.sheets.find((x) => x.id === id)?.name ?? "";
  const cur = matches[index];
  const status = !o.query ? "" : !matches.length ? "No results" : index >= 0 ? `${index + 1} of ${matches.length}` : `${matches.length} found`;

  return (
    <div className="find" role="search" onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), closeFind())}>
      <div className="find-row">
        <button
          className="find-icon"
          title={replaceMode ? "Hide replace" : "Show replace  ⌥⌘F"}
          aria-label={replaceMode ? "Hide replace" : "Show replace"}
          onClick={() => useFind.setState({ replace: !replaceMode })}
        >
          {replaceMode ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <label className="find-field">
          <Search size={13} strokeWidth={1.75} />
          <input
            ref={findRef}
            value={o.query}
            placeholder={o.allSheets ? "Find in all sheets" : "Find in this sheet"}
            aria-label="Find"
            spellCheck={false}
            onChange={(e) => set({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                go(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span className="find-count">{status}</span>
        </label>
        <button className="find-icon" title="Previous  ⇧↩" aria-label="Previous match" disabled={!matches.length} onClick={() => go(-1)}>
          <ChevronUp size={15} />
        </button>
        <button className="find-icon" title="Next  ↩" aria-label="Next match" disabled={!matches.length} onClick={() => go(1)}>
          <ChevronDown size={15} />
        </button>
        <button className="find-icon" title="Close  esc" aria-label="Close find" onClick={closeFind}>
          <X size={14} />
        </button>
      </div>
      <div className="find-opts">
        <Chip on={o.matchCase} onClick={() => set({ matchCase: !o.matchCase })} label="Match case" />
        <Chip on={o.wholeCell} onClick={() => set({ wholeCell: !o.wholeCell })} label="Whole cell" />
        <Chip on={o.allSheets} onClick={() => set({ allSheets: !o.allSheets })} label="All sheets" />
        {cur && o.allSheets && <span className="find-where">{`${sheetName(cur.sheetId)} › ${a1(cur)}`}</span>}
      </div>
      {replaceMode && (
        <div className="find-row find-row--replace">
          <label className="find-field">
            <input
              value={o.replacement}
              placeholder="Replace with"
              aria-label="Replace with"
              spellCheck={false}
              onChange={(e) => set({ replacement: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  replace();
                }
              }}
            />
          </label>
          <button className="btn-ghost find-btn" disabled={!matches.length} onClick={replace}>
            Replace
          </button>
          <button className="btn-primary find-btn" disabled={!matches.length} onClick={all}>
            Replace all
          </button>
        </div>
      )}
    </div>
  );
}

function Chip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button className={`find-chip ${on ? "is-on" : ""}`} aria-pressed={on} onClick={onClick}>
      {label}
    </button>
  );
}
