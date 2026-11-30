import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowDownZA,
  Baseline,
  Bold,
  ChartColumn,
  ChartLine,
  ChartPie,
  Check,
  ChevronDown,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  Eraser,
  Funnel,
  Grid2x2,
  Highlighter,
  ListChecks,
  ListFilter,
  SquareCheck,
  SquareChevronDown,
  IndianRupee,
  Italic,
  PaintBucket,
  Paintbrush,
  PanelBottom,
  Percent,
  Redo2,
  Search,
  Sigma,
  Square,
  SquareDashed,
  Strikethrough,
  TableCellsMerge,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  TextWrap,
  Underline,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { NUMBER_FORMATS } from "../engine/format";
import { cellKey, colName, parseNumber } from "../model/address";
import {
  changeDecimals,
  clearFormatting,
  setAlign,
  setBorders,
  setColor,
  setFill,
  setFont,
  setNumberFormat,
  setSize,
  setVAlign,
  toggle,
  toggleMerge,
  toggleNumberFormat,
} from "../model/commands";
import { selectActiveSheet, selectSelection, useWorkbook } from "../model/store";
import { FILL_COLOURS, FONT_FAMILIES, FONT_SIZES, TEXT_COLOURS, mergeAt, swatch, type Swatch } from "../model/style";
import type { CellStyle, VAlign } from "../model/types";
import { useTheme } from "../theme/ThemeProvider";
import { Popover } from "./Popover";
import { sortBy, toggleFilter } from "../model/data";
import { addChart, insertCheckboxes } from "./menu";
import { showToast } from "./overlays";
import { openPanel, togglePanel, usePanel } from "./panels";
import { openOverlay } from "./ui";
import { startPainting, stopPainting, usePainter } from "../model/paintFormat";
import "./toolbar.css";

/** The floating, compact toolbar: every control acts on the selection. */

const ICON = { size: 16, strokeWidth: 1.75 } as const;

/** Run a command, then hand keyboard focus back to the grid. */
const run = (fn: () => void) => () => {
  fn();
  useWorkbook.getState().focusGrid();
};

function Btn({
  icon: Icon,
  label,
  keys,
  on,
  disabled,
  onClick,
  children,
}: {
  icon?: LucideIcon;
  label: string;
  keys?: string;
  on?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      className={`tb-btn ${on ? "is-on" : ""}`}
      title={disabled ? `${label} (coming soon)` : keys ? `${label}  ${keys}` : label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick && run(onClick)}
    >
      {Icon && <Icon {...ICON} />}
      {children}
    </button>
  );
}

/** Copy formatting: click, then select cells to paste it. Double-click keeps it on until Esc. */
function PainterButton() {
  const painting = usePainter((s) => s.painting);
  const sticky = usePainter((s) => s.sticky);
  return (
    <button
      className={`tb-btn ${painting ? "is-on" : ""}`}
      title={"Copy formatting  ⌥⌘C\nClick, then select cells to paste it. Double-click to paste in several places; Esc to stop."}
      aria-label="Copy formatting"
      aria-pressed={painting}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.detail === 2) startPainting(true);
        else if (painting) stopPainting();
        else startPainting(false);
        useWorkbook.getState().focusGrid();
      }}
    >
      <Paintbrush {...ICON} />
      {sticky && <span className="tb-sticky" aria-hidden />}
    </button>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <div className="tb-group">{children}</div>;
}

