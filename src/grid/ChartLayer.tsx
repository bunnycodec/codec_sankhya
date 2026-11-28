import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PieController,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from "chart.js";
import { SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { CHART_PALETTE, MIN_H, MIN_W, bringToFront, chartData, duplicateChart, moveChart, removeChart, resizeChart, type ChartData } from "../model/chart";
import { useWorkbook } from "../model/store";
import { TEXT_COLOURS, swatch } from "../model/style";
import type { ChartSpec, Sheet } from "../model/types";
import type { ResolvedMode, ThemeTokens } from "../theme/palettes";
import { useTheme } from "../theme/ThemeProvider";
import { openMenu } from "../ui/overlays";
import { openChartPanel } from "../ui/panels";
import { HEAD_H, HEAD_W, type View } from "./render";

Chart.register(BarController, LineController, PieController, DoughnutController, BarElement, LineElement, PointElement, ArcElement, CategoryScale, LinearScale, Legend, Tooltip, Filler);

/** Which chart is selected (UI state, never saved). */
export const useChartSel = create<{ id: string | null }>()(() => ({ id: null }));
export const selectChart = (id: string | null) => useChartSel.setState({ id });

/**
 * Floating charts above the grid. They live in sheet coordinates, scroll
 * with the cells, scale with zoom, and stay clear of the headers.
 */
export function ChartLayer({ sheet, view, z, onWheel }: { sheet: Sheet; view: View; z: number; onWheel: (e: React.WheelEvent) => void }) {
  const selected = useChartSel((s) => s.id);
  const workbook = useWorkbook((s) => s.workbook);
  // Deselect when the chart goes away (undo, delete, another sheet).
  useEffect(() => {
    if (selected && !sheet.charts?.some((c) => c.id === selected)) selectChart(null);
  }, [sheet, selected]);
  if (!sheet.charts?.length) return null;
  return (
    <div className="chart-layer" style={{ left: HEAD_W * z, top: HEAD_H * z }} onWheel={onWheel}>
      <div className="chart-plane" style={{ transform: `translate(${-view.scrollX * z}px, ${-view.scrollY * z}px) scale(${z})` }}>
        {sheet.charts.map((ch) => (
          <ChartBox key={ch.id} spec={ch} sheet={sheet} workbookTick={workbook} selected={selected === ch.id} z={z} />
        ))}
      </div>
    </div>
  );
}

type Drag = { kind: "move" | "nw" | "ne" | "sw" | "se"; sx: number; sy: number; box: { x: number; y: number; w: number; h: number } };

function ChartBox({ spec, sheet, workbookTick, selected, z }: { spec: ChartSpec; sheet: Sheet; workbookTick: unknown; selected: boolean; z: number }) {
  const [live, setLive] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const box = live ?? spec;
  // Recomputed whenever the document changes, so charts follow every edit.
  const data = useMemo(() => chartData(sheet, spec.range), [sheet, spec.range, workbookTick]);

  useEffect(() => {
    if (selected) ref.current?.focus({ preventScroll: true });
  }, [selected]);

  const begin = (e: React.MouseEvent, kind: Drag["kind"]) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    selectChart(spec.id);
    ref.current?.focus({ preventScroll: true });
    const d: Drag = { kind, sx: e.clientX, sy: e.clientY, box: { x: spec.x, y: spec.y, w: spec.w, h: spec.h } };
    let moved = false;
    const next = (ev: MouseEvent) => {
      const dx = (ev.clientX - d.sx) / z;
      const dy = (ev.clientY - d.sy) / z;
      const b = { ...d.box };
      if (kind === "move") {
        b.x = Math.max(0, b.x + dx);
        b.y = Math.max(0, b.y + dy);
      } else {
        // Each corner moves its own edges; the opposite corner stays put.
        if (kind.includes("e")) b.w = Math.max(MIN_W, d.box.w + dx);
        if (kind.includes("s")) b.h = Math.max(MIN_H, d.box.h + dy);
        if (kind.includes("w")) {
          b.w = Math.max(MIN_W, d.box.w - dx);
          b.x = Math.max(0, d.box.x + d.box.w - b.w);
        }
        if (kind.includes("n")) {
          b.h = Math.max(MIN_H, d.box.h - dy);
          b.y = Math.max(0, d.box.y + d.box.h - b.h);
        }
      }
      return b;
    };
    const onMove = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - d.sx) + Math.abs(ev.clientY - d.sy) < 3) return;
      moved = true;
      setLive(next(ev));
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLive(null);
      if (!moved) return;
      const b = next(ev);
      if (kind === "move") moveChart(spec.id, b.x, b.y);
      else updateBox(spec.id, b);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const s = useWorkbook.getState();
    const meta = e.metaKey || e.ctrlKey;
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "Backspace" || e.key === "Delete") {
      removeChart(spec.id);
      selectChart(null);
      s.focusGrid();
    } else if (e.key === "Escape") {
      selectChart(null);
      s.focusGrid();
    } else if (e.key === "Enter") {
      openChartPanel(spec.id);
    } else if (meta && e.key.toLowerCase() === "z") {
      if (e.shiftKey) s.redo();
      else s.undo();
    } else if (meta && e.key.toLowerCase() === "d") {
      const id = duplicateChart(spec.id);
      if (id) selectChart(id);
    } else if (e.key === "ArrowLeft") moveChart(spec.id, spec.x - step, spec.y);
    else if (e.key === "ArrowRight") moveChart(spec.id, spec.x + step, spec.y);
    else if (e.key === "ArrowUp") moveChart(spec.id, spec.x, spec.y - step);
    else if (e.key === "ArrowDown") moveChart(spec.id, spec.x, spec.y + step);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      className={`chart-card ${selected ? "is-selected" : ""} ${live ? "is-dragging" : ""}`}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      tabIndex={-1}
      role="figure"
      aria-label={spec.title ? `Chart: ${spec.title}` : "Chart"}
      onMouseDown={(e) => begin(e, "move")}
      onDoubleClick={() => openChartPanel(spec.id)}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // Clicking elsewhere (outside menus and the chart panel) deselects.
        const to = e.relatedTarget as HTMLElement | null;
        if (!to?.closest?.(".rp, .ctx, .pop")) selectChart(null);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        selectChart(spec.id);
        openMenu(e, [
          { label: "Edit chart…", keys: "↩", onSelect: () => openChartPanel(spec.id) },
          { label: "Duplicate", keys: "⌘D", onSelect: () => selectChart(duplicateChart(spec.id)) },
          { label: "Bring to front", onSelect: () => bringToFront(spec.id) },
          "sep",
          { label: "Delete chart", keys: "⌫", danger: true, onSelect: () => removeChart(spec.id) },
        ]);
      }}
    >
      {spec.title && <div className="chart-title">{spec.title}</div>}
      <div className="chart-body">
        {data.series.length ? <ChartView spec={spec} data={data} z={z} /> : <p className="chart-empty">No numbers in {rangeLabel(spec)} to chart</p>}
      </div>
      <div className="chart-tools" onMouseDown={(e) => e.stopPropagation()}>
        <button title="Edit chart" aria-label="Edit chart" onClick={() => openChartPanel(spec.id)}>
          <SlidersHorizontal size={14} strokeWidth={1.75} />
        </button>
        <button
          title="Delete chart"
          aria-label="Delete chart"
          onClick={() => {
            removeChart(spec.id);
            useWorkbook.getState().focusGrid();
          }}
        >
          <Trash2 size={14} strokeWidth={1.75} />
        </button>
      </div>
      {selected &&
        (["nw", "ne", "sw", "se"] as const).map((k) => <span key={k} className={`chart-handle is-${k}`} onMouseDown={(e) => begin(e, k)} />)}
    </div>
  );
}

