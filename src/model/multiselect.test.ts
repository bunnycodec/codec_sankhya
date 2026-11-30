import { beforeEach, describe, expect, it } from "vitest";
import { MAX_COLS } from "./address";
import { setFill, toggle } from "./commands";
import { pasteFormatting, startPainting } from "./paintFormat";
import { deleteBlocks } from "./sheets";
import { newWorkbook, selectActiveSheet, selectSelection, selectionRanges, useWorkbook } from "./store";

const s = () => useWorkbook.getState();
const active = () => selectActiveSheet(s());
const cell = (r: number, c: number) => active().cells[`${r},${c}`];
const rows = (a: number, b: number) => ({ r0: a, r1: b, c0: 0, c1: MAX_COLS - 1 });

/** Rows 1–10 hold "1" … "10" in column A. */
beforeEach(() => {
  s().load(newWorkbook());
  s().setCells(Array.from({ length: 10 }, (_, r) => ({ r, c: 0, raw: String(r + 1) })));
});

describe("selecting several blocks (⌘-click)", () => {
  it("keeps every block in the selection", () => {
    s().select({ anchor: { r: 7, c: 0 }, focus: { r: 9, c: 0 }, more: [{ r0: 0, r1: 4, c0: 0, c1: 0 }] });
    expect(selectionRanges(selectSelection(s()))).toEqual([
      { r0: 0, r1: 4, c0: 0, c1: 0 },
      { r0: 7, r1: 9, c0: 0, c1: 0 },
    ]);
  });

  it("a plain selection drops the extra blocks", () => {
    s().select({ anchor: { r: 7, c: 0 }, focus: { r: 9, c: 0 }, more: [{ r0: 0, r1: 4, c0: 0, c1: 0 }] });
    s().select({ anchor: { r: 2, c: 0 }, focus: { r: 2, c: 0 } });
    expect(selectSelection(s()).more).toBeUndefined();
  });

  it("formats every block, skipping the gap, in one undo step", () => {
    s().select({ anchor: { r: 7, c: 0 }, focus: { r: 9, c: 0 }, more: [{ r0: 0, r1: 4, c0: 0, c1: 0 }] });
    toggle("b");
    setFill("rose");
    for (const r of [0, 1, 2, 3, 4, 7, 8, 9]) expect(cell(r, 0).style).toEqual({ b: true, fill: "rose" });
    for (const r of [5, 6]) expect(cell(r, 0).style).toBeUndefined();
    s().undo();
    expect(cell(0, 0).style).toEqual({ b: true });
    expect(cell(9, 0).style).toEqual({ b: true });
  });

  it("pastes copied formatting into every block", () => {
    s().setCells([{ r: 0, c: 3, raw: "", style: { i: true, color: "teal" } }]);
    s().select({ anchor: { r: 0, c: 3 }, focus: { r: 0, c: 3 } });
    startPainting();
    s().select({ anchor: { r: 8, c: 0 }, focus: { r: 8, c: 0 }, more: [{ r0: 1, r1: 1, c0: 0, c1: 0 }] });
    pasteFormatting();
    expect(cell(1, 0)).toEqual({ raw: "2", style: { i: true, color: "teal" } });
    expect(cell(8, 0)).toEqual({ raw: "9", style: { i: true, color: "teal" } });
    expect(cell(2, 0).style).toBeUndefined();
  });

  it("deletes the rows of every block at once, and undoes in one step", () => {
    deleteBlocks("r", [rows(1, 2), rows(5, 5), rows(8, 8)]); // rows 2–3, 6 and 9
    expect(Array.from({ length: 6 }, (_, r) => cell(r, 0)?.raw)).toEqual(["1", "4", "5", "7", "8", "10"]);
    expect(cell(6, 0)).toBeUndefined();
    s().undo();
    expect(Array.from({ length: 10 }, (_, r) => cell(r, 0)?.raw)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  });

  it("joins overlapping blocks before deleting", () => {
    deleteBlocks("r", [rows(1, 3), rows(2, 4)]);
    expect(Array.from({ length: 6 }, (_, r) => cell(r, 0)?.raw)).toEqual(["1", "6", "7", "8", "9", "10"]);
  });
});
