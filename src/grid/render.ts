import type { Display } from "../engine/engine";
import { MAX_COLS, MAX_ROWS, colName, inRange, type Range } from "../model/address";
import type { EditState } from "../model/store";
import { FILL_COLOURS, TEXT_COLOURS, expandForMerges, mergeAt, overlaps, swatch } from "../model/style";
import type { CfLook } from "../model/cf";
import type { Cell, CellStyle, Selection } from "../model/types";
import type { ResolvedMode, ThemeTokens } from "../theme/palettes";
import type { Axis } from "./axis";
import { cellFont, styleFont } from "./fonts";

/**
 * Pure canvas renderer for the grid. Everything is drawn in CSS pixels on a
 * DPR-scaled context; 1px lines sit on half-pixels so hairlines land exactly
 * on device pixels (crisp at 1× and 2×).
 *
 * Layers: background → gridlines → fills (merges erase their inner lines)
 * → selection tint → text → borders → marquee / references → selection
 * border + fill handle → headers.
 */

export const HEAD_W = 48;
export const HEAD_H = 24;
export const PAD = 6;
export const LINE = 1.3; // line height multiple for wrapped text

export interface View {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
}

export interface CellView {
  cell: Cell;
  d: Display;
}

export interface Frame {
  view: View;
  dpr: number;
  rows: Axis;
  cols: Axis;
  /** Stored cell + its computed display (null when absent). */
  cellAt: (r: number, c: number) => CellView | null;
  merges: Range[];
  sel: Selection;
  /** Selection range already expanded to whole merges. */
  range: Range;
  editing: EditState | null;
  clip: Range | null;
  fillTarget: Range | null;
  refBoxes: { range: Range; colour: string }[];
  gridlines: boolean;
  mode: ResolvedMode;
  t: ThemeTokens;
  /** Conditional formatting per cell (null when the sheet has no rules). */
  cf: ((r: number, c: number) => CfLook | null) | null;
  /** Validation control drawn in a cell (dropdown chevron / checkbox). */
  control: ((r: number, c: number) => "list" | "checkbox" | null) | null;
  /** Stored value breaks its validation rule. */
  invalid: ((r: number, c: number) => boolean) | null;
  filter: FilterFrame | null;
}

export interface FilterFrame {
  header: number;
  c0: number;
  c1: number;
  /** Last data row of the table. */
  r1: number;
  /** Columns with active criteria. */
  active: Set<number>;
  sort?: { c: number; dir: "asc" | "desc" };
  /** Some rows are hidden: row numbers turn accent. */
  filtering: boolean;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Distinct, calm colours for formula reference highlights. */
export const REF_COLOURS = ["#2F6FDB", "#C2603D", "#7A5AF8", "#1F9D55", "#B7791F", "#D6336C"];

export function visibleRange(rows: Axis, cols: Axis, v: View): Range {
  return {
    r0: rows.indexAt(v.scrollY),
    r1: rows.indexAt(v.scrollY + v.height - HEAD_H),
    c0: cols.indexAt(v.scrollX),
    c1: cols.indexAt(v.scrollX + v.width - HEAD_W),
  };
}

/** Viewport rectangle of a range of cells. */
export function rangeRect(rows: Axis, cols: Axis, v: View, r: Range): Rect {
  const x = HEAD_W + cols.start(r.c0) - v.scrollX;
  const y = HEAD_H + rows.start(r.r0) - v.scrollY;
  return { x, y, w: cols.start(r.c1 + 1) - cols.start(r.c0), h: rows.start(r.r1 + 1) - rows.start(r.r0) };
}

export const cellRect = (rows: Axis, cols: Axis, v: View, r: number, c: number) =>
  rangeRect(rows, cols, v, { r0: r, c0: c, r1: r, c1: c });

const line = (x: number) => Math.round(x) - 0.5;

/** Filter button at the right of a header cell. */
export const filterButtonRect = (cell: Rect): Rect => ({ x: cell.x + cell.w - 21, y: cell.y + (cell.h - 17) / 2, w: 17, h: 17 });
/** Dropdown chevron at the right of a list cell. */
export const chevronRect = (cell: Rect): Rect => ({ x: cell.x + cell.w - 19, y: cell.y + (cell.h - 16) / 2, w: 16, h: 16 });
/** Checkbox centred in its cell. */
export const checkboxRect = (cell: Rect): Rect => ({ x: Math.round(cell.x + cell.w / 2 - 7), y: Math.round(cell.y + cell.h / 2 - 7), w: 14, h: 14 });
export const isCheckboxValue = (raw: string | undefined) => !raw || /^(true|false)$/i.test(raw.trim());

/** Greedy word wrap; very long words break by character. */
export function wrapLines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  const fits = (s: string) => ctx.measureText(s).width <= width;
  for (const para of text.split("\n")) {
    let cur = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if (fits(cur + word)) {
        cur += word;
        continue;
      }
      if (cur.trim()) {
        out.push(cur.trimEnd());
        cur = "";
      }
      const w = word.trimStart();
      if (fits(w)) {
        cur = w;
        continue;
      }
      // A single word wider than the cell: break it by character.
      let chunk = "";
      for (const ch of w) {
        if (!fits(chunk + ch) && chunk) {
          out.push(chunk);
          chunk = ch;
        } else chunk += ch;
      }
      cur = chunk;
    }
    out.push(cur.trimEnd());
  }
  return out;
}

