import { beforeEach, describe, expect, it } from "vitest";
import { engine } from "../engine/engine";
import { formatNumber, serialToDate, serialToTime, shownDecimals } from "../engine/format";
import { MAX_ROWS } from "./address";
import { changeDecimals, clearFormatting, setBorders, setFill, toggle, toggleMerge, toggleNumberFormat } from "./commands";
import { selectActiveSheet, useWorkbook } from "./store";
import { cleanStyle, expandForMerges } from "./style";

const s = () => useWorkbook.getState();
const cell = (r: number, c: number) => selectActiveSheet(s()).cells[`${r},${c}`];
const selectRange = (r0: number, c0: number, r1: number, c1: number) =>
  s().select({ anchor: { r: r0, c: c0 }, focus: { r: r1, c: c1 } });
const shown = (r: number, c: number) => engine.display(s().activeSheetId, r, c, cell(r, c));

describe("number formats (en-IN)", () => {
  it("groups the Indian way", () => expect(formatNumber(124580.5, { fmt: "number" })).toBe("1,24,580.50"));
  it("formats rupees, including negatives", () => {
    expect(formatNumber(1200, { fmt: "currency" })).toBe("₹1,200.00");
    expect(formatNumber(-1200, { fmt: "currency", dp: 0 })).toBe("-₹1,200");
  });
  it("formats percent with decimals", () => expect(formatNumber(0.125, { fmt: "percent", dp: 1 })).toBe("12.5%"));
  it("formats dates and times", () => {
    expect(serialToDate(46381)).toBe("25/12/2026");
    expect(serialToTime(0.5)).toBe("12:00");
  });
  it("leaves General to the engine", () => expect(formatNumber(5, {})).toBeNull());
  it("counts shown decimals", () => expect(shownDecimals("1,234.567")).toBe(3));
});

describe("cleanStyle", () => {
  it("drops defaults and empties", () => {
    expect(cleanStyle({ b: false, fmt: "general", border: {} })).toBeUndefined();
    expect(cleanStyle({ b: true, border: { t: true, b: false } })).toEqual({ b: true, border: { t: true } });
  });
});

describe("formatting commands", () => {
  beforeEach(() => {
    while (s().past.length) s().undo();
  });

  it("toggles bold across a selection from the active cell, as one undo step", () => {
    s().setCells([
      { r: 0, c: 0, raw: "a" },
      { r: 1, c: 0, raw: "b" },
    ]);
    selectRange(0, 0, 1, 0);
    toggle("b");
    expect(cell(0, 0).style?.b && cell(1, 0).style?.b).toBe(true);
    toggle("b");
    expect(cell(0, 0).style).toBeUndefined();
    s().undo();
    expect(cell(1, 0).style?.b).toBe(true);
  });

  it("formats empty cells, and clearing content keeps the formatting", () => {
    selectRange(2, 2, 2, 2);
    setFill("teal");
    expect(cell(2, 2)).toEqual({ raw: "", style: { fill: "teal" } });
    s().setCells([{ r: 2, c: 2, raw: "x" }]);
    s().setCells([{ r: 2, c: 2, raw: "" }]);
    expect(cell(2, 2)?.style?.fill).toBe("teal");
    clearFormatting();
    expect(cell(2, 2)).toBeUndefined();
  });

  it("applies number formats to values and formulas", () => {
    s().setCells([
      { r: 0, c: 0, raw: "1500" },
      { r: 1, c: 0, raw: "=A1*83.25" },
    ]);
    selectRange(0, 0, 1, 0);
    toggleNumberFormat("currency");
    expect(shown(0, 0).text).toBe("₹1,500.00");
    expect(shown(1, 0).text).toBe("₹1,24,875.00");
    changeDecimals(-1);
    expect(shown(0, 0).text).toBe("₹1,500.0");
  });

  it("more decimals on a General number starts from what is shown", () => {
    s().setCells([{ r: 0, c: 0, raw: "2.5" }]);
    selectRange(0, 0, 0, 0);
    changeDecimals(1);
    expect(shown(0, 0).text).toBe("2.50");
  });

  it("draws an outline border only on the edges", () => {
    selectRange(0, 0, 1, 1);
    setBorders("outline");
    expect(cell(0, 0).style?.border).toEqual({ t: true, l: true });
    expect(cell(1, 1).style?.border).toEqual({ b: true, r: true });
  });

  it("clamps whole-column formatting to the used rows", () => {
    s().setCells([{ r: 4, c: 0, raw: "last" }]);
    selectRange(0, 0, MAX_ROWS - 1, 0);
    toggle("i");
    const styled = Object.entries(selectActiveSheet(s()).cells).filter(([, c]) => c.style?.i);
    expect(styled).toHaveLength(5);
  });

  it("merges keeping only the top-left value, and unmerges", () => {
    s().setCells([
      { r: 0, c: 0, raw: "Title" },
      { r: 0, c: 1, raw: "lost" },
    ]);
    selectRange(0, 0, 0, 2);
    toggleMerge();
    const sheet = selectActiveSheet(s());
    expect(sheet.merges).toEqual([{ r0: 0, c0: 0, r1: 0, c1: 2 }]);
    expect(cell(0, 1)).toBeUndefined();
    expect(cell(0, 0).style?.h).toBe("center");
    expect(expandForMerges({ r0: 0, c0: 1, r1: 1, c1: 1 }, sheet.merges)).toEqual({ r0: 0, c0: 0, r1: 1, c1: 2 });
    selectRange(0, 1, 0, 1);
    toggleMerge();
    expect(selectActiveSheet(s()).merges).toEqual([]);
  });
});
