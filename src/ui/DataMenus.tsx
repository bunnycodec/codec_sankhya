import { ArrowDownAZ, ArrowDownZA, Check, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { cellKey, type Pos } from "../model/address";
import { filterValues, setColumnFilter, shownText, sortBy } from "../model/data";
import { selectActiveSheet, useWorkbook } from "../model/store";
import { listItems, validationAt } from "../model/validation";
import { showToast } from "./overlays";
import "./data.css";

/**
 * Popups the grid opens: the filter menu under a header button, and the
 * dropdown list for a cell with list validation.
 */

interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const usePopup = create<{
  filter: { c: number; at: Anchor } | null;
  list: { pos: Pos; at: Anchor } | null;
}>()(() => ({ filter: null, list: null }));

export const openFilterMenu = (c: number, at: Anchor) => usePopup.setState({ filter: { c, at }, list: null });
export const openListPicker = (pos: Pos, at: Anchor) => usePopup.setState({ list: { pos, at }, filter: null });
const closeAll = () => {
  usePopup.setState({ filter: null, list: null });
  useWorkbook.getState().focusGrid();
};

export function DataPopups() {
  const filter = usePopup((s) => s.filter);
  const list = usePopup((s) => s.list);
  const sheetId = useWorkbook((s) => s.activeSheetId);
  // Switching sheets closes anything open.
  useEffect(() => () => usePopup.setState({ filter: null, list: null }), [sheetId]);
  return createPortal(
    <>
      {filter && <FilterMenu key={`f${filter.c}`} c={filter.c} at={filter.at} />}
      {list && <ListPicker key={`l${list.pos.r},${list.pos.c}`} pos={list.pos} at={list.at} />}
    </>,
    document.body,
  );
}

/** Place a floating panel under (or, if it won't fit, above) its anchor. */
function usePlacement(at: Anchor, ref: React.RefObject<HTMLDivElement | null>, alignRight = false) {
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: at.left, top: at.bottom + 4 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = alignRight ? at.right - w : at.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = at.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, at.top - h - 4);
    setPos({ left, top });
  }, [at, ref, alignRight]);
  return pos;
}

/** Close on outside click / Escape. */
function useDismiss(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && closeAll();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), closeAll());
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [ref]);
}

// ---------- filter menu ----------

function FilterMenu({ c, at }: { c: number; at: Anchor }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = usePlacement(at, ref, true);
  useDismiss(ref);
  const sheet = useWorkbook(selectActiveSheet);
  const values = useMemo(() => (sheet.filter ? filterValues(sheet.id, sheet, c) : []), [sheet, c]);
  const [excluded, setExcluded] = useState(() => new Set(sheet.filter?.columns[c]?.exclude ?? []));
  const [query, setQuery] = useState("");
  if (!sheet.filter) return null;

  const header = shownText(sheet.id, sheet, sheet.filter.range.r0, c) || "Column";
  const q = query.trim().toLowerCase();
  const shown = q ? values.filter((v) => (v.value || "(blanks)").toLowerCase().includes(q)) : values;
  const allOn = shown.every((v) => !excluded.has(v.value));
  const someOn = shown.some((v) => !excluded.has(v.value));
  const active = !!sheet.filter.columns[c];

  const toggle = (v: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });
  const setAll = (on: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      for (const v of shown) {
        if (on) next.delete(v.value);
        else next.add(v.value);
      }
      return next;
    });

  const apply = () => {
    // With a search typed, Apply keeps exactly the matching ticked values (Excel's behaviour).
    let out = excluded;
    if (q) {
      out = new Set(values.map((v) => v.value));
      for (const v of shown) if (!excluded.has(v.value)) out.delete(v.value);
    }
    if (out.size === values.length && values.length > 0) return showToast("Leave at least one value ticked");
    setColumnFilter(c, [...out]);
    closeAll();
  };

  const sort = (dir: "asc" | "desc") => {
    const err = sortBy(dir, c);
    if (err) showToast(err);
    closeAll();
  };

  return (
    <div ref={ref} className="dm dm-filter" style={pos} role="dialog" aria-label={`Filter ${header}`}>
      <div className="dm-title">{header}</div>
      <button className="dm-row" onClick={() => sort("asc")}>
        <ArrowDownAZ size={15} strokeWidth={1.75} /> Sort A → Z
      </button>
      <button className="dm-row" onClick={() => sort("desc")}>
        <ArrowDownZA size={15} strokeWidth={1.75} /> Sort Z → A
      </button>
      <div className="dm-sep" />
      <label className="dm-search">
        <Search size={13} strokeWidth={1.75} />
        <input
          autoFocus
          placeholder="Search values"
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && apply()}
        />
      </label>
      <div className="dm-list" role="group">
        <label className="dm-check dm-check--all">
          <Tick on={allOn} mixed={!allOn && someOn} onClick={() => setAll(!allOn)} />
          <span>{q ? "Select all results" : "Select all"}</span>
        </label>
        {shown.map((v) => (
          <label key={v.value} className="dm-check">
            <Tick on={!excluded.has(v.value)} onClick={() => toggle(v.value)} />
            <span className={v.value ? "" : "dm-blank"}>{v.value || "(Blanks)"}</span>
            <em>{v.count}</em>
          </label>
        ))}
        {shown.length === 0 && <p className="dm-none">No matching values</p>}
      </div>
      <div className="dm-actions">
        {active && (
          <button
            className="btn-ghost"
            onClick={() => {
              setColumnFilter(c, []);
              closeAll();
            }}
          >
            Clear filter
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button className="btn-ghost" onClick={closeAll}>
          Cancel
        </button>
        <button className="btn-primary" onClick={apply}>
          Apply
        </button>
      </div>
    </div>
  );
}