export function drawGrid(ctx: CanvasRenderingContext2D, f: Frame) {
  const { view: v, rows, cols, sel, t, range, merges } = f;
  const { width, height } = v;
  const vis = visibleRange(rows, cols, v);
  const single = range.r0 === range.r1 && range.c0 === range.c1;
  const visMerges = merges.filter((m) => overlaps(m, vis));

  ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
  ctx.fillStyle = t.surface;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(HEAD_W, HEAD_H, width - HEAD_W, height - HEAD_H);
  ctx.clip();

  // Gridlines
  if (f.gridlines) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = t.grid;
    ctx.beginPath();
    for (let c = vis.c0; c <= vis.c1 + 1; c++) {
      const x = line(HEAD_W + cols.start(c) - v.scrollX);
      ctx.moveTo(x, HEAD_H);
      ctx.lineTo(x, height);
    }
    for (let r = vis.r0; r <= vis.r1 + 1; r++) {
      const y = line(HEAD_H + rows.start(r) - v.scrollY);
      ctx.moveTo(HEAD_W, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }

  // Fills; merges always repaint their interior so inner gridlines vanish.
  for (const m of visMerges) {
    const r = rangeRect(rows, cols, v, m);
    const fill = swatch(FILL_COLOURS, f.cellAt(m.r0, m.c0)?.cell.style?.fill, f.mode);
    ctx.fillStyle = fill ?? t.surface;
    ctx.fillRect(r.x, r.y, r.w - 1, r.h - 1);
  }
  forEachCell(f, vis, (cv, rect, merged) => {
    if (merged) return;
    const fill = swatch(FILL_COLOURS, cv.cell.style?.fill, f.mode);
    if (!fill) return;
    ctx.fillStyle = fill;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  });

  if (f.cf) drawCfBackgrounds(ctx, f, vis);

  // Selection tint (the active cell stays clear)
  const selRect = rangeRect(rows, cols, v, range);
  const activeArea = mergeAt(merges, sel.anchor) ?? { r0: sel.anchor.r, c0: sel.anchor.c, r1: sel.anchor.r, c1: sel.anchor.c };
  const active = rangeRect(rows, cols, v, activeArea);
  if (!single) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(selRect.x, selRect.y, selRect.w, selRect.h);
    ctx.rect(active.x, active.y, active.w, active.h);
    ctx.clip("evenodd");
    ctx.globalAlpha = f.mode === "light" ? 0.12 : 0.2;
    ctx.fillStyle = t.accent;
    ctx.fillRect(selRect.x, selRect.y, selRect.w, selRect.h);
    ctx.restore();
  }

  // Blocks kept with ⌘-click: the same tint, outlined thinly.
  const extra = (sel.more ?? []).map((m) => expandForMerges(m, merges));
  for (const b of extra) {
    const r = rangeRect(rows, cols, v, b);
    ctx.save();
    ctx.globalAlpha = f.mode === "light" ? 0.12 : 0.2;
    ctx.fillStyle = t.accent;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  drawText(ctx, f, vis);
  drawControls(ctx, f, vis);
  drawBorders(ctx, f, vis);

  for (const b of extra) {
    const r = rangeRect(rows, cols, v, b);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = t.accent;
    ctx.globalAlpha = 0.7;
    ctx.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w) - 2, Math.round(r.h) - 2);
    ctx.restore();
  }

  if (f.clip) {
    const r = rangeRect(rows, cols, v, f.clip);
    ctx.save();
    ctx.setLineDash([5, 3]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = t.accent;
    ctx.strokeRect(r.x - 0.75, r.y - 0.75, r.w, r.h);
    ctx.restore();
  }

  if (f.fillTarget) {
    const r = rangeRect(rows, cols, v, f.fillTarget);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = t.inkMuted;
    ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w, r.h);
    ctx.restore();
  }

  for (const box of f.refBoxes) {
    const r = rangeRect(rows, cols, v, box.range);
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = box.colour;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = box.colour;
    ctx.strokeRect(r.x - 0.25, r.y - 0.25, r.w - 1, r.h - 1);
    ctx.restore();
  }

  ctx.lineWidth = 2;
  ctx.strokeStyle = t.accent;
  ctx.strokeRect(Math.round(selRect.x), Math.round(selRect.y), Math.round(selRect.w) - 1, Math.round(selRect.h) - 1);
  if (!f.editing) {
    const hx = Math.round(selRect.x + selRect.w) - 1;
    const hy = Math.round(selRect.y + selRect.h) - 1;
    ctx.fillStyle = t.surface;
    ctx.fillRect(hx - 4.5, hy - 4.5, 9, 9);
    ctx.fillStyle = t.accent;
    ctx.fillRect(hx - 3.5, hy - 3.5, 7, 7);
  }
  ctx.restore();

  drawHeaders(ctx, f, vis);
}

