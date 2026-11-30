import { create } from "zustand";
import { cellKey, rangeOf, type Range } from "./address";
import { selectActiveSheet, selectSelection, selectionRanges, useWorkbook } from "./store";
import { clampToUsed, expandForMerges, overlaps, styleRange } from "./style";
import type { CellStyle, Sheet } from "./types";

/**
 * Copy formatting (Excel's Format Painter): take the look of some cells —
 * fonts, colours, fills, borders, alignment, number formats and merges —
 * and put it on other cells without touching their content.
 */

export interface FormatClip {
  rows: number;
  cols: number;
  /** [row][col] style of each source cell (undefined = plain). */
  styles: (CellStyle | undefined)[][];
  /** Merges inside the source, relative to its top-left cell. */
  merges: Range[];
}

/** The copied formatting, and whether the paintbrush is waiting to paste it. */
export const usePainter = create<{ clip: FormatClip | null; painting: boolean; sticky: boolean }>()(() => ({
  clip: null,
  painting: false,
  sticky: false,
}));

export function copyFormatOf(sheet: Sheet, range: Range): FormatClip {
  const r = clampToUsed(sheet, expandForMerges(range, sheet.merges));
  const rows = r.r1 - r.r0 + 1;
  const cols = r.c1 - r.c0 + 1;
  const styles = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => sheet.cells[cellKey(r.r0 + i, r.c0 + j)]?.style),
  );
  const merges = sheet.merges
    .filter((m) => m.r0 >= r.r0 && m.r1 <= r.r1 && m.c0 >= r.c0 && m.c1 <= r.c1)
    .map((m) => ({ r0: m.r0 - r.r0, r1: m.r1 - r.r0, c0: m.c0 - r.c0, c1: m.c1 - r.c0 }));
  return { rows, cols, styles, merges };
}

/**
 * Where a paste lands: a single cell takes the source's size; a bigger
 * selection is covered by repeating the source (whole rows/columns stop at
 * the used area).
 */
export function pasteArea(sheet: Sheet, clip: FormatClip, target: Range): Range {
  const t = clampToUsed(sheet, expandForMerges(target, sheet.merges));
  const rows = Math.max(t.r1 - t.r0 + 1, clip.rows);
  const cols = Math.max(t.c1 - t.c0 + 1, clip.cols);
  return { r0: t.r0, c0: t.c0, r1: t.r0 + rows - 1, c1: t.c0 + cols - 1 };
}

/**
 * Apply `clip` over `area` inside an Immer draft. Content is never changed:
 * a merge that would hide a value is skipped. Returns how many were skipped.
 */
export function applyFormat(sheet: Sheet, clip: FormatClip, area: Range): number {
  styleRange(sheet, area, (_, p) => ({ ...(clip.styles[(p.r - area.r0) % clip.rows][(p.c - area.c0) % clip.cols] ?? {}) }));

  // Merges: those wholly inside the area are replaced by the source's pattern.
  sheet.merges = sheet.merges.filter((m) => !(m.r0 >= area.r0 && m.r1 <= area.r1 && m.c0 >= area.c0 && m.c1 <= area.c1));
  let skipped = 0;
  for (let tr = area.r0; tr <= area.r1; tr += clip.rows)
    for (let tc = area.c0; tc <= area.c1; tc += clip.cols)
      for (const m of clip.merges) {
        const placed = { r0: tr + m.r0, r1: tr + m.r1, c0: tc + m.c0, c1: tc + m.c1 };
        if (placed.r1 > area.r1 || placed.c1 > area.c1) continue;
        const hidesContent = () => {
          for (let r = placed.r0; r <= placed.r1; r++)
            for (let c = placed.c0; c <= placed.c1; c++)
              if ((r !== placed.r0 || c !== placed.c0) && sheet.cells[cellKey(r, c)]?.raw) return true;
          return false;
        };
        if (sheet.merges.some((x) => overlaps(x, placed)) || hidesContent()) skipped++;
        else sheet.merges.push(placed);
      }
  return skipped;
}

// ---------- commands (current selection) ----------

const current = () => {
  const s = useWorkbook.getState();
  const sel = selectSelection(s);
  return { s, sheet: selectActiveSheet(s), range: rangeOf(sel.anchor, sel.focus) };
};

/** ⌥⌘C: remember the selection's formatting. */
export function copyFormatting() {
  const { sheet, range } = current();
  usePainter.setState({ clip: copyFormatOf(sheet, range), painting: false, sticky: false });
}

/** Paintbrush: copy, then the next selection made on the grid receives it. */
export function startPainting(sticky = false) {
  copyFormatting();
  usePainter.setState({ painting: true, sticky });
}

export const stopPainting = () => usePainter.setState({ painting: false, sticky: false });

/** ⌥⌘V, or the end of a paintbrush selection. Returns a note for the person, if any. */
export function pasteFormatting(): string | null {
  const { clip, sticky } = usePainter.getState();
  if (!clip) return "Copy some formatting first (⌥⌘C or the paintbrush)";
  const { s, sheet } = current();
  const blocks = selectionRanges(selectSelection(s));
  const areas = blocks.map((r) => pasteArea(sheet, clip, r));
  let skipped = 0;
  // One block: select what was painted. Several: keep the blocks as they are.
  const only = areas.length === 1 ? areas[0] : null;
  s.commit(
    "Paste formatting",
    (wb) => {
      const sh = wb.sheets.find((x) => x.id === sheet.id)!;
      for (const area of areas) skipped += applyFormat(sh, clip, area);
    },
    only ? { anchor: { r: only.r0, c: only.c0 }, focus: { r: only.r1, c: only.c1 } } : undefined,
  );
  if (!sticky) usePainter.setState({ painting: false });
  return skipped ? "Formatting pasted. Some merges were left out so no text would be hidden." : null;
}
