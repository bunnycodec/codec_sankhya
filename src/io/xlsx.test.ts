import { beforeAll, describe, expect, it } from "vitest";
import "../engine/engine";
import { newWorkbook, useWorkbook } from "../model/store";
import type { Workbook } from "../model/types";
import { exportXlsx, importXlsx } from "./xlsx";

const s = () => useWorkbook.getState();

let back: Workbook;
let notes: string[];

beforeAll(async () => {
  const wb = newWorkbook("Trip");
  s().load(wb);
  s().setCells(
    [
      ["Item", "Cost", "Date", "Done", "Share"],
      ["Flights", "18500", "10/01/2026", "TRUE", "45%"],
      ["Hotel", "6000", "05/12/2030", "FALSE", "15%"],
      ["Total", "=SUM(B2:B3)", "", "", ""],
      ["00123", "", "", "", ""],
    ]
      .flatMap((row, r) => row.map((raw, c) => ({ r, c, raw })))
      .filter((u) => u.raw),
    "seed",
  );
  s().commit("format", (d) => {
    const sh = d.sheets[0];
    sh.cells["0,0"].style = { b: true, fill: "teal", h: "center", border: { b: true } };
    sh.cells["1,1"].style = { fmt: "currency", dp: 0, color: "coral" };
    sh.cells["4,0"].style = { fmt: "text" };
    sh.colWidths[0] = 160;
    sh.rowHeights[0] = 32;
    sh.merges.push({ r0: 6, c0: 0, r1: 6, c1: 2 });
    sh.cells["6,0"] = { raw: "Merged note", style: { wrap: true, i: true } };
    sh.filter = { range: { r0: 0, r1: 3, c0: 0, c1: 4 }, columns: {}, hidden: [] };
    sh.rules = [
      { id: "a", range: { r0: 1, r1: 3, c0: 1, c1: 1 }, kind: "gt", a: "10000", style: { fill: "coral", color: "coral" } },
      { id: "b", range: { r0: 1, r1: 3, c0: 1, c1: 1 }, kind: "bar", style: { fill: "teal" } },
      { id: "c", range: { r0: 1, r1: 3, c0: 2, c1: 2 }, kind: "overdue", style: { color: "coral", b: true } },
    ];
    sh.validations = [
      { id: "x", range: { r0: 1, r1: 9, c0: 3, c1: 3 }, kind: "checkbox", strict: true },
      { id: "y", range: { r0: 1, r1: 9, c0: 0, c1: 0 }, kind: "list", source: "Flights\nHotel\nTotal", strict: false },
      { id: "z", range: { r0: 1, r1: 9, c0: 1, c1: 1 }, kind: "number", min: "0", max: "50000", whole: true, strict: true },
    ];
    sh.charts = [{ id: "ch", type: "bar", range: { r0: 0, r1: 2, c0: 0, c1: 1 }, x: 0, y: 0, w: 400, h: 300 }];
    d.sheets.push({ id: "s2", name: "Notes & more", colour: "#C9A227", cells: { "0,0": { raw: "='Sheet 1'!B4*2" } }, colWidths: {}, rowHeights: {}, merges: [], gridlines: false });
  });
  const out = await exportXlsx(s().workbook);
  notes = out.notes;
  back = (await importXlsx(out.data, "Trip")).workbook;
}, 20_000);

describe("xlsx round trip", () => {
  it("keeps sheets, names, colours and view settings", () => {
    expect(back.sheets.map((x) => x.name)).toEqual(["Sheet 1", "Notes & more"]);
    expect(back.sheets[1].colour).toBe("#C9A227");
    expect(back.sheets[1].gridlines).toBe(false);
  });

  it("keeps values and formulas", () => {
    const c = back.sheets[0].cells;
    expect(c["0,0"].raw).toBe("Item");
    expect(c["1,1"].raw).toBe("18500");
    expect(c["3,1"].raw).toBe("=SUM(B2:B3)");
    expect(c["1,2"].raw).toBe("10/01/2026");
    expect(c["1,2"].style?.fmt).toBe("date");
    expect(c["1,3"].raw).toBe("TRUE");
    expect(c["4,0"]).toEqual({ raw: "00123", style: { fmt: "text" } });
    expect(back.sheets[1].cells["0,0"].raw).toBe("='Sheet 1'!B4*2");
  });

  it("keeps formatting, sizes and merges", () => {
    const c = back.sheets[0].cells;
    expect(c["0,0"].style).toMatchObject({ b: true, fill: "teal", h: "center", border: { b: true } });
    expect(c["1,1"].style).toMatchObject({ fmt: "currency", dp: 0, color: "coral" });
    expect(c["1,4"].style?.fmt).toBe("percent");
    expect(back.sheets[0].colWidths[0]).toBe(160);
    expect(back.sheets[0].rowHeights[0]).toBe(32);
    expect(back.sheets[0].merges).toEqual([{ r0: 6, c0: 0, r1: 6, c1: 2 }]);
    expect(c["6,0"].style).toMatchObject({ wrap: true, i: true });
  });

  it("keeps the filter, rules and validation", () => {
    const sh = back.sheets[0];
    expect(sh.filter?.range).toEqual({ r0: 0, r1: 3, c0: 0, c1: 4 });
    expect(sh.rules?.map((r) => r.kind)).toEqual(["gt", "bar", "overdue"]);
    expect(sh.rules?.[0]).toMatchObject({ a: "10000", style: { fill: "coral", color: "coral" } });
    const kinds = Object.fromEntries((sh.validations ?? []).map((v) => [v.kind, v]));
    expect(kinds.checkbox.range).toEqual({ r0: 1, r1: 9, c0: 3, c1: 3 });
    expect(kinds.list).toMatchObject({ source: "Flights\nHotel\nTotal", strict: false });
    expect(kinds.number).toMatchObject({ min: "0", max: "50000", whole: true, strict: true });
  });

  it("says charts stay behind", () => {
    expect(notes.join(" ")).toMatch(/1 chart/);
  });
});