/**
 * Visit visible stored cells with their rectangle. Merged areas are visited
 * once, at their top-left cell, with the whole merged rectangle.
 */
function forEachCell(f: Frame, vis: Range, fn: (cv: CellView, rect: Rect, merged: boolean, r: number, c: number) => void) {
  const { rows, cols, view: v, merges } = f;
  const done = new Set<Range>();
  for (let r = vis.r0; r <= vis.r1; r++) {
    if (rows.size(r) === 0) continue;
    for (let c = vis.c0; c <= vis.c1; c++) {
      const m = merges.length ? mergeAt(merges, { r, c }) : undefined;
      if (m) {
        if (done.has(m)) continue;
        done.add(m);
        const cv = f.cellAt(m.r0, m.c0);
        if (cv) fn(cv, rangeRect(rows, cols, v, m), true, m.r0, m.c0);
        continue;
      }
      const cv = f.cellAt(r, c);
      if (cv) fn(cv, cellRect(rows, cols, v, r, c), false, r, c);
    }
  }
}

function textColour(f: Frame, d: Display, style: CellStyle | undefined): string {
  if (d.kind === "error") return f.t.danger;
  return swatch(TEXT_COLOURS, style?.color, f.mode) ?? f.t.ink;
}

/**
 * Cap height per font string, so every family (Inter, Serif, Mono) centres
 * its capitals and digits on exactly the same line, whatever its metrics.
 */
const capCache = new Map<string, number>();
function capHeight(ctx: CanvasRenderingContext2D): number {
  let h = capCache.get(ctx.font);
  if (h === undefined) {
    h = ctx.measureText("H0").actualBoundingBoxAscent;
    if (h > 0) capCache.set(ctx.font, h);
  }
  return h;
}

