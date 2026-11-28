import { beforeEach, describe, expect, it } from "vitest";
import { engine } from "../engine/engine";
import { inputNumber, parseDate, todaySerial } from "../engine/format";
import { rewriteFormula } from "../engine/plugins";
import { Axis } from "../grid/axis";
import { cfEvaluator } from "./cf";
import { compareValues, currentRegion, filterValues, setColumnFilter, sortBy, toggleFilter } from "./data";
import { adjustRange, parseRange, rangeText } from "./ranges";
import { deleteCells, insertCells } from "./sheets";
import { newWorkbook, selectActiveSheet, useWorkbook } from "./store";
import type { CfRule } from "./types";
import { addValidation, checkValue, guardEntry, listItems, toggleCheckboxes } from "./validation";

const s = () => useWorkbook.getState();
const active = () => selectActiveSheet(s());
const raw = (r: number, c: number) => active().cells[`${r},${c}`]?.raw;
const col = (c: number, r0: number, r1: number) => Array.from({ length: r1 - r0 + 1 }, (_, i) => raw(r0 + i, c) ?? "");
const select = (r: number, c: number, r1 = r, c1 = c) => s().select({ anchor: { r, c }, focus: { r: r1, c: c1 } });

function seed(rows: string[][]) {
  s().load(newWorkbook("Test"));
  s().setCells(rows.flatMap((row, r) => row.map((v, c) => ({ r, c, raw: v }))).filter((u) => u.raw !== ""), "seed");
}

const TABLE = [
  ["Item", "Amount", "Status"],
  ["Rent", "25000", "Paid"],
  ["Food", "8000", "Due"],
  ["Bills", "3500", "Paid"],
  ["Fuel", "", "Due"],
  ["Gym", "1500", "Paid"],
];

beforeEach(() => seed(TABLE));

describe("ranges", () => {
  it("parses and prints typed ranges", () => {
    expect(parseRange("b2:d40")).toEqual({ r0: 1, c0: 1, r1: 39, c1: 3 });
    expect(rangeText(parseRange("B:C")!)).toBe("B:C");
    expect(rangeText(parseRange("3:5")!)).toBe("3:5");
    expect(parseRange("Sheet1!A1")).toBeNull();
    expect(parseRange("hello")).toBeNull();
  });

  it("follows inserts and deletes", () => {
    const r = { r0: 2, r1: 5, c0: 0, c1: 0 };
    expect(adjustRange(r, "r", 0, 2)).toEqual({ r0: 4, r1: 7, c0: 0, c1: 0 });
    expect(adjustRange(r, "r", 3, 1)).toEqual({ r0: 2, r1: 6, c0: 0, c1: 0 });
    expect(adjustRange(r, "r", 2, -4)).toBeNull();
    expect(adjustRange(r, "r", 1, -2)).toEqual({ r0: 1, r1: 3, c0: 0, c1: 0 });
  });
});

describe("sorting", () => {
  it("orders numbers, then text; blanks always last", () => {
    const vals = [5, "b", null, 2, "A", true];
    expect([...vals].sort((a, b) => compareValues(a, b, "asc"))).toEqual([2, 5, "A", "b", true, null]);
    expect([...vals].sort((a, b) => compareValues(a, b, "desc"))).toEqual([true, "b", "A", 5, 2, null]);
  });

  it("finds the table around a cell", () => {
    expect(currentRegion(active(), { r: 3, c: 1 })).toEqual({ r0: 0, r1: 5, c0: 0, c1: 2 });
  });

  it("sorts the table by the active column, keeping the header", () => {
    select(2, 1);
    expect(sortBy("asc")).toBeNull();
    expect(col(0, 0, 5)).toEqual(["Item", "Gym", "Bills", "Food", "Rent", "Fuel"]);
    expect(col(2, 1, 5)).toEqual(["Paid", "Paid", "Due", "Paid", "Due"]);
    select(1, 0);
    sortBy("desc");
    expect(col(0, 1, 5)).toEqual(["Rent", "Gym", "Fuel", "Food", "Bills"]);
  });

  it("re-points formulas that move with their row, and undoes in one step", () => {
    s().setCells([{ r: 1, c: 3, raw: "=B2*2" }, { r: 5, c: 3, raw: "=B6*2" }]);
    select(1, 1);
    sortBy("asc");
    // Gym (1500) is first now; its formula moved with it.
    expect(raw(1, 0)).toBe("Gym");
    expect(raw(1, 3)).toBe("=B2*2");
    expect(engine.value(active().id, 1, 3)).toBe(3000);
    s().undo();
    expect(col(0, 0, 5)).toEqual(TABLE.map((r) => r[0]));
  });

  it("refuses ranges with merged cells", () => {
    s().commit("merge", (wb) => void wb.sheets[0].merges.push({ r0: 2, r1: 3, c0: 0, c1: 0 }));
    select(1, 1);
    expect(sortBy("asc")).toMatch(/merged/);
  });
});

