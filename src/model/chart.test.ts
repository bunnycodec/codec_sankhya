import { beforeEach, describe, expect, it } from "vitest";
import { chartConfig } from "../grid/ChartLayer";
import { deriveTokens, PALETTES } from "../theme/palettes";
import { chartData, duplicateChart, insertChart, moveChart, removeChart, updateChart } from "./chart";
import { deleteCells, insertCells } from "./sheets";
import { newWorkbook, selectActiveSheet, useWorkbook } from "./store";
import type { ChartSpec } from "./types";

const s = () => useWorkbook.getState();
const active = () => selectActiveSheet(s());
const select = (r: number, c: number, r1 = r, c1 = c) => s().select({ anchor: { r, c }, focus: { r: r1, c: c1 } });

beforeEach(() => {
  s().load(newWorkbook("T"));
  const rows = [
    ["Month", "Income", "Spend"],
    ["Jan", "52000", "31400"],
    ["Feb", "50500", "=20000+9800"],
    ["Mar", "", "33000"],
  ];
  s().setCells(rows.flatMap((row, r) => row.map((raw, c) => ({ r, c, raw }))).filter((u) => u.raw), "seed");
});

describe("chart data", () => {
  it("reads labels, series names and values (formulas computed, blanks as gaps)", () => {
    expect(chartData(active(), { r0: 0, r1: 3, c0: 0, c1: 2 })).toEqual({
      labels: ["Jan", "Feb", "Mar"],
      series: [
        { name: "Income", values: [52000, 50500, null] },
        { name: "Spend", values: [31400, 29800, 33000] },
      ],
    });
  });

  it("works without headers or labels", () => {
    expect(chartData(active(), { r0: 1, r1: 3, c0: 2, c1: 2 })).toEqual({
      labels: ["1", "2", "3"],
      series: [{ name: "Series 1", values: [31400, 29800, 33000] }],
    });
  });

  it("whole columns read as far as the data goes", () => {
    const d = chartData(active(), { r0: 0, r1: 9999, c0: 0, c1: 1 });
    expect(d.labels).toEqual(["Jan", "Feb", "Mar"]);
  });
});

describe("chart commands", () => {
  it("inserts from the table around the cell, beside it", () => {
    select(1, 1);
    const spec = insertChart("bar") as ChartSpec;
    expect(spec.range).toEqual({ r0: 0, r1: 3, c0: 0, c1: 2 });
    expect(spec.x).toBe(3 * 104 + 24);
    expect(spec.legend).toBe(true);
    expect(active().charts).toHaveLength(1);
  });

  it("refuses ranges without numbers", () => {
    select(0, 0, 3, 0);
    expect(typeof insertChart("pie")).toBe("string");
  });

  it("moves, edits, duplicates, deletes — each one undo step", () => {
    select(1, 1);
    const spec = insertChart("line") as ChartSpec;
    moveChart(spec.id, 10, -5);
    expect(active().charts![0]).toMatchObject({ x: 10, y: 0 });
    updateChart(spec.id, { title: "Cash", smooth: true });
    updateChart(spec.id, { smooth: undefined });
    expect(active().charts![0].smooth).toBeUndefined();
    expect(active().charts![0].title).toBe("Cash");
    const copy = duplicateChart(spec.id)!;
    expect(active().charts).toHaveLength(2);
    removeChart(copy);
    removeChart(spec.id);
    expect(active().charts).toBeUndefined();
    s().undo();
    expect(active().charts).toHaveLength(1);
  });

  it("follows inserted rows and goes when its data is deleted", () => {
    select(1, 1);
    insertChart("bar");
    insertCells("r", 0, 2);
    expect(active().charts![0].range).toEqual({ r0: 2, r1: 5, c0: 0, c1: 2 });
    deleteCells("c", 0, 3);
    expect(active().charts).toBeUndefined();
  });
});

describe("chart config", () => {
  const t = deriveTokens(PALETTES[0].light, "light");
  const data = () => chartData(active(), { r0: 0, r1: 3, c0: 0, c1: 2 });
  const spec: ChartSpec = { id: "c", type: "bar", range: { r0: 0, r1: 3, c0: 0, c1: 2 }, x: 0, y: 0, w: 400, h: 300 };

  it("bars: one dataset per series, theme colours, horizontal option", () => {
    const cfg = chartConfig({ ...spec, horizontal: true, stacked: true }, data(), t, "light", 2);
    expect(cfg.type).toBe("bar");
    expect(cfg.data.datasets).toHaveLength(2);
    expect(cfg.data.datasets[0].backgroundColor).toBe("#1F7378");
    expect((cfg.options as { indexAxis: string }).indexAxis).toBe("y");
  });

  it("pie uses the first series with a colour per slice", () => {
    const cfg = chartConfig({ ...spec, type: "pie", donut: true, colour: "blue" }, data(), t, "dark", 2);
    expect(cfg.type).toBe("doughnut");
    expect(cfg.data.datasets[0].data).toEqual([52000, 50500, 0]);
    expect((cfg.data.datasets[0].backgroundColor as string[])[0]).toBe("#8AB0F5");
  });
});
