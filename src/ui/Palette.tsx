import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkbook } from "../model/store";
import { useTheme } from "../theme/ThemeProvider";
import { getCommands, searchCommands, type Command } from "./commands";
import { closeOverlay, useUi } from "./ui";
import "./find.css";

/** ⌘K: search and run any command. */
export function CommandPalette() {
  const open = useUi((s) => s.palette);
  return open ? <Palette /> : null;
}

function Palette() {
  const { setMode } = useTheme();
  const [query, setQuery] = useState("");
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  // Commands reflect the moment the palette opened (current sheet, filter state…).
  const all = useMemo(() => getCommands({ setMode }), [setMode]);
  const shown = useMemo(() => searchCommands(all, query), [all, query]);

  useEffect(() => setHi(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(".is-hi")?.scrollIntoView({ block: "nearest" });
  }, [hi, shown]);

  const close = () => {
    closeOverlay("palette");
    useWorkbook.getState().focusGrid();
  };
  const run = (c: Command) => {
    closeOverlay("palette");
    useWorkbook.getState().focusGrid();
    c.run();
  };

  // Group headings only when browsing; search results are one ranked list.
  let lastGroup = "";
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command palette">
        <label className="palette-input">
          <Search size={17} strokeWidth={1.75} />
          <input
            autoFocus
            value={query}
            placeholder="Type a command…"
            aria-label="Search commands"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHi((h) => Math.min(shown.length - 1, h + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((h) => Math.max(0, h - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (shown[hi]) run(shown[hi]);
              } else if (e.key === "Escape" || (e.key.toLowerCase() === "k" && e.metaKey)) {
                e.preventDefault();
                close();
              }
            }}
          />
          <button className="find-icon" aria-label="Close" onClick={close}>
            <X size={15} />
          </button>
        </label>
        <div className="palette-list" ref={listRef} role="listbox">
          {shown.map((c, i) => {
            const heading = !query && c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            const Icon = c.icon;
            return (
              <div key={c.id}>
                {heading && <div className="palette-group">{heading}</div>}
                <button
                  role="option"
                  aria-selected={i === hi}
                  className={`palette-item ${i === hi ? "is-hi" : ""}`}
                  onMouseMove={() => i !== hi && setHi(i)}
                  onClick={() => run(c)}
                >
                  {Icon ? <Icon size={15} strokeWidth={1.75} /> : <i style={{ width: 15 }} />}
                  <span>{c.label}</span>
                  {query && <em className="palette-tag">{c.group}</em>}
                  {c.keys && <kbd>{c.keys}</kbd>}
                </button>
              </div>
            );
          })}
          {shown.length === 0 && <p className="palette-empty">No commands match “{query}”.</p>}
        </div>
        <div className="palette-foot">
          <span>↑↓ to move</span>
          <span>↩ to run</span>
          <span>esc to close</span>
        </div>
      </div>
    </div>
  );
}

// ---------- keyboard shortcut sheet ----------

const GRID_KEYS: { group: string; rows: [string, string][] }[] = [
  {
    group: "Moving around",
    rows: [
      ["Move one cell", "← ↑ → ↓"],
      ["Jump to the edge of the data", "⌘ + arrow"],
      ["Extend the selection", "⇧ + arrow"],
      ["Extend to the edge of the data", "⇧⌘ + arrow"],
      ["Next / previous cell", "⇥ / ⇧⇥"],
      ["Down / up after entering", "↩ / ⇧↩"],
      ["Page down / up", "PgDn / PgUp"],
      ["Start of the row / sheet", "Home / ⌘Home"],
    ],
  },
  {
    group: "Editing cells",
    rows: [
      ["Edit the active cell", "F2 or double-click"],
      ["New line inside a cell", "⌥↩"],
      ["Cancel the edit", "esc"],
      ["Clear contents", "⌫"],
      ["Cut / copy / paste", "⌘X / ⌘C / ⌘V"],
      ["Fill a series down / right", "drag the fill handle"],
      ["Fill by copying instead", "⌥ + drag the fill handle"],
      ["Copy / paste formatting only", "⌥⌘C / ⌥⌘V"],
      ["Select several separate blocks", "⌘-click or ⌘-drag"],
      ["Autocomplete a function", "⇥ or ↩"],
      ["Tick / untick checkboxes", "Space"],
      ["Open a dropdown list", "⌥↓"],
    ],
  },
  {
    group: "Charts (when selected)",
    rows: [
      ["Edit chart", "↩ or double-click"],
      ["Nudge", "arrows (⇧ for 10px)"],
      ["Duplicate", "⌘D"],
      ["Delete", "⌫"],
    ],
  },
];

export function ShortcutSheet() {
  const open = useUi((s) => s.shortcuts);
  const { setMode } = useTheme();
  const commands = useMemo(() => (open ? getCommands({ setMode }) : []), [open, setMode]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || (e.key === "/" && e.metaKey)) {
        e.preventDefault();
        closeOverlay("shortcuts");
        useWorkbook.getState().focusGrid();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  if (!open) return null;

  const groups = new Map<string, [string, string][]>();
  for (const c of commands) if (c.keys) groups.set(c.group, [...(groups.get(c.group) ?? []), [c.label, c.keys]]);
  groups.set("Help", [...(groups.get("Help") ?? []), ["Command palette", "⌘K"]]);
  const close = () => {
    closeOverlay("shortcuts");
    useWorkbook.getState().focusGrid();
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="keys" role="dialog" aria-label="Keyboard shortcuts">
        <header>
          <h2>Keyboard shortcuts</h2>
          <button className="find-icon" style={{ marginLeft: "auto" }} aria-label="Close" onClick={close}>
            <X size={15} />
          </button>
        </header>
        <div className="keys-body">
          {[...GRID_KEYS.map((g) => [g.group, g.rows] as const), ...groups].map(([group, rows]) => (
            <section key={group}>
              <h3>{group}</h3>
              {rows.map(([label, keys]) => (
                <div key={label} className="keys-row">
                  <span>{label}</span>
                  <kbd>{keys}</kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