export function Toolbar() {
  const style: CellStyle = useWorkbook((s) => {
    const sel = selectSelection(s);
    return selectActiveSheet(s).cells[cellKey(sel.anchor.r, sel.anchor.c)]?.style;
  }) ?? {};
  const merged = useWorkbook((s) => !!mergeAt(selectActiveSheet(s).merges, selectSelection(s).anchor));
  const canUndo = useWorkbook((s) => s.past.length > 0);
  const canRedo = useWorkbook((s) => s.future.length > 0);
  const { resolved } = useTheme();
  const family = FONT_FAMILIES.find((f) => f.id === (style.font ?? "sans"))!;
  const fmt = style.fmt ?? "general";
  const hasFilter = useWorkbook((s) => !!selectActiveSheet(s).filter);
  const panel = usePanel((s) => s.panel);

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Popover
        className="tb-select tb-select--font"
        title="Font"
        button={
          <>
            <span style={{ fontFamily: family.css }}>{family.label}</span> <ChevronDown size={13} />
          </>
        }
      >
        {(close) =>
          FONT_FAMILIES.map((f) => (
            <MenuItem key={f.id} checked={family.id === f.id} onClick={() => (setFont(f.id), close())}>
              <span style={{ fontFamily: f.css, fontSize: 14 }}>{f.label}</span>
            </MenuItem>
          ))
        }
      </Popover>
      <Popover
        className="tb-select tb-select--narrow"
        title="Font size"
        button={
          <>
            {style.size ?? 13} <ChevronDown size={13} />
          </>
        }
      >
        {(close) => (
          <div className="pop-sizes">
            {FONT_SIZES.map((n) => (
              <MenuItem key={n} checked={(style.size ?? 13) === n} onClick={() => (setSize(n), close())}>
                <span className="num">{n}</span>
              </MenuItem>
            ))}
          </div>
        )}
      </Popover>

      <Group>
        <Btn icon={Undo2} label="Undo" keys="⌘Z" disabled={!canUndo} onClick={() => useWorkbook.getState().undo()} />
        <Btn icon={Redo2} label="Redo" keys="⇧⌘Z" disabled={!canRedo} onClick={() => useWorkbook.getState().redo()} />
      </Group>

      <Group>
        <Btn icon={Bold} label="Bold" keys="⌘B" on={style.b} onClick={() => toggle("b")} />
        <Btn icon={Italic} label="Italic" keys="⌘I" on={style.i} onClick={() => toggle("i")} />
        <Btn icon={Underline} label="Underline" keys="⌘U" on={style.u} onClick={() => toggle("u")} />
        <Btn icon={Strikethrough} label="Strikethrough" keys="⇧⌘X" on={style.s} onClick={() => toggle("s")} />
        <Popover
          className="tb-btn tb-btn--swatch"
          title="Text colour"
          button={
            <>
              <Baseline {...ICON} />
              <i style={{ background: swatch(TEXT_COLOURS, style.color, resolved) ?? "var(--ink)" }} />
            </>
          }
        >
          {(close) => <SwatchGrid list={TEXT_COLOURS} current={style.color} none="Automatic" onPick={(id) => (setColor(id), close())} />}
        </Popover>
        <Popover
          className="tb-btn tb-btn--swatch"
          title="Fill colour"
          button={
            <>
              <PaintBucket {...ICON} />
              <i style={{ background: swatch(FILL_COLOURS, style.fill, resolved) ?? "transparent" }} />
            </>
          }
        >
          {(close) => <SwatchGrid list={FILL_COLOURS} current={style.fill} none="No fill" fill onPick={(id) => (setFill(id), close())} />}
        </Popover>
      </Group>

      <Group>
        <Btn icon={TextAlignStart} label="Align left" on={style.h === "left"} onClick={() => setAlign("left")} />
        <Btn icon={TextAlignCenter} label="Align centre" on={style.h === "center"} onClick={() => setAlign("center")} />
        <Btn icon={TextAlignEnd} label="Align right" on={style.h === "right"} onClick={() => setAlign("right")} />
        <Popover className="tb-btn" title="Vertical alignment" button={<VIcon v={style.v} />}>
          {(close) =>
            (["top", "middle", "bottom"] as VAlign[]).map((v) => (
              <MenuItem key={v} checked={(style.v ?? "middle") === v} onClick={() => (setVAlign(v), close())}>
                <VIcon v={v} /> {v[0].toUpperCase() + v.slice(1)}
              </MenuItem>
            ))
          }
        </Popover>
        <Btn icon={TextWrap} label="Wrap text" on={style.wrap} onClick={() => toggle("wrap")} />
        <Btn icon={TableCellsMerge} label={merged ? "Unmerge cells" : "Merge & centre"} on={merged} onClick={toggleMerge} />
        <Popover className="tb-btn" title="Borders" button={<Grid2x2 {...ICON} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (setBorders("all"), close())}>
                <Grid2x2 {...ICON} /> All borders
              </MenuItem>
              <MenuItem onClick={() => (setBorders("outline"), close())}>
                <Square {...ICON} /> Outline
              </MenuItem>
              <MenuItem onClick={() => (setBorders("bottom"), close())}>
                <PanelBottom {...ICON} /> Bottom border
              </MenuItem>
              <MenuItem onClick={() => (setBorders("none"), close())}>
                <SquareDashed {...ICON} /> No borders
              </MenuItem>
            </>
          )}
        </Popover>
      </Group>

      <Group>
        <Popover
          className="tb-select tb-select--fmt"
          title="Number format"
          button={
            <>
              {NUMBER_FORMATS.find((f) => f.id === fmt)!.label} <ChevronDown size={13} />
            </>
          }
        >
          {(close) =>
            NUMBER_FORMATS.map((f) => (
              <MenuItem key={f.id} checked={fmt === f.id} onClick={() => (setNumberFormat(f.id), close())}>
                <span className="pop-label">{f.label}</span>
                <span className="pop-example num">{f.example}</span>
              </MenuItem>
            ))
          }
        </Popover>
        <Btn icon={IndianRupee} label="Currency (₹)" on={fmt === "currency"} onClick={() => toggleNumberFormat("currency")} />
        <Btn icon={Percent} label="Percent" on={fmt === "percent"} onClick={() => toggleNumberFormat("percent")} />
        <Btn icon={DecimalsArrowLeft} label="Fewer decimals" onClick={() => changeDecimals(-1)} />
        <Btn icon={DecimalsArrowRight} label="More decimals" onClick={() => changeDecimals(1)} />
      </Group>

      <Group>
        <Btn icon={Sigma} label="AutoSum" onClick={autoSum} />
        <Popover className="tb-btn" title="Sort" button={<ArrowDownWideNarrow {...ICON} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (report(sortBy("asc")), close())}>
                <ArrowDownAZ {...ICON} /> Sort A → Z
              </MenuItem>
              <MenuItem onClick={() => (report(sortBy("desc")), close())}>
                <ArrowDownZA {...ICON} /> Sort Z → A
              </MenuItem>
            </>
          )}
        </Popover>
        <Btn icon={hasFilter ? ListFilter : Funnel} label={hasFilter ? "Remove filter" : "Filter"} keys="⇧⌘F" on={hasFilter} onClick={() => report(toggleFilter())} />
        <Btn icon={Highlighter} label="Conditional formatting" on={panel === "cf"} onClick={() => togglePanel("cf")} />
        <Popover className="tb-btn" title="Data validation" active={panel === "dv"} button={<ListChecks {...ICON} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (openPanel("dv", true), close())}>
                <SquareChevronDown {...ICON} /> Dropdown list…
              </MenuItem>
              <MenuItem onClick={() => (insertCheckboxes(), close())}>
                <SquareCheck {...ICON} /> Checkboxes
              </MenuItem>
              <MenuItem onClick={() => (openPanel("dv"), close())}>
                <ListChecks {...ICON} /> Validation rules…
              </MenuItem>
            </>
          )}
        </Popover>
        <Popover className="tb-btn" title="Insert chart" active={panel === "chart"} button={<ChartColumn {...ICON} />}>
          {(close) => (
            <>
              <MenuItem onClick={() => (addChart("bar"), close())}>
                <ChartColumn {...ICON} /> Bar chart
              </MenuItem>
              <MenuItem onClick={() => (addChart("line"), close())}>
                <ChartLine {...ICON} /> Line chart
              </MenuItem>
              <MenuItem onClick={() => (addChart("pie"), close())}>
                <ChartPie {...ICON} /> Pie chart
              </MenuItem>
            </>
          )}
        </Popover>
        <PainterButton />
        <Btn icon={Eraser} label="Clear formatting" onClick={clearFormatting} />
      </Group>

      <button className="tb-palette" title="Command palette  ⌘K" onMouseDown={(e) => e.preventDefault()} onClick={() => openOverlay("palette")}>
        <Search size={14} strokeWidth={1.75} />
        <span>Search commands</span>
        <kbd>⌘K</kbd>
      </button>
    </div>
  );
}

