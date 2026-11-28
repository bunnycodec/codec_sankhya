import { beforeEach, describe, expect, it } from "vitest";
import { selectActiveSheet, useWorkbook, type CellUpdate } from "../model/store";
import { engine, general } from "./engine";
import { callAtCaret, suggest, tokenAtCaret } from "./functions";
import { rewriteFormula } from "./plugins";
import { canInsertRef, findRefs, shiftFormula } from "./refs";

const s = () => useWorkbook.getState();
const sheetId = () => s().activeSheetId;
const set = (cells: Record<string, string>) => {
  const ups: CellUpdate[] = Object.entries(cells).map(([ref, raw]) => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
    return { r: Number(m[2]) - 1, c: m[1].charCodeAt(0) - 65, raw };
  });
  s().setCells(ups);
};
const show = (ref: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  const r = Number(m[2]) - 1;
  const c = m[1].charCodeAt(0) - 65;
  const raw = selectActiveSheet(s()).cells[`${r},${c}`]?.raw ?? "";
  return engine.display(sheetId(), r, c, { raw });
};

describe("refs", () => {
  it("shifts relative refs and keeps $-pinned parts", () => {
    expect(shiftFormula("=A1+$B$2+C$3+$D4", 1, 1)).toBe("=B2+$B$2+D$3+$D5");
    expect(shiftFormula("=SUM(A1:B2)", 2, 0)).toBe("=SUM(A3:B4)");
  });

  it("leaves function names and strings alone", () => {
    expect(shiftFormula('=LOG10(A1)&"A1"', 1, 0)).toBe('=LOG10(A2)&"A1"');
  });

  it("shifts sheet-qualified refs, keeping the sheet", () => {
    expect(shiftFormula("='Sheet 2'!A1*2", 0, 1)).toBe("='Sheet 2'!B1*2");
  });

  it("turns refs pushed off the sheet into #REF!", () => {
    expect(shiftFormula("=A1", -1, 0)).toBe("=#REF!");
  });

  it("finds refs with their spans and sheets", () => {
    const refs = findRefs("=SUM(A1:B3)+'Sheet 2'!C4");
    expect(refs.map((r) => [r.text, r.sheet])).toEqual([
      ["A1:B3", null],
      ["'Sheet 2'!C4", "Sheet 2"],
    ]);
    expect(refs[0].range).toEqual({ r0: 0, c0: 0, r1: 2, c1: 1 });
  });

  it("knows where pointing may insert a reference", () => {
    expect(canInsertRef("=SUM(", 5)).toBe(true);
    expect(canInsertRef("=A1+", 4)).toBe(true);
    expect(canInsertRef("=A1", 3)).toBe(false);
    expect(canInsertRef("hello", 5)).toBe(false);
  });
});

describe("function assist", () => {
  it("suggests by prefix", () => expect(suggest("sum").map((f) => f.name)).toEqual(["SUMIF", "SUMIFS"]));
  it("finds the token being typed", () => expect(tokenAtCaret("=A1+VLO", 7)).toEqual({ token: "VLO", start: 4 }));
  it("stays quiet while typing references", () => {
    expect(tokenAtCaret("=SUM(A1:B", 9)).toBeNull();
    expect(tokenAtCaret("=D8", 3)).toBeNull();
  });
  it("finds the call and argument at the caret", () => {
    const at = callAtCaret("=IF(A1>2, SUM(B1,", 18);
    expect(at?.fn.name).toBe("SUM");
    expect(at?.arg).toBe(1);
  });
});

describe("AVERAGEIFS rewrite", () => {
  it("rewrites to SUMIFS/COUNTIFS", () => {
    expect(rewriteFormula('=AVERAGEIFS(C1:C9,A1:A9,"x")')).toBe('=(SUMIFS(C1:C9,A1:A9,"x")/COUNTIFS(A1:A9,"x"))');
  });
});

describe("general number format", () => {
  it("keeps it tidy", () => {
    expect(general(0.1 + 0.2)).toBe("0.3");
    expect(general(1 / 3)).toBe("0.3333333333");
    expect(general(12)).toBe("12");
    expect(general(1.5e12)).toBe("1.5e+12");
  });
});

describe("engine", () => {
  beforeEach(() => {
    while (s().past.length) s().undo();
  });

  it("evaluates arithmetic and aggregates, recomputing dependants", () => {
    set({ A1: "12", A2: "8", A3: "=SUM(A1:A2)", A4: "=A3*1.5" });
    expect(show("A3").text).toBe("20");
    expect(show("A4").text).toBe("30");
    set({ A1: "2" });
    expect(show("A4").text).toBe("15");
  });

  it("understands Indian-grouped numbers people type", () => {
    set({ A1: "1,24,580", A2: "=A1+20" });
    expect(show("A1").text).toBe("1,24,580");
    expect(show("A2").text).toBe("124600");
  });

  it("handles dates as DD/MM/YYYY and date maths", () => {
    set({ A1: "25/12/2026", A2: "=A1+7", A3: '=DATEDIF(A1,A2,"D")' });
    expect(show("A2").text).toBe("01/01/2027");
    expect(show("A3").text).toBe("7");
  });

  it("shows errors and booleans", () => {
    set({ A1: "=1/0", A2: "=2>1", A3: "=NOSUCHFN(1)" });
    expect(show("A1")).toEqual({ text: "#DIV/0!", kind: "error" });
    expect(show("A2")).toEqual({ text: "TRUE", kind: "bool" });
    expect(show("A3").kind).toBe("error");
  });

  it("runs the lookup, text and conditional functions", () => {
    set({
      A1: "Tea", B1: "40",
      A2: "Coffee", B2: "90",
      A3: "Tea", B3: "60",
      C1: '=XLOOKUP("Coffee",A1:A3,B1:B3)',
      C2: '=SUMIF(A1:A3,"Tea",B1:B3)',
      C3: '=AVERAGEIFS(B1:B3,A1:A3,"Tea")',
      C4: "=CONCAT(A1:A2)",
      C5: '=IFERROR(VLOOKUP("Milk",A1:B3,2,FALSE),"none")',
      C6: '=TEXT(1234.5,"0.00")',
    });
    expect(show("C1").text).toBe("90");
    expect(show("C2").text).toBe("100");
    expect(show("C3").text).toBe("50");
    expect(show("C4").text).toBe("TeaCoffee");
    expect(show("C5").text).toBe("none");
    expect(show("C6").text).toBe("1234.50");
  });

  it("references other sheets and follows undo", () => {
    set({ A1: "5" });
    s().addSheet();
    set({ A1: "='Sheet 1'!A1*10" });
    expect(show("A1").text).toBe("50");
    s().undo(); // undo the cell
    s().undo(); // undo the sheet
    expect(s().workbook.sheets).toHaveLength(1);
  });
});