function drawText(ctx: CanvasRenderingContext2D, f: Frame, vis: Range) {
  const { editing, merges } = f;
  ctx.textBaseline = "alphabetic";

  const isEdited = (r: number, c: number) => !!editing && editing.pos.r === r && editing.pos.c === c;
  const hasText = (r: number, c: number) => {
    if (merges.length && mergeAt(merges, { r, c })) return true;
    if (isEdited(r, c)) return !!editing!.value;
    return !!f.cellAt(r, c)?.d.text;
  };

  forEachCell(f, vis, (cv, rect, merged, r, c) => {
    let d = cv.d;
    if (isEdited(r, c)) {
      // The in-cell editor draws its own text; formula-bar edits preview here.
      if (editing!.source === "cell") return;
      d = { text: editing!.value.split("\n")[0], kind: "text" };
    }
    if (!d.text) return;
    const control = f.control?.(r, c) ?? null;
    if (control === "checkbox" && isCheckboxValue(cv.cell.raw) && !isEdited(r, c)) return;
    const look = f.cf?.(r, c);
    const base = cv.cell.style;
    const st: CellStyle | undefined = look && (look.color || look.b) ? { ...base, ...(look.color && { color: look.color }), ...(look.b && { b: true }) } : base;
    const size = st?.size ?? 13;
    ctx.font = styleFont(st);
    ctx.fillStyle = textColour(f, d, st);

    const h = st?.h ?? (d.kind === "number" ? "right" : d.kind === "text" ? "left" : "center");
    const va = st?.v ?? "middle";
    const lineH = Math.round(size * LINE);
    // Room for a filter button / dropdown chevron at the right edge.
    const reserve = control === "list" || isFilterHeader(f, r, c) ? 18 : 0;
    const innerW = rect.w - PAD * 2 - reserve;

    let lines: string[];
    let clipW = rect.w;
    if (st?.wrap && d.kind === "text") {
      lines = wrapLines(ctx, d.text, innerW);
    } else if (d.kind === "number" && ctx.measureText(d.text).width > innerW) {
      // Numbers too wide for the column show ### rather than misleading digits.
      lines = ["#".repeat(Math.max(1, Math.floor(innerW / ctx.measureText("#").width)))];
    } else {
      lines = [d.text.split("\n")[0]];
      // Left-aligned text spills right across empty neighbours, as in Excel.
      if (!merged && !reserve && d.kind === "text" && h === "left") {
        const need = ctx.measureText(lines[0]).width + PAD * 2;
        for (let cc = c + 1; clipW < need && cc < MAX_COLS && cc <= vis.c1 + 1 && !hasText(r, cc); cc++) clipW += f.cols.size(cc);
      }
    }

    const block = lines.length * lineH;
    const top = va === "top" ? rect.y + 3 : va === "bottom" ? rect.y + rect.h - 3 - block : rect.y + (rect.h - block) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, (reserve ? rect.w - reserve - 2 : clipW) - 1, rect.h - 1);
    ctx.clip();
    ctx.textAlign = h === "left" ? "left" : h === "right" ? "right" : "center";
    const x = h === "left" ? rect.x + PAD : h === "right" ? rect.x + rect.w - PAD - 1 - reserve : rect.x + (rect.w - reserve) / 2;
    const thick = Math.max(1, Math.round(size / 13));
    const cap = capHeight(ctx);
    lines.forEach((text, i) => {
      const y = Math.round(top + i * lineH + lineH / 2 + cap / 2);
      ctx.fillText(text, x, y);
      if (st?.u || st?.s) {
        const w = ctx.measureText(text).width;
        const x0 = h === "left" ? x : h === "right" ? x - w : x - w / 2;
        if (st.u) ctx.fillRect(x0, y + Math.max(2, Math.round(size * 0.14)), w, thick);
        if (st.s) ctx.fillRect(x0, Math.round(y - cap * 0.42), w, thick);
      }
    });
    ctx.restore();
  });
}