describe("filter", () => {
  it("adds a filter on the table and hides unticked values", () => {
    select(2, 2);
    expect(toggleFilter()).toBeNull();
    expect(active().filter!.range).toEqual({ r0: 0, r1: 5, c0: 0, c1: 2 });
    expect(filterValues(active().id, active(), 2)).toEqual([
      { value: "Due", count: 2 },
      { value: "Paid", count: 3 },
    ]);
    setColumnFilter(2, ["Paid"]);
    expect(active().filter!.hidden).toEqual([1, 3, 5]);
    // Blanks are a value too.
    setColumnFilter(1, [""]);
    expect(active().filter!.hidden).toEqual([1, 3, 4, 5]);
    setColumnFilter(2, []);
    expect(active().filter!.hidden).toEqual([4]);
  });

  it("includes rows added below, and sorts within the table", () => {
    select(0, 0);
    toggleFilter();
    s().setCells([{ r: 6, c: 0, raw: "Books" }, { r: 6, c: 1, raw: "900" }, { r: 6, c: 2, raw: "Due" }]);
    setColumnFilter(2, ["Paid"]);
    expect(active().filter!.hidden).toEqual([1, 3, 5]);
    sortBy("asc", 1);
    expect(col(0, 1, 6)).toEqual(["Books", "Gym", "Bills", "Food", "Rent", "Fuel"]);
    // Hidden rows follow the sorted rows.
    expect(active().filter!.hidden).toEqual([2, 3, 5]);
    expect(active().filter!.sort).toEqual({ c: 1, dir: "asc" });
  });

  it("moves with inserted rows and columns; removed with its header", () => {
    select(0, 0);
    toggleFilter();
    setColumnFilter(2, ["Paid"]);
    insertCells("r", 0, 1);
    expect(active().filter!.range.r0).toBe(1);
    expect(active().filter!.hidden).toEqual([2, 4, 6]);
    insertCells("c", 0, 1);
    expect(Object.keys(active().filter!.columns)).toEqual(["3"]);
    deleteCells("r", 1, 1);
    expect(active().filter).toBeUndefined();
  });

  it("toggles off, and needs a table to start", () => {
    select(0, 0);
    toggleFilter();
    toggleFilter();
    expect(active().filter).toBeUndefined();
    select(20, 8);
    expect(toggleFilter()).toMatch(/header/);
  });
});

describe("axis with hidden rows", () => {
  it("skips zero-size rows in hit-testing", () => {
    const a = new Axis(100, 24, { 3: 0, 4: 0 });
    expect(a.start(5)).toBe(72);
    expect(a.indexAt(73)).toBe(5);
    expect(a.indexAt(71)).toBe(2);
    expect(a.hidden(3)).toBe(true);
    const many: Record<number, number> = {};
    for (let i = 0; i < 5000; i++) many[i * 2] = 0;
    const b = new Axis(10_000, 24, many);
    expect(b.start(10_000)).toBe(5000 * 24);
    expect(b.indexAt(24 * 10 + 1)).toBe(21);
  });
});

describe("conditional formatting", () => {
  const rule = (r: Partial<CfRule>): CfRule => ({ id: "x", range: { r0: 1, r1: 5, c0: 1, c1: 1 }, kind: "gt", style: { fill: "green" }, ...r });
  const look = (rules: CfRule[], r: number, c: number) => {
    s().commit("rules", (wb) => void (wb.sheets[0].rules = rules));
    return cfEvaluator(active())?.(r, c) ?? null;
  };

  it("compares values", () => {
    expect(look([rule({ a: "5000" })], 1, 1)).toEqual({ fill: "green" });
    expect(look([rule({ a: "5000" })], 3, 1)).toBeNull();
    expect(look([rule({ kind: "between", a: "1000", b: "4000" })], 3, 1)).toEqual({ fill: "green" });
    expect(look([rule({ kind: "lt", a: "₹2,000" })], 5, 1)).toEqual({ fill: "green" });
    expect(look([rule({ kind: "eq", a: "paid", range: { r0: 1, r1: 5, c0: 2, c1: 2 } })], 1, 2)).toEqual({ fill: "green" });
    expect(look([rule({ kind: "contains", a: "ue", range: { r0: 1, r1: 5, c0: 2, c1: 2 } })], 2, 2)).toEqual({ fill: "green" });
  });

  it("first matching rule wins per property", () => {
    const l = look([rule({ a: "1000", style: { fill: "coral" } }), rule({ a: "0", style: { fill: "green", b: true } })], 1, 1);
    expect(l).toEqual({ fill: "coral", b: true });
  });

  it("handles blanks, duplicates and dates", () => {
    expect(look([rule({ kind: "blank" })], 4, 1)).toEqual({ fill: "green" });
    expect(look([rule({ kind: "duplicate", range: { r0: 1, r1: 5, c0: 2, c1: 2 } })], 1, 2)).toEqual({ fill: "green" });
    s().setCells([{ r: 1, c: 1, raw: "01/01/2020" }, { r: 2, c: 1, raw: "01/01/2099" }]);
    expect(look([rule({ kind: "overdue" })], 1, 1)).toEqual({ fill: "green" });
    expect(look([rule({ kind: "overdue" })], 2, 1)).toBeNull();
  });

  it("scales bars to the range", () => {
    const l = look([rule({ kind: "bar", style: { fill: "teal" } })], 3, 1);
    expect(l?.bar?.ratio).toBeCloseTo(3500 / 25000);
    expect(look([rule({ kind: "scale" })], 1, 1)?.scale?.ratio).toBe(1);
  });

  it("rules follow deleted rows, and vanish with them", () => {
    look([rule({ a: "1" })], 1, 1);
    deleteCells("r", 0, 1);
    expect(active().rules![0].range).toEqual({ r0: 0, r1: 4, c0: 1, c1: 1 });
    deleteCells("c", 1, 1);
    expect(active().rules).toBeUndefined();
  });
});

