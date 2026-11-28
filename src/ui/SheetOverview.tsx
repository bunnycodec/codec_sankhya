import { Copy, Eye, EyeOff, Plus, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { engine } from "../engine/engine";
import { cellFont, styleFont } from "../grid/fonts";
import { parseKey } from "../model/address";
import { addSheet, deleteSheet, duplicateSheet, setSheetHidden } from "../model/sheets";
import { useWorkbook } from "../model/store";
import { FILL_COLOURS, TEXT_COLOURS, swatch } from "../model/style";
import { DEFAULT_COL_WIDTH, DEFAULT_ROW_HEIGHT, type Sheet } from "../model/types";
import type { ThemeTokens } from "../theme/palettes";
import { useTheme } from "../theme/ThemeProvider";
import { showToast, undoToast } from "./overlays";
import "./overview.css";

/** Every sheet at a glance: live thumbnails; click to open, hover for actions. */
export function SheetOverview({ onClose }: { onClose: () => void }) {
  const sheets = useWorkbook((s) => s.workbook.sheets);
  const active = useWorkbook((s) => s.activeSheetId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const open = (id: string) => {
    useWorkbook.getState().setActiveSheet(id);
    onClose();
    useWorkbook.getState().focusGrid();
  };

  return createPortal(
    <div className="ov-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ov" role="dialog" aria-label="All sheets">
        <header className="ov-head">
          <h2>All sheets</h2>
          <span className="ov-count">{sheets.length}</span>
          <button className="ov-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="ov-grid">
          {sheets.map((sheet) => (
            <article
              key={sheet.id}
              className={`ov-card ${sheet.id === active ? "is-active" : ""} ${sheet.hidden ? "is-hidden" : ""}`}
              onClick={() => {
                if (sheet.hidden) setSheetHidden(sheet.id, false);
                open(sheet.id);
              }}
            >
              <Thumb sheet={sheet} />
              <footer>
                <i style={{ background: sheet.colour }} />
                <span className="ov-name">{sheet.name}</span>
                {sheet.hidden && <span className="ov-tag">Hidden</span>}
                <div className="ov-actions" onClick={(e) => e.stopPropagation()}>
                  <button title="Duplicate" aria-label={`Duplicate ${sheet.name}`} onClick={() => duplicateSheet(sheet.id)}>
                    <Copy size={14} />
                  </button>
                  <button
                    title={sheet.hidden ? "Unhide" : "Hide"}
                    aria-label={`${sheet.hidden ? "Unhide" : "Hide"} ${sheet.name}`}
                    onClick={() => {
                      const err = setSheetHidden(sheet.id, !sheet.hidden);
                      if (err) showToast(err);
                    }}
                  >
                    {sheet.hidden ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  <button
                    className="is-danger"
                    title="Delete"
                    aria-label={`Delete ${sheet.name}`}
                    onClick={() => {
                      const err = deleteSheet(sheet.id);
                      if (err) showToast(err);
                      else undoToast(`Deleted “${sheet.name}”`);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </footer>
            </article>
          ))}
          <button className="ov-card ov-new" onClick={() => (addSheet(), onClose())}>
            <Plus size={22} strokeWidth={1.5} />
            New sheet
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const THUMB_W = 248;
const THUMB_H = 150;
const SCALE = 0.55;

function Thumb({ sheet }: { sheet: Sheet }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tokens, resolved } = useTheme();

  useLayoutEffect(() => {
    const canvas = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = THUMB_W * dpr;
    canvas.height = THUMB_H * dpr;
    paintThumb(canvas.getContext("2d")!, sheet, dpr, tokens, resolved);
  }, [sheet, tokens, resolved]);

  return <canvas ref={ref} className="ov-thumb" style={{ width: THUMB_W, height: THUMB_H }} aria-hidden />;
}

/** A miniature of the sheet's top-left corner: fills, text and gridlines. */
function paintThumb(ctx: CanvasRenderingContext2D, sheet: Sheet, dpr: number, t: ThemeTokens, mode: "light" | "dark") {
  ctx.setTransform(dpr * SCALE, 0, 0, dpr * SCALE, 0, 0);
  const W = THUMB_W / SCALE;
  const H = THUMB_H / SCALE;
  ctx.fillStyle = t.surface;
  ctx.fillRect(0, 0, W, H);

  const colX: number[] = [0];
  for (let c = 0; colX[c] < W; c++) colX.push(colX[c] + (sheet.colWidths[c] ?? DEFAULT_COL_WIDTH));
  const rowY: number[] = [0];
  for (let r = 0; rowY[r] < H; r++) rowY.push(rowY[r] + (sheet.rowHeights[r] ?? DEFAULT_ROW_HEIGHT));

  for (const [k, cell] of Object.entries(sheet.cells)) {
    const { r, c } = parseKey(k);
    if (r >= rowY.length - 1 || c >= colX.length - 1) continue;
    const fill = swatch(FILL_COLOURS, cell.style?.fill, mode);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(colX[c], rowY[r], colX[c + 1] - colX[c], rowY[r + 1] - rowY[r]);
    }
  }
  if (sheet.gridlines !== false) {
    ctx.strokeStyle = t.grid;
    ctx.lineWidth = 1 / SCALE;
    ctx.beginPath();
    for (const x of colX) (ctx.moveTo(x, 0), ctx.lineTo(x, H));
    for (const y of rowY) (ctx.moveTo(0, y), ctx.lineTo(W, y));
    ctx.stroke();
  }
  ctx.textBaseline = "middle";
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const { r, c } = parseKey(k);
    if (!cell.raw || r >= rowY.length - 1 || c >= colX.length - 1) continue;
    const d = engine.display(sheet.id, r, c, cell);
    ctx.font = cell.style ? styleFont(cell.style) : cellFont();
    ctx.fillStyle = d.kind === "error" ? t.danger : (swatch(TEXT_COLOURS, cell.style?.color, mode) ?? t.ink);
    const right = d.kind === "number";
    ctx.textAlign = right ? "right" : "left";
    ctx.fillText(d.text, right ? colX[c + 1] - 6 : colX[c] + 6, (rowY[r] + rowY[r + 1]) / 2);
  }
}