function drawBorders(ctx: CanvasRenderingContext2D, f: Frame, vis: Range) {
  ctx.fillStyle = f.mode === "light" ? f.t.ink : f.t.inkMuted;
  forEachCell(f, vis, (cv, rect) => {
    const b = cv.cell.style?.border;
    if (!b) return;
    const x0 = Math.round(rect.x) - 1;
    const y0 = Math.round(rect.y) - 1;
    const x1 = Math.round(rect.x + rect.w) - 1;
    const y1 = Math.round(rect.y + rect.h) - 1;
    if (b.t) ctx.fillRect(x0, y0, x1 - x0 + 1, 1);
    if (b.b) ctx.fillRect(x0, y1, x1 - x0 + 1, 1);
    if (b.l) ctx.fillRect(x0, y0, 1, y1 - y0 + 1);
    if (b.r) ctx.fillRect(x1, y0, 1, y1 - y0 + 1);
  });
}

function drawHeaders(ctx: CanvasRenderingContext2D, f: Frame, vis: Range) {
  const { view: v, rows, cols, t, range } = f;
  const { width, height } = v;
  const wholeCols = range.r0 === 0 && range.r1 === MAX_ROWS - 1;
  const wholeRows = range.c0 === 0 && range.c1 === MAX_COLS - 1;
  // Every selected block lights its headers; whole rows / columns light strongly.
  const blocks = [range, ...(f.sel.more ?? []).map((m) => expandForMerges(m, f.merges))];
  const colState = (c: number) => {
    const hit = blocks.filter((b) => c >= b.c0 && c <= b.c1);
    return { on: hit.length > 0, strong: hit.some((b) => b.r0 === 0 && b.r1 === MAX_ROWS - 1) };
  };
  const rowState = (r: number) => {
    const hit = blocks.filter((b) => r >= b.r0 && r <= b.r1);
    return { on: hit.length > 0, strong: hit.some((b) => b.c0 === 0 && b.c1 === MAX_COLS - 1) };
  };

  ctx.font = cellFont(11, 520);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Column headers
  ctx.save();
  ctx.beginPath();
  ctx.rect(HEAD_W, 0, width - HEAD_W, HEAD_H);
  ctx.clip();
  ctx.fillStyle = t.header;
  ctx.fillRect(HEAD_W, 0, width - HEAD_W, HEAD_H);
  for (let c = vis.c0; c <= vis.c1; c++) {
    const x = HEAD_W + cols.start(c) - v.scrollX;
    const w = cols.size(c);
    const { on, strong } = colState(c);
    if (on) {
      ctx.fillStyle = strong ? t.accent : t.accentSoft;
      ctx.fillRect(x, 0, w, HEAD_H);
      ctx.fillStyle = t.accent;
      ctx.fillRect(x, HEAD_H - 2, w, 2);
    }
    ctx.fillStyle = on ? (strong ? t.onAccent : t.accent) : t.inkSubtle;
    ctx.fillText(colName(c), x + w / 2, HEAD_H / 2 + 0.5);
  }
  ctx.strokeStyle = t.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = vis.c0; c <= vis.c1 + 1; c++) {
    const x = line(HEAD_W + cols.start(c) - v.scrollX);
    ctx.moveTo(x, 4);
    ctx.lineTo(x, HEAD_H - 4);
  }
  ctx.stroke();
  ctx.restore();

  // Row headers
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, HEAD_H, HEAD_W, height - HEAD_H);
  ctx.clip();
  ctx.fillStyle = t.header;
  ctx.fillRect(0, HEAD_H, HEAD_W, height - HEAD_H);
  for (let r = vis.r0; r <= vis.r1; r++) {
    const y = HEAD_H + rows.start(r) - v.scrollY;
    const h = rows.size(r);
    const { on, strong } = rowState(r);
    if (on) {
      ctx.fillStyle = strong ? t.accent : t.accentSoft;
      ctx.fillRect(0, y, HEAD_W, h);
      ctx.fillStyle = t.accent;
      ctx.fillRect(HEAD_W - 2, y, 2, h);
    }
    if (h === 0) continue;
    const filtered = !!f.filter?.filtering && r > f.filter.header && r <= f.filter.r1;
    ctx.fillStyle = on ? (strong ? t.onAccent : t.accent) : filtered ? t.accent : t.inkSubtle;
    ctx.fillText(String(r + 1), HEAD_W / 2, y + h / 2 + 0.5);
    // A short accent rule marks where filtered-out rows are folded away.
    if (filtered && r > 0 && rows.size(r - 1) === 0) {
      ctx.fillStyle = t.accent;
      ctx.fillRect(8, Math.round(y) - 1, HEAD_W - 16, 2);
    }
  }
  ctx.strokeStyle = t.grid;
  ctx.beginPath();
  for (let r = vis.r0; r <= vis.r1 + 1; r++) {
    const y = line(HEAD_H + rows.start(r) - v.scrollY);
    ctx.moveTo(6, y);
    ctx.lineTo(HEAD_W - 6, y);
  }
  ctx.stroke();
  ctx.restore();

  // Corner + header rules
  ctx.fillStyle = t.header;
  ctx.fillRect(0, 0, HEAD_W, HEAD_H);
  ctx.strokeStyle = t.gridStrong;
  ctx.beginPath();
  ctx.moveTo(0, line(HEAD_H));
  ctx.lineTo(width, line(HEAD_H));
  ctx.moveTo(line(HEAD_W), 0);
  ctx.lineTo(line(HEAD_W), height);
  ctx.stroke();
  ctx.fillStyle = inRange(range, { r: 0, c: 0 }) && wholeCols && wholeRows ? t.accent : t.gridStrong;
  ctx.beginPath();
  ctx.moveTo(HEAD_W - 6, HEAD_H - 14);
  ctx.lineTo(HEAD_W - 6, HEAD_H - 6);
  ctx.lineTo(HEAD_W - 14, HEAD_H - 6);
  ctx.closePath();
  ctx.fill();
}