function updateBox(id: string, b: { x: number; y: number; w: number; h: number }) {
  const sheet = useWorkbook.getState().workbook.sheets.find((s) => s.id === useWorkbook.getState().activeSheetId);
  const ch = sheet?.charts?.find((c) => c.id === id);
  if (!ch) return;
  if (b.x !== ch.x || b.y !== ch.y) {
    // Resizing from the top/left moves the chart too: one undo step.
    useWorkbook.getState().commit("Resize chart", (wb) => {
      const c = wb.sheets.find((s) => s.id === sheet!.id)!.charts!.find((x) => x.id === id)!;
      Object.assign(c, { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
    });
  } else resizeChart(id, b.w, b.h);
}

const rangeLabel = (spec: ChartSpec) => {
  const col = (c: number) => (c < 26 ? String.fromCharCode(65 + c) : String.fromCharCode(64 + Math.floor(c / 26)) + String.fromCharCode(65 + (c % 26)));
  return `${col(spec.range.c0)}${spec.range.r0 + 1}:${col(spec.range.c1)}${spec.range.r1 + 1}`;
};

// ---------- Chart.js view ----------

const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

function colours(spec: ChartSpec, mode: ResolvedMode, n: number): string[] {
  const start = Math.max(0, CHART_PALETTE.indexOf(spec.colour ?? "teal"));
  return Array.from({ length: n }, (_, i) => swatch(TEXT_COLOURS, CHART_PALETTE[(start + i) % CHART_PALETTE.length], mode)!);
}

const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, "0");

export function chartConfig(spec: ChartSpec, data: ChartData, t: ThemeTokens, mode: ResolvedMode, dpr: number): ChartConfiguration {
  const font = { family: '"Inter Variable", -apple-system, sans-serif', size: 11.5 };
  const legend = {
    display: !!spec.legend,
    position: "bottom" as const,
    labels: { color: t.inkMuted, font, usePointStyle: true, pointStyle: "rectRounded" as const, boxWidth: 8, boxHeight: 8, padding: 14 },
  };
  const tooltip = {
    backgroundColor: t.ink,
    titleColor: t.surface,
    bodyColor: t.surface,
    titleFont: { ...font, weight: 600 as const },
    bodyFont: font,
    padding: 8,
    cornerRadius: 6,
    boxPadding: 4,
    callbacks: {
      label: (ctx: { dataset: { label?: string }; parsed: number | { x: number; y: number }; label: string }) => {
        const p = ctx.parsed;
        const v = typeof p === "number" ? p : spec.horizontal ? p.x : p.y;
        const name = spec.type === "pie" ? ctx.label : ctx.dataset.label;
        return `${name ? name + ": " : ""}${full.format(v)}`;
      },
    },
  };
  const base = { responsive: true, maintainAspectRatio: false, animation: false as const, devicePixelRatio: dpr, layout: { padding: { top: 4, right: 8, bottom: 2, left: 2 } } };

  if (spec.type === "pie") {
    const s = data.series[0];
    const c = colours(spec, mode, data.labels.length);
    return {
      type: spec.donut ? "doughnut" : "pie",
      data: {
        labels: data.labels,
        datasets: [{ label: s.name, data: s.values.map((v) => (v === null ? 0 : Math.max(0, v))), backgroundColor: c, borderColor: t.surface, borderWidth: 2, hoverOffset: 4 }],
      },
      options: { ...base, cutout: spec.donut ? "58%" : 0, plugins: { legend: { ...legend, position: "right" }, tooltip } },
    } as ChartConfiguration;
  }

  const c = colours(spec, mode, data.series.length);
  const valueAxis = {
    stacked: !!spec.stacked,
    beginAtZero: true,
    grid: { color: t.grid, drawTicks: false },
    border: { display: false },
    ticks: { color: t.inkMuted, font, padding: 6, callback: (v: number | string) => compact.format(Number(v)) },
  };
  const labelAxis = { stacked: !!spec.stacked, grid: { display: false }, border: { color: t.gridStrong }, ticks: { color: t.inkMuted, font, maxRotation: 0, autoSkipPadding: 8 } };
  const horizontal = spec.type === "bar" && !!spec.horizontal;

  return {
    type: spec.type,
    data: {
      labels: data.labels,
      datasets: data.series.map((s, i) =>
        spec.type === "bar"
          ? { label: s.name, data: s.values, backgroundColor: c[i], borderRadius: 4, borderSkipped: "start", maxBarThickness: 44, categoryPercentage: 0.72, barPercentage: 0.9 }
          : {
              label: s.name,
              data: s.values,
              borderColor: c[i],
              backgroundColor: spec.area ? alpha(c[i], mode === "light" ? 0.16 : 0.24) : c[i],
              fill: spec.area ? (spec.stacked && i > 0 ? "-1" : "origin") : false,
              tension: spec.smooth ? 0.35 : 0,
              borderWidth: 2,
              pointRadius: data.labels.length > 40 ? 0 : 2.5,
              pointHoverRadius: 4,
              spanGaps: true,
            },
      ),
    },
    options: {
      ...base,
      indexAxis: horizontal ? "y" : "x",
      interaction: { mode: "index", intersect: false },
      scales: horizontal ? { x: valueAxis, y: labelAxis } : { x: labelAxis, y: valueAxis },
      plugins: { legend, tooltip },
    },
  } as ChartConfiguration;
}

function ChartView({ spec, data, z }: { spec: ChartSpec; data: ChartData; z: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const chart = useRef<Chart | null>(null);
  const { tokens, resolved } = useTheme();
  const dpr = (window.devicePixelRatio || 1) * z;
  const kind = `${spec.type}${spec.donut ? "d" : ""}`;

  // A new chart only when the kind changes; everything else updates in place.
  useLayoutEffect(() => {
    chart.current = new Chart(canvas.current!, chartConfig(spec, data, tokens, resolved, dpr));
    return () => {
      chart.current?.destroy();
      chart.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useLayoutEffect(() => {
    const ch = chart.current;
    if (!ch) return;
    const cfg = chartConfig(spec, data, tokens, resolved, dpr);
    ch.data = cfg.data;
    ch.options = cfg.options!;
    ch.update("none");
  }, [spec, data, tokens, resolved, dpr]);

  return <canvas ref={canvas} />;
}
