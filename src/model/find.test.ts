import { beforeEach, describe, expect, it } from "vitest";
import "../engine/engine";
import { getCommands, searchCommands } from "../ui/commands";
import { findAll, replaceAll, replaceOne, replaceText, type FindOptions } from "./find";
import { newWorkbook, useWorkbook } from "./store";

const s = () => useWorkbook.getState();
const opts = (o: Partial<FindOptions>): FindOptions => ({ query: "", matchCase: false, wholeCell: false, allSheets: true, ...o });
const raw = (sheet: number, k: string) => s().workbook.sheets[sheet].cells[k]?.raw;

beforeEach(() => {
  s().load(newWorkbook("F"));
  s().setCells([
    { r: 0, c: 0, raw: "Rent" },
    { r: 1, c: 0, raw: "rent deposit" },
    { r: 2, c: 0, raw: "Food" },
    { r: 0, c: 1, raw: "1500" },
    { r: 1, c: 1, raw: "=B1*2" },
  ]);
  s().commit("sheet2", (wb) => {
    wb.sheets.push({ id: "two", name: "Two", colour: "#000", cells: { "3,2": { raw: "Rent again" } }, colWidths: {}, rowHeights: {}, merges: [] });
    wb.sheets.push({ id: "hid", name: "Hidden", colour: "#000", cells: { "0,0": { raw: "Rent" } }, colWidths: {}, rowHeights: {}, merges: [], hidden: true });
  });
});

describe("find", () => {
  it("finds across visible sheets in reading order, ignoring case by default", () => {
    const m = findAll(s().workbook, s().activeSheetId, opts({ query: "rent" }));
    expect(m.map((x) => `${x.sheetId === "two" ? "Two" : "S1"}!${x.r},${x.c}`)).toEqual(["S1!0,0", "S1!1,0", "Two!3,2"]);
  });

  it("respects match case, whole cell and this-sheet-only", () => {
    expect(findAll(s().workbook, s().activeSheetId, opts({ query: "rent", matchCase: true }))).toHaveLength(1);
    expect(findAll(s().workbook, s().activeSheetId, opts({ query: "rent", wholeCell: true }))).toHaveLength(1);
    expect(findAll(s().workbook, s().activeSheetId, opts({ query: "rent", allSheets: false }))).toHaveLength(2);
  });

  it("matches what cells show and what was typed", () => {
    expect(findAll(s().workbook, s().activeSheetId, opts({ query: "3000" }))).toHaveLength(1); // =B1*2 shows 3000
    expect(findAll(s().workbook, s().activeSheetId, opts({ query: "B1*" }))).toHaveLength(1);
  });
});

describe("replace", () => {
  it("replaces text, keeping the rest", () => {
    expect(replaceText("rent deposit", opts({ query: "RENT" }), "Lease")).toBe("Lease deposit");
    expect(replaceText("a$b$", opts({ query: "$" }), "₹")).toBe("a₹b₹");
    expect(replaceText("Rent", opts({ query: "rent", wholeCell: true }), "X")).toBe("X");
  });

  it("one cell, or everywhere in one undo step", () => {
    const o = opts({ query: "rent" });
    const [first] = findAll(s().workbook, s().activeSheetId, o);
    expect(replaceOne(first, o, "Lease")).toBe(true);
    expect(raw(0, "0,0")).toBe("Lease");
    expect(replaceAll(o, "Lease")).toBe(2);
    expect([raw(0, "1,0"), raw(1, "3,2"), raw(2, "0,0")]).toEqual(["Lease deposit", "Lease again", "Rent"]);
    s().undo();
    expect([raw(0, "1,0"), raw(1, "3,2")]).toEqual(["rent deposit", "Rent again"]);
  });

  it("edits formulas, not their results", () => {
    expect(replaceAll(opts({ query: "*2" }), "*3")).toBe(1);
    expect(raw(0, "1,1")).toBe("=B1*3");
  });
});

describe("command palette", () => {
  const list = () => getCommands({ setMode: () => undefined });

  it("lists commands with unique ids", () => {
    const ids = list().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("export");
  });

  it("searches labels and extra words", () => {
    expect(searchCommands(list(), "excel")[0].id).toBe("export");
    expect(searchCommands(list(), "pdf")[0].id).toBe("print");
    expect(searchCommands(list(), "go two")[0].label).toBe("Go to “Two”");
    expect(searchCommands(list(), "zzzz")).toHaveLength(0);
  });
});