function isFilterHeader(f: Frame, r: number, c: number): boolean {
  return !!f.filter && r === f.filter.header && c >= f.filter.c0 && c <= f.filter.c1;
}

/** Cell position → the rectangle it paints (merged areas paint from their top-left only). */
function eachVisiblePos(f: Frame, vis: Range, fn: (r: number, c: number, rect: Rect) => void) {
  const { rows, cols, view: v, merges } = f;
  for (let r = vis.r0; r <= vis.r1; r++) {
    if (rows.size(r) === 0) continue;
    for (let c = vis.c0; c <= vis.c1; c++) {
      const m = merges.length ? mergeAt(merges, { r, c }) : undefined;
      if (m && (m.r0 !== r || m.c0 !== c)) continue;
      fn(r, c, m ? rangeRect(rows, cols, v, m) : cellRect(rows, cols, v, r, c));
    }
  }
}

function drawCfBackgrounds(ctx: CanvasRenderingContext2D, f: Frame, vis: Range) {
  eachVisiblePos(f, vis, (r, c, rect) => {
    const look = f.cf!(r, c);
    if (!look) return;
    if (look.scale) {
      ctx.save();
      ctx.globalAlpha = 0.06 + look.scale.ratio * (f.mode === "light" ? 0.36 : 0.44);
      ctx.fillStyle = swatch(TEXT_COLOURS, look.scale.colour, f.mode) ?? f.t.accent;
      ctx.fillRect(rect.x, rect.y, rect.w - 1, rect.h - 1);
      ctx.restore();
    }
    const fill = swatch(FILL_COLOURS, look.fill, f.mode);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(rect.x, rect.y, rect.w - 1, rect.h - 1);
    }
    if (look.bar && look.bar.ratio > 0) {
      const w = Math.max(2, (rect.w - 7) * look.bar.ratio);
      ctx.save();
      ctx.globalAlpha = f.mode === "light" ? 0.32 : 0.45;
      ctx.fillStyle = swatch(TEXT_COLOURS, look.bar.colour, f.mode) ?? f.t.accent;
      roundRect(ctx, rect.x + 3, rect.y + 4, w, rect.h - 9, 2);
      ctx.fill();
      ctx.restore();
    }
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, Math.max(1, h), r);
}

