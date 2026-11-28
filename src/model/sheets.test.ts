import { beforeEach, describe, expect, it } from "vitest";
import { engine } from "../engine/engine";
import { adjustForStructure, dropSheetRefs, quoteSheet, renameSheetRefs } from "../engine/refs";
import { MAX_COLS } from "./address";
import {
  addSheet,
  deleteCells,
  deleteSheet,
  duplicateSheet,
  insertCells,
  moveSheet,
  renameSheet,
  setSheetHidden,
  sheetNameError,
} from "./sheets";
import { selectActiveSheet, useWorkbook } from "./store";

const s = () => useWorkbook.getState();
const active = () => selectActiveSheet(s());
const raw = (r: number, c: number) => active().cells[`${r},${c}`]?.raw;
const shown = (r: number, c: number) => engine.display(s().activeSheetId, r, c, active().cells[`${r},${c}`]).text;
const sheetByName = (n: string) => s().workbook.sheets.find((x) => x.name === n)!;

describe("reference rewriting", () => {
  const self = (x: string | null) => x === null;

  it("shifts refs below an inserted row, grows ranges spanning it", () => {
    expect(adjustForStructure("=A1+A5+SUM(A2:A8)", self, "r", 3, 2)).toBe("=A1+A7+SUM(A2:A10)");
  });

  it("deleting rows: refs inside become #REF!, ranges shrink", () => {
    expect(adjustForStructure("=A4+A9+SUM(A2:A8)", self, "r", 3, -2)).toBe("=#REF!+A7+SUM(A2:A6)");
  });

  it("moves $-pinned refs too, as Excel does", () => {
    expect(adjustForStructure("=$C$1", self, "c", 1, 1)).toBe("=$D$1");
  });

  it("only touches the sheet it is told to", () => {
    const other = (x: string | null) => x === "Data";
    expect(adjustForStructure("=A5+Data!A5", other, "r", 0, 1)).toBe("=A5+Data!A6");
  });

  it("renames and drops sheet references, quoting when needed", () => {
    expect(renameSheetRefs("='Sheet 1'!A1+sheet 1!B2", "Sheet 1", "Q4 Plan")).toBe("='Q4 Plan'!A1+sheet 1!B2");
    expect(renameSheetRefs("=Data!A1", "data", "Sales")).toBe("=Sales!A1");
    expect(dropSheetRefs("=Data!A1+B1", "Data")).toBe("=#REF!+B1");
    expect(quoteSheet("Budget")).toBe("Budget");
    expect(quoteSheet("AB12")).toBe("'AB12'");
  });
});

describe("rows & columns", () => {
  beforeEach(() => {
    while (s().past.length) s().undo();
  });

  it("inserting rows moves cells, styles, sizes and merges, and re-points formulas", () => {
    s().setCells([
      { r: 0, c: 0, raw: "10" },
      { r: 1, c: 0, raw: "20", style: { b: true } },
      { r: 2, c: 0, raw: "=SUM(A1:A2)" },
    ]);
    s().setRowHeight(1, 40);
    insertCells("r", 1, 2);
    expect(raw(1, 0)).toBeUndefined();
    expect(raw(3, 0)).toBe("20");
    expect(active().cells["3,0"].style?.b).toBe(true);
    expect(active().rowHeights[3]).toBe(40);
    expect(raw(4, 0)).toBe("=SUM(A1:A4)");
    expect(shown(4, 0)).toBe("30");
    s().undo();
    expect(raw(2, 0)).toBe("=SUM(A1:A2)");
  });

  it("deleting a column shifts left; references into it become #REF!", () => {
    s().setCells([
      { r: 0, c: 0, raw: "1" },
      { r: 0, c: 1, raw: "2" },
      { r: 0, c: 2, raw: "=A1+B1" },
    ]);
    deleteCells("c", 1, 1);
    expect(raw(0, 1)).toBe("=A1+#REF!");
    expect(shown(0, 1)).toBe("#REF!");
  });

  it("formulas on other sheets follow the change", () => {
    s().setCells([{ r: 4, c: 0, raw: "7" }]);
    const first = s().activeSheetId;
    addSheet();
    const firstName = s().workbook.sheets.find((x) => x.id === first)!.name;
    s().setCells([{ r: 0, c: 0, raw: `=${quoteSheet(firstName)}!A5*2` }]);
    const second = s().activeSheetId;
    s().setActiveSheet(first);
    insertCells("r", 0, 3);
    s().setActiveSheet(second);
    expect(raw(0, 0)).toBe(`=${quoteSheet(firstName)}!A8*2`);
    expect(shown(0, 0)).toBe("14");
  });

  it("merges shift with inserted columns", () => {
    s().commit("m", (wb) => {
      wb.sheets[0].merges.push({ r0: 0, c0: 2, r1: 0, c1: 4 });
    });
    insertCells("c", 0, 1);
    expect(active().merges).toEqual([{ r0: 0, c0: 3, r1: 0, c1: 5 }]);
    deleteCells("c", 3, 3);
    expect(active().merges).toEqual([]);
  });

  it("drops cells pushed past the last column", () => {
    s().setCells([{ r: 0, c: MAX_COLS - 1, raw: "edge" }]);
    insertCells("c", 0, 1);
    expect(Object.values(active().cells).some((c) => c.raw === "edge")).toBe(false);
  });
});

