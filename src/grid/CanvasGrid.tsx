import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  MAX_COLS,
  MAX_ROWS,
  cellKey,
  clampPos,
  parseKey,
  rangeOf,
  type Pos,
  type Range,
} from "../model/address";
import { engine } from "../engine/engine";
import { canInsertRef, findRefs, refText, shiftFormula } from "../engine/refs";
import { autoFitWrappedRows, registerLineMeasurer, toggle } from "../model/commands";
import { fillSeries } from "../model/fill";
import { copyFormatting, pasteFormatting, stopPainting, usePainter } from "../model/paintFormat";
import { deleteBlocks, deleteCells, insertCells, structureTarget, zoomStep, setZoom } from "../model/sheets";
import { clearFormatting } from "../model/commands";
import { expandForMerges, mergeAt } from "../model/style";
import { openMenu, type MenuEntry } from "../ui/overlays";
import { edgeJump, step, type Dir } from "../model/nav";
import {
  selectActiveSheet,
  selectSelection,
  selectionRanges,
  useWorkbook,
  type CellUpdate,
} from "../model/store";
import { parseTSV, toTSV } from "../model/tsv";
import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MIN_COL_WIDTH,
  MIN_ROW_HEIGHT,
  type CellStyle,
  type Sheet,
} from "../model/types";
import { useTheme } from "../theme/ThemeProvider";
import { Axis } from "./axis";
import { loadGridFonts, styleFont } from "./fonts";
import {
  HEAD_H,
  HEAD_W,
  LINE,
  PAD,
  REF_COLOURS,
  cellRect,
  checkboxRect,
  chevronRect,
  drawGrid,
  filterButtonRect,
  isCheckboxValue,
  rangeRect,
  wrapLines,
  type Rect,
  type View,
} from "./render";
import { cfEvaluator } from "../model/cf";
import { filterExtent, sortBy, toggleFilter } from "../model/data";
import { isInvalid, onRefuse, toggleCheckboxes, validationAt } from "../model/validation";
import { showToast } from "../ui/overlays";
import { openFilterMenu, openListPicker, DataPopups } from "../ui/DataMenus";
import { openPanel } from "../ui/panels";
import { ChartLayer, useChartSel } from "./ChartLayer";
import "../ui/data.css";
import { useFormulaAssist, AssistPopup } from "../ui/FormulaAssist";
import "./grid.css";

type Hit =
  | { zone: "corner" }
  | { zone: "col"; c: number }
  | { zone: "row"; r: number }
  | { zone: "cell"; r: number; c: number }
  | { zone: "col-resize"; c: number }
  | { zone: "row-resize"; r: number }
  | { zone: "fill" }
  | { zone: "filter"; c: number; rect: Rect }
  | { zone: "chevron"; r: number; c: number; rect: Rect }
  | { zone: "checkbox"; r: number; c: number }
  | { zone: "none" };

type Drag =
  | { kind: "select"; mode: "cell" | "col" | "row" }
  | { kind: "resize-col"; index: number; startPx: number; startSize: number }
  | { kind: "resize-row"; index: number; startPx: number; startSize: number }
  | { kind: "fill"; source: Range };

const ARROWS: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const EDGE = 4;

/** Current selection, expanded over merges, read live from the store (never a stale render). */
function liveRange(): Range {
  const s = useWorkbook.getState();
  const sel = selectSelection(s);
  return expandForMerges(rangeOf(sel.anchor, sel.focus), selectActiveSheet(s).merges);
}

/** Every selected block (⌘-selected ones too), each grown over merges; the active block is last. */
function liveRanges(): Range[] {
  const s = useWorkbook.getState();
  const merges = selectActiveSheet(s).merges;
  return selectionRanges(selectSelection(s)).map((r) => expandForMerges(r, merges));
}

/** A click anywhere in a merged cell means the merged cell, which lives at its top-left. */
function snapToMerge(p: Pos): Pos {
  const m = mergeAt(selectActiveSheet(useWorkbook.getState()).merges, p);
  return m ? { r: m.r0, c: m.c0 } : p;
}

/** The active block becomes one of the kept blocks (⌘-click starts a new one). */
function keptBlocks(): Range[] {
  const sel = selectSelection(useWorkbook.getState());
  return [...(sel.more ?? []), rangeOf(sel.anchor, sel.focus)];
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, style?: CellStyle): number {
  measureCtx ??= document.createElement("canvas").getContext("2d")!;
  measureCtx.font = styleFont(style);
  return Math.max(...text.split("\n").map((l) => measureCtx!.measureText(l).width));
}

function lineCount(text: string, width: number, style: CellStyle): number {
  measureCtx ??= document.createElement("canvas").getContext("2d")!;
  measureCtx.font = styleFont(style);
  return wrapLines(measureCtx, text, width).length;
}
registerLineMeasurer(lineCount);

// Typed entries pass through data validation; strict rules refuse with a note.
onRefuse(showToast);

/** Commit an edit if valid, otherwise abandon it (clicking away from a refused value). */
function commitOrCancel() {
  const s = useWorkbook.getState();
  if (!s.editing) return;
  s.commitEdit();
  if (useWorkbook.getState().editing) useWorkbook.getState().cancelEdit();
}

