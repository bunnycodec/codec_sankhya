import { Grid3x3 } from "lucide-react";
import { useMemo } from "react";
import { engine } from "../engine/engine";
import { parseKey } from "../model/address";
import { ZOOM_STEPS, setZoom, toggleGridlines } from "../model/sheets";
import { selectActiveSheet, selectSelection, selectionRanges, useWorkbook } from "../model/store";
import { Popover } from "./Popover";

const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Live Sum / Average / Count of the selection (computed values), Indian digit grouping. */
export function StatusBar() {
  const sheet = useWorkbook(selectActiveSheet);
  const sel = useWorkbook(selectSelection);

  const stats = useMemo(() => {
    const blocks = selectionRanges(sel);
    let sum = 0;
    let nums = 0;
    let count = 0;
    for (const k of Object.keys(sheet.cells)) {
      const p = parseKey(k);
      // A cell in two overlapping blocks still counts once.
      if (!blocks.some((r) => p.r >= r.r0 && p.r <= r.r1 && p.c >= r.c0 && p.c <= r.c1)) continue;
      count++;
      const n = engine.number(sheet.id, p.r, p.c);
      if (n !== null) {
        sum += n;
        nums++;
      }
    }
    return { sum, avg: nums ? sum / nums : 0, nums, count };
  }, [sheet, sel]);

  return (
    <div className="status">
      {stats.nums > 0 && <span>Sum {inr.format(stats.sum)}</span>}
      {stats.nums > 1 && <span>Average {inr.format(stats.avg)}</span>}
      <span>Count {stats.count.toLocaleString("en-IN")}</span>
      <span className="status-tools">
        <button
          className={`status-btn ${sheet.gridlines !== false ? "is-on" : ""}`}
          title="Show gridlines"
          aria-label="Show gridlines"
          aria-pressed={sheet.gridlines !== false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleGridlines}
        >
          <Grid3x3 size={14} strokeWidth={1.75} />
        </button>
        <Popover className="status-btn status-zoom" title="Zoom  ⌘= / ⌘− / ⌘0" button={<>{Math.round((sheet.zoom ?? 1) * 100)}%</>}>
          {(close) =>
            [...ZOOM_STEPS].reverse().map((z) => (
              <button
                key={z}
                className="pop-item"
                onClick={() => {
                  setZoom(z);
                  close();
                  useWorkbook.getState().focusGrid();
                }}
              >
                <span className="pop-check">{Math.abs((sheet.zoom ?? 1) - z) < 0.001 ? "✓" : ""}</span>
                <span className="num">{Math.round(z * 100)}%</span>
              </button>
            ))
          }
        </Popover>
      </span>
    </div>
  );
}