function chevron(ctx: CanvasRenderingContext2D, cx: number, cy: number, colour: string, up = false) {
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const d = up ? -1 : 1;
  ctx.moveTo(cx - 3.5, cy - 1.75 * d);
  ctx.lineTo(cx, cy + 1.75 * d);
  ctx.lineTo(cx + 3.5, cy - 1.75 * d);
  ctx.stroke();
  ctx.restore();
}

/** Checkboxes, dropdown chevrons, invalid markers and filter buttons. */
function drawControls(ctx: CanvasRenderingContext2D, f: Frame, vis: Range) {
  const { t } = f;
  const active = f.sel.anchor;
  if (f.control || f.invalid) {
    eachVisiblePos(f, vis, (r, c, rect) => {
      const kind = f.control?.(r, c);
      const cv = f.cellAt(r, c);
      const editingHere = f.editing && f.editing.pos.r === r && f.editing.pos.c === c && f.editing.source === "cell";
      if (kind === "checkbox" && isCheckboxValue(cv?.cell.raw) && !editingHere) {
        const b = checkboxRect(rect);
        const on = cv?.cell.raw.trim().toUpperCase() === "TRUE";
        ctx.save();
        roundRect(ctx, b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, 3.5);
        if (on) {
          ctx.fillStyle = t.accent;
          ctx.fill();
          ctx.strokeStyle = t.onAccent;
          ctx.lineWidth = 1.8;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(b.x + 3.5, b.y + 7.2);
          ctx.lineTo(b.x + 6, b.y + 9.6);
          ctx.lineTo(b.x + 10.6, b.y + 4.6);
          ctx.stroke();
        } else {
          ctx.fillStyle = t.surface;
          ctx.fill();
          ctx.strokeStyle = t.inkSubtle;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      } else if (kind === "list" && !editingHere) {
        const b = chevronRect(rect);
        const isActive = active.r === r && active.c === c;
        if (isActive) {
          ctx.save();
          roundRect(ctx, b.x, b.y, b.w, b.h, 4);
          ctx.fillStyle = t.accentSoft;
          ctx.fill();
          ctx.restore();
        }
        chevron(ctx, b.x + b.w / 2, b.y + b.h / 2, isActive ? t.accent : t.inkSubtle);
      }
      if (f.invalid?.(r, c)) {
        ctx.save();
        ctx.fillStyle = t.danger;
        ctx.beginPath();
        const x = Math.round(rect.x + rect.w) - 1;
        const y = Math.round(rect.y);
        ctx.moveTo(x - 7, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });
  }

  const fl = f.filter;
  if (fl && fl.header >= vis.r0 && fl.header <= vis.r1 && f.rows.size(fl.header) > 0) {
    for (let c = Math.max(fl.c0, vis.c0); c <= Math.min(fl.c1, vis.c1); c++) {
      const b = filterButtonRect(cellRect(f.rows, f.cols, f.view, fl.header, c));
      const on = fl.active.has(c);
      ctx.save();
      roundRect(ctx, b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, 4);
      ctx.fillStyle = on ? t.accent : t.surface;
      ctx.fill();
      if (!on) {
        ctx.strokeStyle = t.gridStrong;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
      const ink = on ? t.onAccent : t.inkMuted;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (fl.sort?.c === c) {
        // Sorted column: an arrow pointing the way values grow.
        ctx.save();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4.5);
        ctx.lineTo(cx, cy + 4.5);
        ctx.stroke();
        ctx.restore();
        // Ascending points up (A at the top grows to Z), descending points down.
        chevron(ctx, cx, fl.sort.dir === "asc" ? cy - 2.5 : cy + 2.5, ink, fl.sort.dir === "asc");
      } else if (on) {
        // Funnel
        ctx.save();
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, cy - 3.5);
        ctx.lineTo(cx + 4.5, cy - 3.5);
        ctx.lineTo(cx + 1, cy + 0.5);
        ctx.lineTo(cx + 1, cy + 4);
        ctx.lineTo(cx - 1, cy + 3);
        ctx.lineTo(cx - 1, cy + 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else chevron(ctx, cx, cy, ink);
    }
  }
}