/** The precise, canvas-rendered grid: Milestone 3. */
export function CanvasGrid() {
  const sheet = useWorkbook(selectActiveSheet);
  const sel = useWorkbook(selectSelection);
  const editing = useWorkbook((s) => s.editing);
  const clip = useWorkbook((s) => s.clip);
  const painting = usePainter((s) => s.painting);
  const workbook = useWorkbook((s) => s.workbook);
  const focusTick = useWorkbook((s) => s.focusTick);
  const revealTick = useWorkbook((s) => s.revealTick);
  const { tokens, resolved } = useTheme();
  // The working selection grows to cover any merged area it touches.
  const range = useMemo(() => expandForMerges(rangeOf(sel.anchor, sel.focus), sheet.merges), [sel, sheet.merges]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef<HTMLTextAreaElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const scrollMemory = useRef(new Map<string, { x: number; y: number }>());

  // Screen pixels; the logical view (what the renderer sees) divides by zoom.
  const [screen, setView] = useState<View>({ width: 0, height: 0, scrollX: 0, scrollY: 0 });
  const z = sheet.zoom ?? 1;
  const view = useMemo<View>(
    () => ({ width: screen.width / z, height: screen.height / z, scrollX: screen.scrollX / z, scrollY: screen.scrollY / z }),
    [screen, z],
  );
  const [fontsReady, setFontsReady] = useState(false);
  const [live, setLive] = useState<{ axis: "col" | "row"; index: number; size: number } | null>(null);
  const [fillTarget, setFillTarget] = useState<Range | null>(null);

  // Axes include a live override while a column/row is being resized.
  const cols = useMemo(() => {
    const o = live?.axis === "col" ? { ...sheet.colWidths, [live.index]: live.size } : sheet.colWidths;
    return new Axis(MAX_COLS, DEFAULT_COL_WIDTH, o);
  }, [sheet.colWidths, live]);
  const rows = useMemo(() => {
    let o: Record<number, number> = live?.axis === "row" ? { ...sheet.rowHeights, [live.index]: live.size } : sheet.rowHeights;
    // Rows hidden by the filter take no space.
    if (sheet.filter?.hidden.length) {
      o = { ...o };
      for (const r of sheet.filter.hidden) o[r] = 0;
    }
    return new Axis(MAX_ROWS, DEFAULT_ROW_HEIGHT, o);
  }, [sheet.rowHeights, sheet.filter, live]);

  // Data-tool layers, rebuilt when the document (and so any computed value) changes.
  const cf = useMemo(() => cfEvaluator(sheet), [sheet, workbook]);
  const control = useMemo(() => {
    if (!sheet.validations?.some((v) => v.kind === "list" || v.kind === "checkbox")) return null;
    return (r: number, c: number) => {
      const k = validationAt(sheet, { r, c })?.kind;
      return k === "list" || k === "checkbox" ? k : null;
    };
  }, [sheet]);
  const invalid = useMemo(() => (sheet.validations ? (r: number, c: number) => isInvalid(workbook, sheet, r, c) : null), [sheet, workbook]);
  const filterFrame = useMemo(() => {
    const fl = sheet.filter;
    if (!fl) return null;
    const ext = filterExtent(sheet);
    return {
      header: fl.range.r0,
      c0: fl.range.c0,
      c1: fl.range.c1,
      r1: ext.r1,
      active: new Set(Object.keys(fl.columns).map(Number)),
      sort: fl.sort,
      filtering: fl.hidden.length > 0,
    };
  }, [sheet]);

  // Latest values for event handlers registered once.
  // Layout values for event handlers registered once (document data is read live from the store).
  const latest = useRef({ sel, range, rows, cols, view, editing, z });
  latest.current = { sel, range, rows, cols, view, editing, z };

  useEffect(() => {
    loadGridFonts().then(() => setFontsReady(true));
  }, []);

  // ---- sizing & scrolling ----
  useLayoutEffect(() => {
    const el = scrollerRef.current!;
    const ro = new ResizeObserver(() =>
      setView((v) => ({ ...v, width: el.clientWidth, height: el.clientHeight })),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Remember scroll position per sheet.
  useLayoutEffect(() => {
    const el = scrollerRef.current!;
    const pos = scrollMemory.current.get(sheet.id) ?? { x: 0, y: 0 };
    el.scrollLeft = pos.x;
    el.scrollTop = pos.y;
    setView((v) => ({ ...v, scrollX: el.scrollLeft, scrollY: el.scrollTop }));
  }, [sheet.id]);

  const onScroll = () => {
    const el = scrollerRef.current!;
    scrollMemory.current.set(sheet.id, { x: el.scrollLeft, y: el.scrollTop });
    setView((v) => ({ ...v, scrollX: el.scrollLeft, scrollY: el.scrollTop }));
  };

  // ---- drawing ----
  useLayoutEffect(() => {
    const canvas = canvasRef.current!;
    if (!screen.width || !screen.height) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(screen.width * dpr);
    const h = Math.round(screen.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${screen.width}px`;
      canvas.style.height = `${screen.height}px`;
    }
    const cellAt = (r: number, c: number) => {
      const cell = sheet.cells[cellKey(r, c)];
      return cell ? { cell, d: engine.display(sheet.id, r, c, cell) } : null;
    };
    const refBoxes =
      editing && editing.value.startsWith("=")
        ? findRefs(editing.value)
            .filter((ref) => ref.sheet === null || ref.sheet === sheet.name)
            .map((ref, i) => ({ range: ref.range, colour: REF_COLOURS[i % REF_COLOURS.length] }))
        : [];
    drawGrid(canvas.getContext("2d")!, {
      view,
      dpr: dpr * z,
      rows,
      cols,
      cellAt,
      merges: sheet.merges,
      range,
      refBoxes,
      gridlines: sheet.gridlines !== false,
      mode: resolved,
      sel,
      editing,
      clip: clip && clip.sheetId === sheet.id ? clip.range : null,
      fillTarget,
      t: tokens,
      cf,
      control,
      invalid,
      filter: filterFrame,
    });
  }, [screen, view, z, rows, cols, sheet, sel, range, editing, clip, fillTarget, tokens, resolved, fontsReady, cf, control, invalid, filterFrame]);

  // ---- focus ----
  const focusGrid = useCallback(() => {
    const el = focusRef.current;
    if (!el) return;
    el.value = " ";
    el.focus({ preventScroll: true });
    el.select();
  }, []);

  useEffect(() => {
    // A selected chart keeps the keyboard (clicking the grid focuses it directly).
    if (!editing && !useChartSel.getState().id) focusGrid();
  }, [focusTick, editing, focusGrid]);

  // ---- helpers ----
  const scrollIntoView = useCallback((p: Pos) => {
    const el = scrollerRef.current!;
    const { rows, cols, z } = latest.current;
    const x = cols.start(p.c);
    const w = cols.size(p.c);
    const y = rows.start(p.r);
    const h = rows.size(p.r);
    const visW = el.clientWidth / z - HEAD_W;
    const visH = el.clientHeight / z - HEAD_H;
    const sx = el.scrollLeft / z;
    const sy = el.scrollTop / z;
    if (x < sx) el.scrollLeft = x * z;
    else if (x + w > sx + visW) el.scrollLeft = (x + w - visW) * z;
    if (y < sy) el.scrollTop = y * z;
    else if (y + h > sy + visH) el.scrollTop = (y + h - visH) * z;
  }, []);

  // Someone else (find, palette) asked to show the active cell.
  useEffect(() => {
    if (revealTick) scrollIntoView(selectSelection(useWorkbook.getState()).anchor);
  }, [revealTick, scrollIntoView]);

  const moveTo = useCallback(
    (p: Pos, extend = false) => {
      const s = useWorkbook.getState();
      const cur = selectSelection(s);
      let target = clampPos(p);
      // Step over rows folded away by the filter, in the direction of travel.
      const { rows } = latest.current;
      if (rows.hidden(target.r)) {
        const from = extend ? cur.focus.r : cur.anchor.r;
        const dir = target.r >= from ? 1 : -1;
        let r = target.r;
        while (r > 0 && r < MAX_ROWS - 1 && rows.hidden(r)) r += dir;
        if (rows.hidden(r)) r = from;
        target = { ...target, r };
      }
      s.select(extend ? { anchor: cur.anchor, focus: target } : { anchor: target, focus: target });
      scrollIntoView(target);
    },
    [scrollIntoView],
  );

  const hitTest = useCallback((clientX: number, clientY: number): Hit => {
    const el = scrollerRef.current!;
    const box = el.getBoundingClientRect();
    const { rows, cols, view: v, range: selRange, editing, z } = latest.current;
    const x = (clientX - box.left) / z;
    const y = (clientY - box.top) / z;
    if (x < 0 || y < 0 || x * z > el.clientWidth || y * z > el.clientHeight) return { zone: "none" };

    if (x < HEAD_W && y < HEAD_H) return { zone: "corner" };
    if (y < HEAD_H) {
      const cx = x - HEAD_W + v.scrollX;
      const c = cols.indexAt(cx);
      if (Math.abs(cols.start(c + 1) - cx) <= EDGE) return { zone: "col-resize", c };
      if (c > 0 && Math.abs(cols.start(c) - cx) <= EDGE) return { zone: "col-resize", c: c - 1 };
      return { zone: "col", c };
    }
    if (x < HEAD_W) {
      const ry = y - HEAD_H + v.scrollY;
      const r = rows.indexAt(ry);
      if (Math.abs(rows.start(r + 1) - ry) <= EDGE) return { zone: "row-resize", r };
      if (r > 0 && Math.abs(rows.start(r) - ry) <= EDGE) return { zone: "row-resize", r: r - 1 };
      return { zone: "row", r };
    }
    if (!editing) {
      const sr = rangeRect(rows, cols, v, selRange);
      if (Math.abs(x - (sr.x + sr.w - 1)) <= 5 && Math.abs(y - (sr.y + sr.h - 1)) <= 5) return { zone: "fill" };
    }
    const r = rows.indexAt(y - HEAD_H + v.scrollY);
    const c = cols.indexAt(x - HEAD_W + v.scrollX);
    const sheet = selectActiveSheet(useWorkbook.getState());
    const inside = (b: Rect) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    const m = mergeAt(sheet.merges, { r, c });
    const rect = m ? rangeRect(rows, cols, v, m) : cellRect(rows, cols, v, r, c);
    const fl = sheet.filter;
    if (fl && r === fl.range.r0 && c >= fl.range.c0 && c <= fl.range.c1) {
      const b = filterButtonRect(rect);
      if (inside(b)) return { zone: "filter", c, rect: b };
    }
    const at = m ? { r: m.r0, c: m.c0 } : { r, c };
    const val = sheet.validations && validationAt(sheet, at);
    if (val?.kind === "list" && inside(chevronRect(rect))) return { zone: "chevron", ...at, rect: chevronRect(rect) };
    if (val?.kind === "checkbox" && isCheckboxValue(sheet.cells[cellKey(at.r, at.c)]?.raw)) {
      const b = checkboxRect(rect);
      if (x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4) return { zone: "checkbox", ...at };
    }
    return { zone: "cell", r, c };
  }, []);

  /** A logical rect (grid coordinates) → client coordinates for DOM popups. */
  const toClient = (b: Rect) => {
    const box = scrollerRef.current!.getBoundingClientRect();
    const { z } = latest.current;
    return { left: box.left + b.x * z, top: box.top + b.y * z, right: box.left + (b.x + b.w) * z, bottom: box.top + (b.y + b.h) * z };
  };

  /** Open the dropdown for a list cell, anchored under the cell. */
  const openPickerAt = (p: Pos) => {
    const { rows, cols, view: v } = latest.current;
    const sheet = selectActiveSheet(useWorkbook.getState());
    const m = mergeAt(sheet.merges, p);
    const rect = m ? rangeRect(rows, cols, v, m) : cellRect(rows, cols, v, p.r, p.c);
    openListPicker(p, toClient(rect));
  };

  /** Cell under the pointer, even outside the viewport (for drags). */
  const cellAt = (clientX: number, clientY: number): Pos => {
    const el = scrollerRef.current!;
    const box = el.getBoundingClientRect();
    const { rows, cols, view: v, z } = latest.current;
    return {
      r: rows.indexAt((clientY - box.top) / z - HEAD_H + v.scrollY),
      c: cols.indexAt((clientX - box.left) / z - HEAD_W + v.scrollX),
    };
  };

  const autofitCol = (c: number) => {
    const sheet = selectActiveSheet(useWorkbook.getState());
    let w = 0;
    for (const [k, cell] of Object.entries(sheet.cells)) {
      const p = parseKey(k);
      if (p.c !== c || !cell.raw || cell.style?.wrap || mergeAt(sheet.merges, p)) continue;
      w = Math.max(w, textWidth(engine.display(sheet.id, p.r, p.c, cell).text, cell.style));
    }
    useWorkbook.getState().setColWidth(c, w ? Math.max(MIN_COL_WIDTH, Math.ceil(w + PAD * 2 + 2)) : DEFAULT_COL_WIDTH);
  };

  const autofitRow = (r: number) => {
    const sheet = selectActiveSheet(useWorkbook.getState());
    let h = DEFAULT_ROW_HEIGHT;
    for (const [k, cell] of Object.entries(sheet.cells)) {
      const p = parseKey(k);
      if (p.r !== r || !cell.raw) continue;
      const size = cell.style?.size ?? 13;
      const text = engine.display(sheet.id, p.r, p.c, cell).text;
      const lines = cell.style?.wrap
        ? lineCount(text, (sheet.colWidths[p.c] ?? DEFAULT_COL_WIDTH) - PAD * 2, cell.style)
        : text.split("\n").length;
      h = Math.max(h, Math.ceil(lines * size * LINE + 7));
    }
    useWorkbook.getState().setRowHeight(r, h);
  };

  // ---- mouse ----
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (hit.zone === "none") return; // scrollbar
    e.preventDefault();
    const s = useWorkbook.getState();

    // Point mode: while typing a formula, clicking (or dragging) a cell inserts its reference.
    const ed = s.editing;
    if (ed && hit.zone === "cell" && ed.value.startsWith("=")) {
      const caret = ed.caret ?? ed.value.length;
      const pointing = ed.point && ed.point.end === caret;
      if (pointing || canInsertRef(ed.value, caret)) {
        const start = pointing ? ed.point!.start : caret;
        const base = ed.value.slice(0, start) + ed.value.slice(pointing ? ed.point!.end : caret);
        const origin = snapToMerge({ r: hit.r, c: hit.c });
        const insert = (p: Pos) => {
          const text = refText(rangeOf(origin, p));
          useWorkbook.getState().patchEdit({
            value: base.slice(0, start) + text + base.slice(start),
            caret: start + text.length,
            point: { start, end: start + text.length },
          });
        };
        insert(origin);
        const onMove = (ev: MouseEvent) => insert(clampPos(cellAt(ev.clientX, ev.clientY)));
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return;
      }
    }

    commitOrCancel();
    focusGrid();
    const cur = selectSelection(useWorkbook.getState());
    const { rows, cols } = latest.current;

    switch (hit.zone) {
      case "filter":
        openFilterMenu(hit.c, toClient(hit.rect));
        return;
      case "chevron":
        s.select({ anchor: { r: hit.r, c: hit.c }, focus: { r: hit.r, c: hit.c } });
        openPickerAt({ r: hit.r, c: hit.c });
        return;
      case "checkbox":
        s.select({ anchor: { r: hit.r, c: hit.c }, focus: { r: hit.r, c: hit.c } });
        toggleCheckboxes({ r0: hit.r, r1: hit.r, c0: hit.c, c1: hit.c });
        return;
      case "corner":
        s.select({ anchor: { r: 0, c: 0 }, focus: { r: MAX_ROWS - 1, c: MAX_COLS - 1 } });
        return;
      case "col": {
        const anchor = e.shiftKey ? { r: 0, c: cur.anchor.c } : { r: 0, c: hit.c };
        s.select({ anchor, focus: { r: MAX_ROWS - 1, c: hit.c }, more: e.metaKey ? keptBlocks() : e.shiftKey ? cur.more : undefined });
        dragRef.current = { kind: "select", mode: "col" };
        break;
      }
      case "row": {
        const anchor = e.shiftKey ? { r: cur.anchor.r, c: 0 } : { r: hit.r, c: 0 };
        s.select({ anchor, focus: { r: hit.r, c: MAX_COLS - 1 }, more: e.metaKey ? keptBlocks() : e.shiftKey ? cur.more : undefined });
        dragRef.current = { kind: "select", mode: "row" };
        break;
      }
      case "cell": {
        const at = snapToMerge(hit);
        if (e.metaKey) s.select({ anchor: at, focus: at, more: keptBlocks() });
        else s.select(e.shiftKey ? { anchor: cur.anchor, focus: hit, more: cur.more } : { anchor: at, focus: at });
        dragRef.current = { kind: "select", mode: "cell" };
        break;
      }
      case "col-resize":
        if (e.detail === 2) return autofitCol(hit.c);
        dragRef.current = { kind: "resize-col", index: hit.c, startPx: e.clientX, startSize: cols.size(hit.c) };
        break;
      case "row-resize":
        if (e.detail === 2) return autofitRow(hit.r);
        dragRef.current = { kind: "resize-row", index: hit.r, startPx: e.clientY, startSize: rows.size(hit.r) };
        break;
      case "fill":
        dragRef.current = { kind: "fill", source: liveRange() };
        break;
    }

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      autoScroll(ev);
      if (d.kind === "resize-col") {
        setLive({ axis: "col", index: d.index, size: Math.max(MIN_COL_WIDTH, d.startSize + (ev.clientX - d.startPx) / latest.current.z) });
      } else if (d.kind === "resize-row") {
        setLive({ axis: "row", index: d.index, size: Math.max(MIN_ROW_HEIGHT, d.startSize + (ev.clientY - d.startPx) / latest.current.z) });
      } else if (d.kind === "select") {
        const p = clampPos(cellAt(ev.clientX, ev.clientY));
        const st = useWorkbook.getState();
        const { anchor: a, more } = selectSelection(st);
        if (d.mode === "col") st.select({ anchor: a, focus: { r: MAX_ROWS - 1, c: p.c }, more });
        else if (d.mode === "row") st.select({ anchor: a, focus: { r: p.r, c: MAX_COLS - 1 }, more });
        else st.select({ anchor: a, focus: p, more });
      } else if (d.kind === "fill") {
        setFillTarget(fillTargetFor(d.source, clampPos(cellAt(ev.clientX, ev.clientY))));
      }
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const d = dragRef.current;
      dragRef.current = null;
      const st = useWorkbook.getState();
      if (d?.kind === "resize-col") {
        const size = Math.max(MIN_COL_WIDTH, d.startSize + (ev.clientX - d.startPx) / latest.current.z);
        setLive(null);
        if (size !== d.startSize) st.setColWidth(d.index, size);
      } else if (d?.kind === "resize-row") {
        const size = Math.max(MIN_ROW_HEIGHT, d.startSize + (ev.clientY - d.startPx) / latest.current.z);
        setLive(null);
        if (size !== d.startSize) st.setRowHeight(d.index, size);
      } else if (d?.kind === "select" && usePainter.getState().painting) {
        report(pasteFormatting());
      } else if (d?.kind === "fill") {
        const target = fillTargetFor(d.source, clampPos(cellAt(ev.clientX, ev.clientY)));
        setFillTarget(null);
        if (target) applyFill(selectActiveSheet(useWorkbook.getState()), d.source, target, ev.altKey);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const autoScroll = (ev: MouseEvent) => {
    const el = scrollerRef.current!;
    const box = el.getBoundingClientRect();
    const dx = ev.clientX < box.left + HEAD_W ? -20 : ev.clientX > box.right ? 20 : 0;
    const dy = ev.clientY < box.top + HEAD_H ? -20 : ev.clientY > box.bottom ? 20 : 0;
    if (dx || dy) el.scrollBy(dx, dy);
  };

  const onHover = (e: React.MouseEvent) => {
    if (dragRef.current) return;
    const hit = hitTest(e.clientX, e.clientY);
    const cursor =
      hit.zone === "col-resize"
        ? "col-resize"
        : hit.zone === "row-resize"
          ? "row-resize"
          : hit.zone === "fill"
            ? "crosshair"
            : hit.zone === "filter" || hit.zone === "chevron" || hit.zone === "checkbox"
              ? "pointer"
            : hit.zone === "cell"
              ? usePainter.getState().painting
                ? "copy"
                : "cell"
              : "default";
    scrollerRef.current!.style.cursor = cursor;
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    let hit = hitTest(e.clientX, e.clientY);
    if (hit.zone === "none" || hit.zone === "corner") return;
    if (hit.zone === "filter") return;
    if (hit.zone === "chevron" || hit.zone === "checkbox") hit = { zone: "cell", r: hit.r, c: hit.c };
    if (hit.zone !== "cell" && hit.zone !== "row" && hit.zone !== "col") return;
    const s = useWorkbook.getState();
    commitOrCancel();
    focusGrid();
    const blocks = liveRanges();
    // Right-clicking outside the selection selects what was clicked (as Excel does).
    if (hit.zone === "col" && !blocks.some((cur) => cur.c0 <= hit.c && hit.c <= cur.c1 && cur.r0 === 0 && cur.r1 === MAX_ROWS - 1))
      s.select({ anchor: { r: 0, c: hit.c }, focus: { r: MAX_ROWS - 1, c: hit.c } });
    if (hit.zone === "row" && !blocks.some((cur) => cur.r0 <= hit.r && hit.r <= cur.r1 && cur.c0 === 0 && cur.c1 === MAX_COLS - 1))
      s.select({ anchor: { r: hit.r, c: 0 }, focus: { r: hit.r, c: MAX_COLS - 1 } });
    if (hit.zone === "cell" && !blocks.some((cur) => cur.r0 <= hit.r && hit.r <= cur.r1 && cur.c0 <= hit.c && hit.c <= cur.c1))
      s.select({ anchor: snapToMerge(hit), focus: snapToMerge(hit) });
    const all = liveRanges();
    const multi = all.length > 1;
    const r = liveRange();
    const nr = r.r1 - r.r0 + 1;
    const nc = r.c1 - r.c0 + 1;
    const rowsWord = nr > 1 ? `${nr} rows` : "row";
    const colsWord = nc > 1 ? `${nc} columns` : "column";
    // Several blocks: rows / columns are counted across all of them.
    const count = (axis: "r" | "c") => {
      const set = new Set<number>();
      for (const b of all) for (let i = axis === "r" ? b.r0 : b.c0; i <= (axis === "r" ? b.r1 : b.c1); i++) set.add(i);
      return set.size;
    };
    const delRows = multi ? `Delete ${count("r")} rows` : `Delete ${rowsWord}`;
    const delCols = multi ? `Delete ${count("c")} columns` : `Delete ${colsWord}`;
    const clip: MenuEntry[] = [
      { label: "Cut", keys: "⌘X", onSelect: () => document.execCommand("cut") },
      { label: "Copy", keys: "⌘C", onSelect: () => document.execCommand("copy") },
      { label: "Paste", keys: "⌘V", disabled: true, onSelect: () => undefined },
      "sep",
      { label: "Copy formatting", keys: "⌥⌘C", onSelect: copyFormatting },
      { label: "Paste formatting", keys: "⌥⌘V", disabled: !usePainter.getState().clip, onSelect: () => report(pasteFormatting()) },
      "sep",
    ];
    const hasFilter = !!selectActiveSheet(useWorkbook.getState()).filter;
    const data: MenuEntry[] = [
      "sep",
      { label: "Sort A → Z", onSelect: () => report(sortBy("asc")) },
      { label: "Sort Z → A", onSelect: () => report(sortBy("desc")) },
      { label: hasFilter ? "Remove filter" : "Add filter", keys: "⇧⌘F", onSelect: () => report(toggleFilter()) },
      { label: "Conditional formatting…", onSelect: () => openPanel("cf") },
      { label: "Data validation…", onSelect: () => openPanel("dv") },
    ];
    const tidy: MenuEntry[] = [
      "sep",
      { label: "Clear contents", keys: "⌫", onSelect: () => clearRange(selectActiveSheet(useWorkbook.getState()), liveRanges()) },
      { label: "Clear formatting", onSelect: clearFormatting },
    ];
    const rowItems: MenuEntry[] = [
      { label: `Insert ${rowsWord} above`, keys: "⇧⌘=", onSelect: () => insertCells("r", r.r0, nr) },
      { label: `Insert ${rowsWord} below`, onSelect: () => insertCells("r", r.r1 + 1, nr) },
      { label: delRows, keys: "⇧⌘−", onSelect: () => (multi ? deleteBlocks("r", all) : deleteCells("r", r.r0, nr)) },
    ];
    const colItems: MenuEntry[] = [
      { label: `Insert ${colsWord} left`, keys: hit.zone === "col" ? "⇧⌘=" : undefined, onSelect: () => insertCells("c", r.c0, nc) },
      { label: `Insert ${colsWord} right`, onSelect: () => insertCells("c", r.c1 + 1, nc) },
      { label: delCols, keys: hit.zone === "col" ? "⇧⌘−" : undefined, onSelect: () => (multi ? deleteBlocks("c", all) : deleteCells("c", r.c0, nc)) },
    ];
    const items =
      hit.zone === "row"
        ? [...clip, ...rowItems, ...tidy]
        : hit.zone === "col"
          ? [...clip, ...colItems, ...data, ...tidy]
          : [...clip, ...rowItems, "sep" as const, ...colItems, ...data, ...tidy];
    openMenu(e, items);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const h = hitTest(e.clientX, e.clientY);
    if (h.zone !== "cell") return;
    const hit = snapToMerge(h);
    const sh = selectActiveSheet(useWorkbook.getState());
    const v = validationAt(sh, hit);
    if (v?.kind === "checkbox" && isCheckboxValue(sh.cells[cellKey(hit.r, hit.c)]?.raw)) return;
    if (v?.kind === "list") return openPickerAt(hit);
    const raw = selectActiveSheet(useWorkbook.getState()).cells[cellKey(hit.r, hit.c)]?.raw ?? "";
    useWorkbook.getState().startEdit({ pos: { r: hit.r, c: hit.c }, value: raw, mode: "edit", source: "cell" });
  };

  // ---- keyboard (grid focused, not editing) ----
  const onKeyDown = (e: React.KeyboardEvent) => {
    const s = useWorkbook.getState();
    const cur = selectSelection(s);
    const sheet = selectActiveSheet(s);
    const { view: v } = latest.current;
    const meta = e.metaKey || e.ctrlKey;
    const filled = (r: number, c: number) => !!sheet.cells[cellKey(r, c)];
    const page = Math.max(1, Math.floor((v.height - HEAD_H) / DEFAULT_ROW_HEIGHT) - 1);

    if (meta && e.altKey && !e.shiftKey && e.code === "KeyC") {
      e.preventDefault();
      copyFormatting();
      showToast("Formatting copied. Select cells and press ⌥⌘V to paste it");
    } else if (meta && e.altKey && !e.shiftKey && e.code === "KeyV") {
      e.preventDefault();
      report(pasteFormatting());
    } else if (e.key === "Escape" && usePainter.getState().painting) {
      stopPainting();
    } else if (meta && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      void import("../ui/menu").then((m) => m.promptSaveVersion());
    } else if (meta && e.altKey && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
      void import("../io/session").then(({ useSession }) => useSession.setState({ versionsOpen: !useSession.getState().versionsOpen }));
    } else if (meta && !e.shiftKey && e.key.toLowerCase() === "n") {
      void import("../io/session").then((m) => m.createWorkbook());
    } else if (meta && e.shiftKey && e.key.toLowerCase() === "f") {
      report(toggleFilter());
    } else if (e.key === " " && !meta && toggleCheckboxes(liveRange())) {
      // Space ticks / unticks checkbox cells.
    } else if (e.altKey && e.key === "ArrowDown" && validationAt(sheet, cur.anchor)?.kind === "list") {
      openPickerAt(cur.anchor);
    } else if (meta && e.shiftKey && (e.key === "+" || e.key === "=")) {
      const t = structureTarget();
      insertCells(t.axis, t.at, t.count);
    } else if (meta && e.shiftKey && (e.key === "_" || e.key === "-")) {
      const t = structureTarget();
      const all = liveRanges();
      if (all.length > 1) deleteBlocks(t.axis, all);
      else deleteCells(t.axis, t.at, t.count);
    } else if (meta && !e.shiftKey && (e.key === "=" || e.key === "+")) {
      zoomStep(1);
    } else if (meta && !e.shiftKey && e.key === "-") {
      zoomStep(-1);
    } else if (meta && !e.shiftKey && e.key === "0") {
      setZoom(1);
    } else if (meta && !e.shiftKey && ["b", "i", "u"].includes(e.key.toLowerCase())) {
      toggle(e.key.toLowerCase() as "b" | "i" | "u");
    } else if (meta && e.shiftKey && e.key.toLowerCase() === "x") {
      toggle("s");
    } else if (e.key in ARROWS) {
      const dir = ARROWS[e.key];
      const from = e.shiftKey ? cur.focus : cur.anchor;
      if (meta) moveTo(edgeJump(from, dir, filled), e.shiftKey);
      else {
        // Step out of a merged area from its far edge; land on a merge's top-left.
        const m = mergeAt(sheet.merges, from);
        const edge = m ? { r: dir === "down" ? m.r1 : dir === "up" ? m.r0 : from.r, c: dir === "right" ? m.c1 : dir === "left" ? m.c0 : from.c } : from;
        const next = step(edge, dir);
        const landed = e.shiftKey ? undefined : mergeAt(sheet.merges, next);
        moveTo(landed ? { r: landed.r0, c: landed.c0 } : next, e.shiftKey);
      }
    } else if (e.key === "Tab") {
      moveTo(step(cur.anchor, e.shiftKey ? "left" : "right"));
    } else if (e.key === "Enter") {
      moveTo(step(cur.anchor, e.shiftKey ? "up" : "down"));
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      moveTo(step(cur.anchor, e.key === "PageDown" ? "down" : "up", page), e.shiftKey);
    } else if (e.key === "Home") {
      moveTo(meta ? { r: 0, c: 0 } : { r: cur.anchor.r, c: 0 }, e.shiftKey);
    } else if (e.key === "F2") {
      const raw = sheet.cells[cellKey(cur.anchor.r, cur.anchor.c)]?.raw ?? "";
      s.startEdit({ pos: cur.anchor, value: raw, mode: "edit", source: "cell" });
    } else if (e.key === "Backspace" || e.key === "Delete") {
      clearRange(sheet, liveRanges());
    } else if (e.key === "Escape") {
      s.setClip(null);
    } else if (meta && e.key.toLowerCase() === "a") {
      s.select({ anchor: { r: 0, c: 0 }, focus: { r: MAX_ROWS - 1, c: MAX_COLS - 1 } });
    } else if (meta && e.key.toLowerCase() === "z") {
      if (e.shiftKey) s.redo();
      else s.undo();
    } else if (meta && e.key.toLowerCase() === "y") {
      s.redo();
    } else if (e.key.length === 1 && !meta) {
      s.startEdit({ pos: cur.anchor, value: e.key, mode: "enter", source: "cell" });
    } else {
      return; // let ⌘C / ⌘X / ⌘V reach the native clipboard events
    }
    e.preventDefault();
  };

  // ---- clipboard (native events on the hidden focus textarea) ----
  // Other apps get the values as shown; pasting back into Sankhya restores
  // formulas (re-pointed) and formatting.
  interface Copied {
    text: string;
    origin: Pos;
    raws: string[][];
    styles: (CellStyle | undefined)[][];
  }
  const lastCopy = useRef<Copied | null>(null);

  const onCopyOrCut = (e: React.ClipboardEvent, cut: boolean) => {
    e.preventDefault();
    const s = useWorkbook.getState();
    const sheet = selectActiveSheet(s);
    const blocks = liveRanges();
    if (blocks.length > 1) {
      lastCopy.current = null; // pasted as values, never as the previous copy
      return copyBlocks(e, sheet, blocks, cut);
    }
    const r = liveRange();
    const shown: string[][] = [];
    const raws: string[][] = [];
    const styles: (CellStyle | undefined)[][] = [];
    for (let row = r.r0; row <= Math.min(r.r1, lastUsedRow(sheet)); row++) {
      const t: string[] = [];
      const w: string[] = [];
      const st: (CellStyle | undefined)[] = [];
      for (let c = r.c0; c <= Math.min(r.c1, lastUsedCol(sheet)); c++) {
        const cell = sheet.cells[cellKey(row, c)];
        t.push(cell?.raw ? engine.display(sheet.id, row, c, cell).text : "");
        w.push(cell?.raw ?? "");
        st.push(cell?.style);
      }
      shown.push(t);
      raws.push(w);
      styles.push(st);
    }
    const text = toTSV(shown.length ? shown : [[""]]);
    e.clipboardData.setData("text/plain", text);
    lastCopy.current = { text, origin: { r: r.r0, c: r.c0 }, raws, styles };
    s.setClip({ sheetId: sheet.id, range: r, cut });
  };

  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    const s = useWorkbook.getState();
    const sheet = selectActiveSheet(s);
    const target = liveRange();
    const internal = lastCopy.current?.text === text ? lastCopy.current : null;
    const data = internal ? internal.raws : parseTSV(text);
    const styleAt = (i: number, j: number) => (internal ? (internal.styles[i]?.[j] ?? null) : undefined);
    const updates = new Map<string, CellUpdate>();
    const put = (r: number, c: number, raw: string, style?: CellStyle | null) => {
      if (r < MAX_ROWS && c < MAX_COLS) updates.set(cellKey(r, c), { r, c, raw, style });
    };

    // Moving a cut range: clear the source (content and formatting) in the same undo step.
    const clip = s.clip;
    const isMove = !!(clip?.cut && internal && clip.sheetId === sheet.id);
    // Copied formulas keep their relative references pointing the same way (moves keep them as-is).
    const adjust = (raw: string, r: number, c: number, srcR: number, srcC: number) =>
      internal && !isMove && raw.startsWith("=") ? shiftFormula(raw, r - srcR, c - srcC) : raw;
    if (isMove) {
      for (let r = clip.range.r0; r <= clip.range.r1; r++)
        for (let c = clip.range.c0; c <= clip.range.c1; c++) if (sheet.cells[cellKey(r, c)]) put(r, c, "", null);
    }

    const single = data.length === 1 && data[0].length === 1;
    // Filling a huge selection (e.g. whole columns) with one value is capped to stay light.
    const area = (target.r1 - target.r0 + 1) * (target.c1 - target.c0 + 1);
    const multiTarget = (target.r0 !== target.r1 || target.c0 !== target.c1) && area <= 100_000;
    const o = internal?.origin;
    let pasted: Range;
    if (single && multiTarget) {
      for (let r = target.r0; r <= target.r1; r++)
        for (let c = target.c0; c <= target.c1; c++) put(r, c, adjust(data[0][0], r, c, o?.r ?? r, o?.c ?? c), styleAt(0, 0));
      pasted = target;
    } else {
      data.forEach((line, i) =>
        line.forEach((raw, j) =>
          put(
            target.r0 + i,
            target.c0 + j,
            adjust(raw, target.r0 + i, target.c0 + j, (o?.r ?? 0) + i, (o?.c ?? 0) + j),
            styleAt(i, j),
          ),
        ),
      );
      pasted = {
        r0: target.r0,
        c0: target.c0,
        r1: Math.min(MAX_ROWS - 1, target.r0 + data.length - 1),
        c1: Math.min(MAX_COLS - 1, target.c0 + Math.max(...data.map((l) => l.length)) - 1),
      };
    }
    s.setCells([...updates.values()], isMove ? "Move" : "Paste", {
      anchor: { r: pasted.r0, c: pasted.c0 },
      focus: { r: pasted.r1, c: pasted.c1 },
    });
    if (isMove) s.setClip(null);
    if (internal?.styles.some((row) => row.some((st) => st?.wrap))) autoFitWrappedRows();
  };

  const spacer = { width: (HEAD_W + cols.total) * z, height: (HEAD_H + rows.total) * z };

  return (
    <div ref={wrapRef} className="grid-wrap" data-painting={painting || undefined}>
      <canvas ref={canvasRef} className="grid-canvas" />
      <div
        ref={scrollerRef}
        className="grid-scroller"
        onScroll={onScroll}
        onMouseDown={onMouseDown}
        onMouseMove={onHover}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <div style={spacer} />
      </div>
      <textarea
        ref={focusRef}
        className="grid-focus"
        aria-label="Spreadsheet grid"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={onKeyDown}
        onCopy={(e) => onCopyOrCut(e, false)}
        onCut={(e) => onCopyOrCut(e, true)}
        onPaste={onPaste}
        onFocus={(e) => e.currentTarget.select()}
        onInput={(e) => {
          // Never keep typed text here; editing happens in the cell editor.
          e.currentTarget.value = " ";
          e.currentTarget.select();
        }}
      />
      <div className="grid-overlay" style={{ transform: z === 1 ? undefined : `scale(${z})` }}>
      {editing?.source === "cell" && (
        <CellEditor
          rect={rangeRect(rows, cols, view, mergeAt(sheet.merges, editing.pos) ?? { r0: editing.pos.r, c0: editing.pos.c, r1: editing.pos.r, c1: editing.pos.c })}
          style={sheet.cells[cellKey(editing.pos.r, editing.pos.c)]?.style}
          viewWidth={view.width}
          onMove={moveTo}
        />
      )}
      {live && <ResizeGuide live={live} rows={rows} cols={cols} view={view} />}
      </div>
      <ChartLayer
        sheet={sheet}
        view={view}
        z={z}
        onWheel={(e) => scrollerRef.current!.scrollBy(e.deltaX, e.deltaY)}
      />
      <DataPopups />
    </div>
  );
}

// ---------- in-cell editor ----------

function CellEditor({
  rect,
  style,
  viewWidth,
  onMove,
}: {
  rect: { x: number; y: number; w: number; h: number };
  style: CellStyle | undefined;
  viewWidth: number;
  onMove: (p: Pos) => void;
}) {
  const editing = useWorkbook((s) => s.editing)!;
  const ref = useRef<HTMLTextAreaElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const assist = useFormulaAssist(editing.value, editing.caret);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  // Keep the caret where pointing / autocomplete put it.
  useLayoutEffect(() => {
    const el = ref.current!;
    if (editing.caret !== undefined && el.selectionStart !== editing.caret) el.setSelectionRange(editing.caret, editing.caret);
    setAnchor(el.getBoundingClientRect());
  }, [editing.value, editing.caret]);

  const apply = (value: string, caret: number) => useWorkbook.getState().updateEdit(value, caret);

  const finish = (dir: Dir | null) => {
    const s = useWorkbook.getState();
    const pos = s.commitEdit();
    if (pos && dir) onMove(step(pos, dir));
    s.focusGrid();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (assist.onKeyDown(e, apply)) return;
    const s = useWorkbook.getState();
    if (e.key === "Enter" && e.altKey) {
      // Option+Return: new line inside the cell.
      e.preventDefault();
      const el = e.currentTarget;
      const v = el.value;
      apply(v.slice(0, el.selectionStart) + "\n" + v.slice(el.selectionEnd), el.selectionStart + 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      finish(e.shiftKey ? "up" : "down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      finish(e.shiftKey ? "left" : "right");
    } else if (e.key === "Escape") {
      e.preventDefault();
      s.cancelEdit();
      s.focusGrid();
    } else if (editing.mode === "enter" && e.key in ARROWS && !e.shiftKey && !e.metaKey && !editing.value.startsWith("=")) {
      e.preventDefault();
      finish(ARROWS[e.key]);
    }
  };

  const lines = editing.value.split("\n");
  const size = style?.size ?? 13;
  const lineH = Math.round(size * LINE);
  const width = Math.min(Math.max(rect.w + 1, textWidth(editing.value, style) + PAD * 2 + 12), Math.max(rect.w + 1, viewWidth - rect.x - 8));
  const height = Math.max(rect.h + 1, lines.length * lineH + 7);

  return (
    <>
      <textarea
        ref={ref}
        className="cell-editor"
        style={{
          left: rect.x - 1,
          top: rect.y - 1,
          width,
          height,
          font: styleFont(style),
          lineHeight: `${lineH}px`,
          paddingTop: Math.max(3, (rect.h + 1 - lineH) / 2),
        }}
        value={editing.value}
        onChange={(e) => apply(e.target.value, e.target.selectionStart)}
        onSelect={(e) => {
          // React also fires onSelect during keydown, before new text reaches the DOM;
          // a stale element must not overwrite the caret the store just set.
          const el = e.currentTarget;
          const ed = useWorkbook.getState().editing;
          if (ed && el.value === ed.value && el.selectionStart !== ed.caret) useWorkbook.getState().patchEdit({ caret: el.selectionStart });
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (useWorkbook.getState().editing?.source === "cell") commitOrCancel();
        }}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
      />
      <AssistPopup assist={assist} anchor={anchor} onPick={(i) => assist.pick(i, apply)} />
    </>
  );
}

function ResizeGuide({
  live,
  rows,
  cols,
  view,
}: {
  live: { axis: "col" | "row"; index: number; size: number };
  rows: Axis;
  cols: Axis;
  view: View;
}) {
  const style =
    live.axis === "col"
      ? { left: HEAD_W + cols.start(live.index + 1) - view.scrollX - 1, top: 0, width: 1, bottom: 0 }
      : { top: HEAD_H + rows.start(live.index + 1) - view.scrollY - 1, left: 0, height: 1, right: 0 };
  const label = live.axis === "col" ? `${Math.round(live.size)} px` : `${Math.round(live.size)} px`;
  return (
    <>
      <div className="resize-guide" style={style} />
      <div
        className="resize-label"
        style={live.axis === "col" ? { left: (style.left as number) + 6, top: 4 } : { top: (style.top as number) + 4, left: 6 }}
      >
        {label}
      </div>
    </>
  );
}

// ---------- operations ----------

function fillTargetFor(source: Range, p: Pos): Range | null {
  const dr = p.r > source.r1 ? p.r - source.r1 : p.r < source.r0 ? p.r - source.r0 : 0;
  const dc = p.c > source.c1 ? p.c - source.c1 : p.c < source.c0 ? p.c - source.c0 : 0;
  if (dr === 0 && dc === 0) return null;
  if (Math.abs(dr) >= Math.abs(dc)) return dr > 0 ? { ...source, r1: p.r } : { ...source, r0: p.r };
  return dc > 0 ? { ...source, c1: p.c } : { ...source, c0: p.c };
}

/** ⌥ (`copy`) repeats the source instead of continuing a series. */
function applyFill(sheet: Sheet, src: Range, target: Range, copy = false) {
  const raw = (r: number, c: number) => sheet.cells[cellKey(r, c)]?.raw ?? "";
  const updates: CellUpdate[] = [];
  if (target.r1 > src.r1 || target.r0 < src.r0) {
    const down = target.r1 > src.r1;
    const count = down ? target.r1 - src.r1 : src.r0 - target.r0;
    for (let c = src.c0; c <= src.c1; c++) {
      const values: string[] = [];
      for (let r = src.r0; r <= src.r1; r++) values.push(raw(r, c));
      const ordered = down ? values : values.reverse();
      const styles = ordered.map((_, k) => sheet.cells[cellKey(down ? src.r0 + k : src.r1 - k, c)]?.style ?? null);
      const out = fillSeries(ordered, count, copy);
      out.forEach((v, i) =>
        updates.push({
          r: down ? src.r1 + 1 + i : src.r0 - 1 - i,
          c,
          raw: shiftFill(v, ordered, i, down ? 1 : -1, "r"),
          style: styles[i % styles.length],
        }),
      );
    }
  } else {
    const right = target.c1 > src.c1;
    const count = right ? target.c1 - src.c1 : src.c0 - target.c0;
    for (let r = src.r0; r <= src.r1; r++) {
      const values: string[] = [];
      for (let c = src.c0; c <= src.c1; c++) values.push(raw(r, c));
      const ordered = right ? values : values.reverse();
      const styles = ordered.map((_, k) => sheet.cells[cellKey(r, right ? src.c0 + k : src.c1 - k)]?.style ?? null);
      const out = fillSeries(ordered, count, copy);
      out.forEach((v, i) =>
        updates.push({
          r,
          c: right ? src.c1 + 1 + i : src.c0 - 1 - i,
          raw: shiftFill(v, ordered, i, right ? 1 : -1, "c"),
          style: styles[i % styles.length],
        }),
      );
    }
  }
  useWorkbook.getState().setCells(updates, "Fill", {
    anchor: { r: target.r0, c: target.c0 },
    focus: { r: target.r1, c: target.c1 },
  });
}

/** A filled formula moves with its distance from the source cell it repeats. */
function shiftFill(v: string, source: string[], i: number, sign: 1 | -1, axis: "r" | "c"): string {
  if (!v.startsWith("=")) return v;
  const n = source.length;
  const dist = sign * (n + i - (i % n));
  return axis === "r" ? shiftFormula(v, dist, 0) : shiftFormula(v, 0, dist);
}

/** Show a command's failure message, if any. */
function report(err: string | null) {
  if (err) showToast(err);
}

/**
 * Copy several ⌘-selected blocks, Excel's way: they must line up (same
 * columns, or same rows) and are joined in sheet order, gaps removed. The
 * values go to the clipboard as shown, so pasting gives values, not formulas.
 */
function copyBlocks(e: React.ClipboardEvent, sheet: Sheet, blocks: Range[], cut: boolean) {
  if (cut) return showToast("Cut works on one block at a time. Copy, then delete instead");
  const sameCols = blocks.every((b) => b.c0 === blocks[0].c0 && b.c1 === blocks[0].c1);
  const sameRows = blocks.every((b) => b.r0 === blocks[0].r0 && b.r1 === blocks[0].r1);
  if (!sameCols && !sameRows) return showToast("To copy several blocks, they need the same columns (or the same rows)");
  const maxR = lastUsedRow(sheet);
  const maxC = lastUsedCol(sheet);
  const shown = (r: number, c: number) => {
    const cell = sheet.cells[cellKey(r, c)];
    return cell?.raw ? engine.display(sheet.id, r, c, cell).text : "";
  };
  const seen = new Set<number>();
  const out: string[][] = [];
  if (sameCols) {
    const b0 = blocks[0];
    for (const b of [...blocks].sort((x, y) => x.r0 - y.r0))
      for (let r = b.r0; r <= Math.min(b.r1, maxR); r++) {
        if (seen.has(r)) continue;
        seen.add(r);
        const row: string[] = [];
        for (let c = b0.c0; c <= Math.min(b0.c1, maxC); c++) row.push(shown(r, c));
        out.push(row);
      }
  } else {
    const b0 = blocks[0];
    const cols: number[] = [];
    for (const b of [...blocks].sort((x, y) => x.c0 - y.c0))
      for (let c = b.c0; c <= Math.min(b.c1, maxC); c++) if (!seen.has(c)) (seen.add(c), cols.push(c));
    for (let r = b0.r0; r <= Math.min(b0.r1, maxR); r++) out.push(cols.map((c) => shown(r, c)));
  }
  e.clipboardData.setData("text/plain", toTSV(out.length ? out : [[""]]));
  useWorkbook.getState().setClip(null);
}

function clearRange(sheet: Sheet, blocks: Range[]) {
  const updates: CellUpdate[] = [];
  for (const k of Object.keys(sheet.cells)) {
    const p = parseKey(k);
    if (blocks.some((r) => p.r >= r.r0 && p.r <= r.r1 && p.c >= r.c0 && p.c <= r.c1)) updates.push({ ...p, raw: "" });
  }
  if (updates.length) useWorkbook.getState().setCells(updates, "Clear");
}

function lastUsedRow(sheet: Sheet): number {
  let m = 0;
  for (const k of Object.keys(sheet.cells)) m = Math.max(m, parseKey(k).r);
  return m;
}

function lastUsedCol(sheet: Sheet): number {
  let m = 0;
  for (const k of Object.keys(sheet.cells)) m = Math.max(m, parseKey(k).c);
  return m;
}