describe("sheets", () => {
  beforeEach(() => {
    while (s().past.length) s().undo();
  });

  it("validates names like Excel", () => {
    const wb = s().workbook;
    expect(sheetNameError("", wb)).toMatch(/empty/);
    expect(sheetNameError("a/b", wb)).toMatch(/contain/);
    expect(sheetNameError(wb.sheets[0].name.toUpperCase(), wb)).toMatch(/already/);
    expect(sheetNameError("Budget", wb)).toBeNull();
  });

  it("rename rewrites formulas everywhere and keeps results", () => {
    s().setCells([{ r: 0, c: 0, raw: "5" }]);
    const first = s().activeSheetId;
    const firstName = active().name;
    addSheet();
    s().setCells([{ r: 0, c: 0, raw: `=${quoteSheet(firstName)}!A1+1` }]);
    expect(renameSheet(first, "Inputs")).toBeNull();
    expect(raw(0, 0)).toBe("=Inputs!A1+1");
    expect(shown(0, 0)).toBe("6");
    expect(renameSheet(first, active().name)).toMatch(/already/);
  });

  it("delete turns references into #REF!, switches tab, and undoes cleanly", () => {
    const first = s().activeSheetId;
    addSheet();
    const second = s().activeSheetId;
    const secondName = active().name;
    s().setActiveSheet(first);
    s().setCells([{ r: 0, c: 0, raw: `=${quoteSheet(secondName)}!A1` }]);
    expect(deleteSheet(second)).toBeNull();
    expect(s().workbook.sheets).toHaveLength(1);
    expect(raw(0, 0)).toBe("=#REF!");
    s().undo();
    expect(raw(0, 0)).toBe(`=${quoteSheet(secondName)}!A1`);
    expect(s().workbook.sheets).toHaveLength(2);
    s().redo();
    expect(s().workbook.sheets.some((x) => x.id === s().activeSheetId)).toBe(true);
  });

  it("refuses to delete or hide the last visible sheet", () => {
    expect(deleteSheet(s().activeSheetId)).toMatch(/at least one/);
    expect(setSheetHidden(s().activeSheetId, true)).toMatch(/at least one/);
  });

  it("duplicates with a unique name, hides, unhides and reorders", () => {
    s().setCells([{ r: 0, c: 0, raw: "x" }]);
    const first = s().activeSheetId;
    duplicateSheet(first);
    const copy = active();
    expect(copy.name).toMatch(/\(2\)$/);
    expect(copy.cells["0,0"].raw).toBe("x");
    expect(setSheetHidden(copy.id, true)).toBeNull();
    expect(s().activeSheetId).toBe(first);
    setSheetHidden(copy.id, false);
    expect(s().activeSheetId).toBe(copy.id);
    moveSheet(copy.id, 0);
    expect(s().workbook.sheets[0].id).toBe(copy.id);
    void sheetByName;
  });
});
