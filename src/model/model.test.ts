import { beforeEach, describe, expect, it } from "vitest";
import { Axis } from "../grid/axis";
import { a1, colIndex, colName, parseNumber, rangeA1, rangeOf } from "./address";
import { fillSeries } from "./fill";
import { edgeJump } from "./nav";
import { selectActiveSheet, useWorkbook } from "./store";
import { parseTSV, toTSV } from "./tsv";

describe("address", () => {
  it("converts column names both ways", () => {
    expect([0, 25, 26, 51, 701].map(colName)).toEqual(["A", "Z", "AA", "AZ", "ZZ"]);
    for (const c of [0, 25, 26, 300, 701]) expect(colIndex(colName(c))).toBe(c);
  });

  it("formats A1 refs and ranges", () => {
    expect(a1({ r: 0, c: 0 })).toBe("A1");
    expect(rangeA1(rangeOf({ r: 4, c: 2 }, { r: 0, c: 0 }))).toBe("A1:C5");
    expect(rangeA1(rangeOf({ r: 2, c: 1 }, { r: 2, c: 1 }))).toBe("B3");
  });

  it("parses numbers people type, including Indian grouping", () => {
    expect(parseNumber("1,24,580.50")).toBe(124580.5);
    expect(parseNumber("-3")).toBe(-3);
    expect(parseNumber(".5")).toBe(0.5);
    expect(parseNumber("12abc")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });
});

describe("Axis", () => {
  const axis = new Axis(100, 24, { 2: 40, 5: 10 });

  it("positions items with overrides", () => {
    expect(axis.start(0)).toBe(0);
    expect(axis.start(2)).toBe(48);
    expect(axis.start(3)).toBe(88);
    expect(axis.start(6)).toBe(88 + 24 + 24 + 10);
  });

  it("hit-tests pixels back to indices", () => {
    expect(axis.indexAt(0)).toBe(0);
    expect(axis.indexAt(47)).toBe(1);
    expect(axis.indexAt(48)).toBe(2);
    expect(axis.indexAt(87)).toBe(2);
    expect(axis.indexAt(88)).toBe(3);
    expect(axis.indexAt(1e9)).toBe(99);
  });
});

describe("fillSeries", () => {
  it("counts up from a single number", () => expect(fillSeries(["1"], 3)).toEqual(["2", "3", "4"]));
  it("copies instead with ⌥", () => {
    expect(fillSeries(["5"], 3, true)).toEqual(["5", "5", "5"]);
    expect(fillSeries(["1", "2"], 3, true)).toEqual(["1", "2", "1"]);
    expect(fillSeries(["Item 1"], 2, true)).toEqual(["Item 1", "Item 1"]);
  });
  it("continues a step", () => expect(fillSeries(["10", "20"], 2)).toEqual(["30", "40"]));
  it("keeps ₹, $ and %", () => {
    expect(fillSeries(["₹100", "₹200"], 2)).toEqual(["₹300", "₹400"]);
    expect(fillSeries(["$5"], 2)).toEqual(["$6", "$7"]);
    expect(fillSeries(["10%", "20%"], 1)).toEqual(["30%"]);
    expect(fillSeries(["₹100", "200"], 2)).toEqual(["₹100", "200"]);
  });
  it("steps dates by day, across months and years", () => {
    expect(fillSeries(["30/12/2026"], 3)).toEqual(["31/12/2026", "01/01/2027", "02/01/2027"]);
    expect(fillSeries(["01/03/2026", "08/03/2026"], 2)).toEqual(["15/03/2026", "22/03/2026"]);
    expect(fillSeries(["28/02/2028"], 2)).toEqual(["29/02/2028", "01/03/2028"]);
  });
  it("continues an even numeric series", () => expect(fillSeries(["1", "2"], 3)).toEqual(["3", "4", "5"]));
  it("keeps decimals", () => expect(fillSeries(["0.5", "1.0"], 2)).toEqual(["1.5", "2.0"]));
  it("counts down when reversed", () => expect(fillSeries(["2", "1"], 2)).toEqual(["0", "-1"]));
  it("increments trailing digits in text", () => expect(fillSeries(["Item 09"], 2)).toEqual(["Item 10", "Item 11"]));
  it("repeats text patterns", () => expect(fillSeries(["a", "b"], 3)).toEqual(["a", "b", "a"]));
  it("repeats uneven numbers", () => expect(fillSeries(["1", "5", "6"], 2)).toEqual(["1", "5"]));
});

describe("TSV", () => {
  it("round-trips awkward fields", () => {
    const rows = [
      ["plain", "tab\there", 'quote "x"'],
      ["multi\nline", "", "₹1,200"],
    ];
    expect(parseTSV(toTSV(rows))).toEqual(rows);
  });

  it("ignores Excel's trailing newline", () => {
    expect(parseTSV("a\tb\n1\t2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("edgeJump (⌘+arrow)", () => {
  const filled = new Set(["0,0", "1,0", "2,0", "6,0"]);
  const has = (r: number, c: number) => filled.has(`${r},${c}`);

  it("runs to the end of a data block", () => expect(edgeJump({ r: 0, c: 0 }, "down", has)).toEqual({ r: 2, c: 0 }));
  it("jumps the gap to the next block", () => expect(edgeJump({ r: 2, c: 0 }, "down", has)).toEqual({ r: 6, c: 0 }));
  it("stops at the sheet edge", () => expect(edgeJump({ r: 6, c: 0 }, "down", has)).toEqual({ r: 9999, c: 0 }));
  it("stops at row 1 going up", () => expect(edgeJump({ r: 0, c: 3 }, "up", has)).toEqual({ r: 0, c: 3 }));
});

describe("store history", () => {
  beforeEach(() => {
    const s = useWorkbook.getState();
    while (useWorkbook.getState().past.length) s.undo();
  });

  it("undoes and redoes a multi-cell edit as one step", () => {
    const s = useWorkbook.getState();
    s.setCells([
      { r: 0, c: 0, raw: "1" },
      { r: 1, c: 0, raw: "2" },
    ]);
    expect(Object.keys(selectActiveSheet(useWorkbook.getState()).cells)).toHaveLength(2);
    s.undo();
    expect(Object.keys(selectActiveSheet(useWorkbook.getState()).cells)).toHaveLength(0);
    s.redo();
    expect(selectActiveSheet(useWorkbook.getState()).cells["1,0"].raw).toBe("2");
  });

  it("clears a cell when written empty, and skips no-op commits", () => {
    const s = useWorkbook.getState();
    s.setCells([{ r: 3, c: 3, raw: "x" }]);
    const depth = useWorkbook.getState().past.length;
    s.setCells([{ r: 3, c: 3, raw: "x" }]);
    expect(useWorkbook.getState().past.length).toBe(depth);
    s.setCells([{ r: 3, c: 3, raw: "" }]);
    expect(selectActiveSheet(useWorkbook.getState()).cells["3,3"]).toBeUndefined();
  });
});