function MenuItem({ checked, onClick, children }: { checked?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className="pop-item" role="menuitemradio" aria-checked={!!checked} onClick={run(onClick)}>
      <span className="pop-check">{checked && <Check size={14} />}</span>
      {children}
    </button>
  );
}

function VIcon({ v }: { v?: VAlign }) {
  const I = v === "top" ? AlignVerticalJustifyStart : v === "bottom" ? AlignVerticalJustifyEnd : AlignVerticalJustifyCenter;
  return <I {...ICON} />;
}

function SwatchGrid({
  list,
  current,
  none,
  fill,
  onPick,
}: {
  list: Swatch[];
  current?: string;
  none: string;
  fill?: boolean;
  onPick: (id?: string) => void;
}) {
  const { resolved } = useTheme();
  return (
    <div className="swatches-pop">
      <button className={`swatch-none ${!current ? "is-on" : ""}`} onClick={run(() => onPick(undefined))}>
        {none}
      </button>
      <div className="swatch-grid">
        {list.map((s) => (
          <button
            key={s.id}
            className={`swatch ${current === s.id ? "is-on" : ""}`}
            title={s.label}
            aria-label={s.label}
            style={{ background: fill ? s[resolved] : "var(--surface)", color: fill ? "var(--ink)" : s[resolved] }}
            onClick={run(() => onPick(s.id))}
          >
            {!fill && "A"}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Σ: propose =SUM() of the numbers directly above (or left of) the active cell. */
export function autoSum() {
  const s = useWorkbook.getState();
  const sheet = selectActiveSheet(s);
  const { anchor } = selectSelection(s);
  const isNum = (r: number, c: number) => {
    const raw = sheet.cells[cellKey(r, c)]?.raw ?? "";
    return raw.startsWith("=") || parseNumber(raw) !== null;
  };
  let r0 = anchor.r;
  while (r0 > 0 && isNum(r0 - 1, anchor.c)) r0--;
  let value = "=SUM()";
  let caret = 5;
  if (r0 < anchor.r) {
    value = `=SUM(${colName(anchor.c)}${r0 + 1}:${colName(anchor.c)}${anchor.r})`;
    caret = value.length;
  } else {
    let c0 = anchor.c;
    while (c0 > 0 && isNum(anchor.r, c0 - 1)) c0--;
    if (c0 < anchor.c) {
      value = `=SUM(${colName(c0)}${anchor.r + 1}:${colName(anchor.c - 1)}${anchor.r + 1})`;
      caret = value.length;
    }
  }
  s.startEdit({ pos: anchor, value, caret, mode: "edit", source: "cell" });
}

function report(err: string | null) {
  if (err) showToast(err);
}
