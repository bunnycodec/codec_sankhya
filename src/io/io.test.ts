import { beforeEach, describe, expect, it } from "vitest";
import { selectActiveSheet, useWorkbook } from "../model/store";
import { decode, encode, FileFormatError } from "./format";
import {
  closeWorkbook,
  createWorkbook,
  flush,
  listVersions,
  openWorkbook,
  renameWorkbook,
  restoreVersion,
  saveVersion,
  sendSheet,
  trashWorkbook,
  useSession,
  workbookNameError,
} from "./session";
import { resetBrowserStore, storage } from "./storage";
import { gzipSync, strToU8 } from "fflate";

const wb = () => useWorkbook.getState();
const cell = (r: number, c: number) => selectActiveSheet(wb()).cells[`${r},${c}`]?.raw;

describe(".Sankhya format", () => {
  it("round-trips a workbook", () => {
    const w = { id: "w1", name: "T", sheets: [{ id: "s1", name: "Sheet 1", colour: "#000", cells: { "0,0": { raw: "=1+1", style: { b: true } } }, colWidths: { 0: 140 }, rowHeights: {}, merges: [] }] };
    const back = decode(encode({ workbook: w, activeSheetId: "s1" }));
    expect(back.workbook).toEqual(w);
    expect(back.format).toBe("sankhya");
  });

  it("rejects files that aren't Sankhya workbooks", () => {
    expect(() => decode(new Uint8Array([1, 2, 3]))).toThrow(FileFormatError);
    expect(() => decode(gzipSync(strToU8(JSON.stringify({ format: "other" }))))).toThrow(/isn't a Sankhya/);
    expect(() => decode(gzipSync(strToU8(JSON.stringify({ format: "sankhya", version: 99, workbook: { sheets: [{}] } }))))).toThrow(/newer/);
  });

  it("fills in fields older files lack", () => {
    const f = decode(gzipSync(strToU8(JSON.stringify({ format: "sankhya", version: 1, workbook: { id: "x", name: "x", sheets: [{ id: "s", name: "S", colour: "#000" }] } }))));
    expect(f.workbook.sheets[0].merges).toEqual([]);
  });
});

describe("session", () => {
  beforeEach(async () => {
    resetBrowserStore();
    useSession.setState({ screen: "home", file: null, status: "saved" });
  });

  it("validates workbook names", () => {
    expect(workbookNameError("a/b", [])).toMatch(/can't contain/);
    expect(workbookNameError("Budget", ["budget"])).toMatch(/already/);
    expect(workbookNameError("Budget", ["Budget"], "Budget")).toBeNull();
  });

  it("creates, autosaves and reopens a workbook", async () => {
    const name = await createWorkbook();
    expect(name).toBe("Untitled workbook");
    wb().setCells([{ r: 0, c: 0, raw: "Hello" }]);
    expect(useSession.getState().status).toBe("unsaved");
    await flush();
    expect(useSession.getState().status).toBe("saved");
    await closeWorkbook();
    expect(useSession.getState().screen).toBe("home");
    expect(useSession.getState().files.map((f) => f.name)).toEqual(["Untitled workbook"]);
    expect(useSession.getState().files[0].preview[0][0]).toBe("Hello");
    await openWorkbook(name);
    expect(cell(0, 0)).toBe("Hello");
    expect(wb().past).toHaveLength(0);
  });

  it("names new workbooks uniquely and renames files", async () => {
    await createWorkbook();
    await closeWorkbook();
    const second = await createWorkbook();
    expect(second).toBe("Untitled workbook 2");
    expect(await renameWorkbook(second, "Untitled workbook")).toMatch(/already/);
    expect(await renameWorkbook(second, "Budget 2026")).toBeNull();
    expect(wb().workbook.name).toBe("Budget 2026");
    expect((await storage.list()).map((f) => f.name).sort()).toEqual(["Budget 2026", "Untitled workbook"]);
  });

  it("moves to Trash with undo", async () => {
    const name = await createWorkbook();
    await closeWorkbook();
    const { undo } = await trashWorkbook(name);
    expect(useSession.getState().files).toHaveLength(0);
    await undo();
    expect(useSession.getState().files.map((f) => f.name)).toEqual([name]);
  });

  it("saves named versions and restores them (current state kept as a version)", async () => {
    await createWorkbook();
    wb().setCells([{ r: 0, c: 0, raw: "v1" }]);
    await saveVersion("First draft");
    wb().setCells([{ r: 0, c: 0, raw: "v2" }]);
    await flush();
    const versions = await listVersions();
    const named = versions.find((v) => v.name.includes("~First draft"))!;
    await restoreVersion(named.name);
    expect(cell(0, 0)).toBe("v1");
    expect((await listVersions()).some((v) => v.name.includes("~Before restore"))).toBe(true);
    await closeWorkbook();
    await openWorkbook("Untitled workbook");
    expect(cell(0, 0)).toBe("v1");
  });

  it("copies a sheet into a new workbook and moves one into another", async () => {
    const a = await createWorkbook();
    wb().setCells([{ r: 0, c: 0, raw: "data" }]);
    const sheetId = wb().activeSheetId;
    const made = await sendSheet(sheetId, null, false);
    const other = decode(await storage.read(made));
    expect(other.workbook.sheets[0].cells["0,0"].raw).toBe("data");
    const { addSheet } = await import("../model/sheets");
    addSheet();
    await sendSheet(sheetId, made, true);
    expect(wb().workbook.sheets.some((s) => s.id === sheetId)).toBe(false);
    const after = decode(await storage.read(made));
    expect(after.workbook.sheets.map((s) => s.name)).toEqual(["Sheet 1", "Sheet 1 (2)"]);
    void a;
  });
});