function Tick({ on, mixed, onClick }: { on: boolean; mixed?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? "mixed" : on}
      className={`dm-tick ${on || mixed ? "is-on" : ""}`}
      onClick={(e) => {
        e.preventDefault();
        onClick();
      }}
    >
      {on ? <Check size={11} strokeWidth={3} /> : mixed ? <i /> : null}
    </button>
  );
}

// ---------- dropdown list ----------

function ListPicker({ pos, at }: { pos: Pos; at: Anchor }) {
  const ref = useRef<HTMLDivElement>(null);
  const place = usePlacement(at, ref);
  useDismiss(ref);
  const workbook = useWorkbook((s) => s.workbook);
  const sheet = useWorkbook(selectActiveSheet);
  const rule = validationAt(sheet, pos);
  const items = useMemo(() => (rule ? listItems(workbook, sheet, rule) : []), [workbook, sheet, rule]);
  const current = sheet.cells[cellKey(pos.r, pos.c)]?.raw ?? "";
  const [query, setQuery] = useState("");
  const shown = query ? items.filter((x) => x.toLowerCase().includes(query.toLowerCase())) : items;
  const [hi, setHi] = useState(() => Math.max(0, items.findIndex((x) => x.toLowerCase() === current.toLowerCase())));
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector(".is-hi")?.scrollIntoView({ block: "nearest" });
  }, [hi]);
  // Without a search box, the list itself takes the keyboard.
  useEffect(() => {
    if (items.length <= 7) listRef.current?.focus({ preventScroll: true });
  }, [items.length]);

  const pick = (raw: string) => {
    useWorkbook.getState().setCells([{ r: pos.r, c: pos.c, raw }], raw ? "Pick from list" : "Clear");
    closeAll();
  };

  return (
    <div ref={ref} className="dm dm-list-picker" style={{ ...place, minWidth: Math.max(180, at.right - at.left) }} role="listbox">
      {items.length > 7 && (
        <label className="dm-search">
          <Search size={13} strokeWidth={1.75} />
          <input
            autoFocus
            placeholder="Type to filter"
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setHi(0);
            }}
            onKeyDown={(e) => keys(e)}
          />
        </label>
      )}
      <div
        ref={listRef}
        className="dm-options"
        tabIndex={-1}
        onKeyDown={(e) => keys(e)}
      >
        {shown.map((item, i) => (
          <button
            key={item}
            role="option"
            aria-selected={item.toLowerCase() === current.toLowerCase()}
            className={`dm-option ${i === hi ? "is-hi" : ""}`}
            onMouseEnter={() => setHi(i)}
            onClick={() => pick(item)}
          >
            <span className="pop-check">{item.toLowerCase() === current.toLowerCase() && <Check size={13} />}</span>
            {item}
          </button>
        ))}
        {items.length === 0 && <p className="dm-none">This list has no items. Edit it in Data validation.</p>}
        {items.length > 0 && shown.length === 0 && <p className="dm-none">No match</p>}
      </div>
      {current && (
        <>
          <div className="dm-sep" />
          <button className="dm-row dm-row--muted" onClick={() => pick("")}>
            Clear cell
          </button>
        </>
      )}
    </div>
  );

  function keys(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(shown.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (shown[hi]) pick(shown[hi]);
    }
  }
}