describe("validation", () => {
  it("dropdown lists accept items (normalising case) and refuse others", () => {
    const v = addValidation({ range: { r0: 1, r1: 9, c0: 2, c1: 2 }, kind: "list", source: "Paid\nDue\nLate", strict: true });
    expect(listItems(s().workbook, active(), v)).toEqual(["Paid", "Due", "Late"]);
    expect(checkValue(s().workbook, active(), v, "late")).toEqual({ ok: true, raw: "Late" });
    expect(checkValue(s().workbook, active(), v, "Soon").ok).toBe(false);
    expect(guardEntry(active().id, { r: 2, c: 2 }, "Soon").ok).toBe(false);
    expect(guardEntry(active().id, { r: 0, c: 2 }, "Soon").ok).toBe(true); // header is outside the rule
  });

  it("strict typed entries are refused; lenient ones pass", () => {
    addValidation({ range: { r0: 1, r1: 9, c0: 1, c1: 1 }, kind: "number", min: "0", max: "50000", strict: true });
    s().startEdit({ pos: { r: 1, c: 1 }, value: "-5", mode: "enter", source: "cell" });
    expect(s().commitEdit()).toBeNull();
    expect(s().editing).not.toBeNull();
    s().cancelEdit();
    expect(raw(1, 1)).toBe("25000");
  });

  it("lists can come from cells", () => {
    s().setCells([{ r: 0, c: 7, raw: "Paid" }, { r: 1, c: 7, raw: "Due" }, { r: 2, c: 7, raw: "paid" }]);
    const v = addValidation({ range: { r0: 1, r1: 9, c0: 2, c1: 2 }, kind: "list", source: "=H1:H5", strict: true });
    expect(listItems(s().workbook, active(), v)).toEqual(["Paid", "Due"]);
  });

  it("number, date and length limits", () => {
    const wb = s().workbook;
    const n = { id: "n", range: { r0: 0, r1: 0, c0: 0, c1: 0 }, kind: "number" as const, min: "1", max: "10", whole: true, strict: true };
    expect(checkValue(wb, active(), n, "5").ok).toBe(true);
    expect(checkValue(wb, active(), n, "5.5").ok).toBe(false);
    expect(checkValue(wb, active(), n, "11").ok).toBe(false);
    const d = { ...n, kind: "date" as const, min: "01/01/2026", max: "31/12/2026" };
    expect(checkValue(wb, active(), d, "15/08/2026").ok).toBe(true);
    expect(checkValue(wb, active(), d, "15/08/2027").ok).toBe(false);
    expect(checkValue(wb, active(), d, "31/02/2026").ok).toBe(false);
    const l = { ...n, kind: "length" as const, min: undefined, max: "3" };
    expect(checkValue(wb, active(), l, "abcd").ok).toBe(false);
  });

  it("checkboxes toggle TRUE/FALSE and count with COUNTIF", () => {
    addValidation({ range: { r0: 1, r1: 5, c0: 3, c1: 3 }, kind: "checkbox", strict: true });
    expect(toggleCheckboxes({ r0: 1, r1: 2, c0: 3, c1: 3 })).toBe(true);
    expect([raw(1, 3), raw(2, 3)]).toEqual(["TRUE", "TRUE"]);
    toggleCheckboxes({ r0: 1, r1: 1, c0: 3, c1: 3 });
    expect(raw(1, 3)).toBe("FALSE");
    s().setCells([{ r: 7, c: 3, raw: "=COUNTIF(D2:D6,TRUE)" }]);
    expect(engine.value(active().id, 7, 3)).toBe(1);
    expect(toggleCheckboxes({ r0: 1, r1: 1, c0: 0, c1: 0 })).toBe(false);
  });
});

describe("inputs", () => {
  it("parses rule inputs", () => {
    expect(inputNumber("₹1,500")).toBe(1500);
    expect(inputNumber("12%")).toBeCloseTo(0.12);
    expect(inputNumber("25/12/2026")).toBe(parseDate("25/12/2026"));
    expect(inputNumber("Paid")).toBeNull();
    expect(todaySerial(new Date(2026, 0, 1))).toBe(46023);
  });

  it("bare TRUE/FALSE work in formulas", () => {
    expect(rewriteFormula('=IF(A1=TRUE,"TRUE",FALSE)')).toBe('=IF(A1=TRUE(),"TRUE",FALSE())');
    expect(rewriteFormula("=TRUE()")).toBe("=TRUE()");
  });
});
