import { engine } from "../engine/engine";
import { inputNumber, parseDate, serialToDate } from "../engine/format";
import { findRefs, renameSheetRefs } from "../engine/refs";
import { cellKey, inRange, parseNumber, type Pos, type Range } from "./address";
import { registerEditGuard, selectActiveSheet, uid, useWorkbook } from "./store";
import type { Sheet, Validation, ValidationKind, Workbook } from "./types";

/**
 * Data validation. A dropdown list offers fixed choices (typed, or taken
 * from cells); a checkbox stores TRUE/FALSE; number, date and length rules
 * set limits. Strict rules refuse a bad entry; others accept it and flag
 * the cell with a small marker.
 */

export const VALIDATION_KINDS: { id: ValidationKind; label: string }[] = [
  { id: "list", label: "Dropdown list" },
  { id: "checkbox", label: "Checkbox" },
  { id: "number", label: "Number" },
  { id: "date", label: "Date" },
  { id: "length", label: "Text length" },
];

/** The rule governing a cell (the most recently added wins). */
export function validationAt(sheet: Sheet, p: Pos): Validation | undefined {
  const list = sheet.validations;
  if (!list) return undefined;
  for (let i = list.length - 1; i >= 0; i--) if (inRange(list[i].range, p)) return list[i];
  return undefined;
}

/** Dropdown choices: typed items, or the shown values of a range ("=A2:A10", "=Lists!A1:A5"). */
export function listItems(wb: Workbook, sheet: Sheet, v: Validation): string[] {
  const src = (v.source ?? "").trim();
  if (!src) return [];
  if (src.startsWith("=")) {
    const ref = findRefs(src)[0];
    if (!ref) return [];
    const from = ref.sheet === null ? sheet : wb.sheets.find((s) => s.name.toLowerCase() === ref.sheet!.toLowerCase());
    if (!from) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    const r = ref.range;
    for (let row = r.r0; row <= Math.min(r.r1, r.r0 + 999); row++)
      for (let c = r.c0; c <= r.c1; c++) {
        const cell = from.cells[cellKey(row, c)];
        if (!cell?.raw) continue;
        const t = engine.display(from.id, row, c, cell).text.trim();
        if (t && !seen.has(t.toLowerCase())) {
          seen.add(t.toLowerCase());
          out.push(t);
        }
      }
    return out;
  }
  const parts = src.includes("\n") ? src.split("\n") : src.split(",");
  return [...new Set(parts.map((x) => x.trim()).filter(Boolean))];
}

export type Check = { ok: true; raw: string } | { ok: false; message: string };

/** Is `raw` acceptable for this rule? Acceptable values may be normalised (list casing, TRUE/FALSE). */
export function checkValue(wb: Workbook, sheet: Sheet, v: Validation, raw: string): Check {
  const t = raw.trim();
  if (!t || raw.startsWith("=")) return { ok: true, raw };
  switch (v.kind) {
    case "list": {
      const items = listItems(wb, sheet, v);
      const hit = items.find((x) => x.toLowerCase() === t.toLowerCase());
      if (hit) return { ok: true, raw: hit };
      return { ok: false, message: items.length ? `Pick one of: ${items.slice(0, 6).join(", ")}${items.length > 6 ? "…" : ""}` : "This list has no items yet" };
    }
    case "checkbox": {
      const up = t.toUpperCase();
      if (up === "TRUE" || up === "FALSE") return { ok: true, raw: up };
      return { ok: false, message: "This cell is a checkbox (TRUE or FALSE)" };
    }
    case "number": {
      const n = parseNumber(t.replace(/^₹/, ""));
      const min = inputNumber(v.min ?? "");
      const max = inputNumber(v.max ?? "");
      if (n === null) return { ok: false, message: "Enter a number" + bounds(v.min, v.max) };
      if (v.whole && !Number.isInteger(n)) return { ok: false, message: "Enter a whole number" + bounds(v.min, v.max) };
      if ((min !== null && n < min) || (max !== null && n > max)) return { ok: false, message: "Enter a number" + bounds(v.min, v.max) };
      return { ok: true, raw };
    }
    case "date": {
      const d = parseDate(t);
      const min = inputNumber(v.min ?? "");
      const max = inputNumber(v.max ?? "");
      const range = bounds(min !== null ? serialToDate(min) : undefined, max !== null ? serialToDate(max) : undefined);
      if (d === null) return { ok: false, message: "Enter a date as DD/MM/YYYY" + range };
      if ((min !== null && d < min) || (max !== null && d > max)) return { ok: false, message: "Enter a date" + range };
      return { ok: true, raw };
    }
    case "length": {
      const min = inputNumber(v.min ?? "");
      const max = inputNumber(v.max ?? "");
      if ((min !== null && t.length < min) || (max !== null && t.length > max))
        return { ok: false, message: `Use ${min !== null && max !== null ? `${min}–${max}` : min !== null ? `at least ${min}` : `at most ${max}`} characters` };
      return { ok: true, raw };
    }
  }
}

function bounds(min?: string, max?: string): string {
  const a = min?.trim();
  const b = max?.trim();
  if (a && b) return ` between ${a} and ${b}`;
  if (a) return ` of at least ${a}`;
  if (b) return ` of at most ${b}`;
  return "";
}

/** True when a stored value breaks its cell's rule (drawn as a small marker). */
export function isInvalid(wb: Workbook, sheet: Sheet, r: number, c: number): boolean {
  const cell = sheet.cells[cellKey(r, c)];
  if (!cell?.raw) return false;
  const v = validationAt(sheet, { r, c });
  if (!v) return false;
  return !checkValue(wb, sheet, v, cell.raw).ok;
}

/** Guard for typed entries: strict rules refuse, others pass (normalised). */
export function guardEntry(sheetId: string, p: Pos, raw: string): Check {
  const s = useWorkbook.getState();
  const sheet = s.workbook.sheets.find((x) => x.id === sheetId);
  const v = sheet && validationAt(sheet, p);
  if (!sheet || !v) return { ok: true, raw };
  const res = checkValue(s.workbook, sheet, v, raw);
  if (res.ok || v.strict) return res;
  return { ok: true, raw };
}

// Every typed entry passes through here before it is stored.
let notify: (message: string) => void = () => undefined;
/** Where refusal messages go (the UI shows them as a toast). */
export const onRefuse = (fn: (message: string) => void) => void (notify = fn);
registerEditGuard((sheetId, pos, raw) => {
  const res = guardEntry(sheetId, pos, raw);
  if (res.ok) return res.raw;
  notify(res.message);
  return null;
});

// ---------- commands ----------

const st = () => useWorkbook.getState();

export function addValidation(v: Omit<Validation, "id">): Validation {
  const full = { ...v, id: uid() };
  const id = st().activeSheetId;
  st().commit(v.kind === "checkbox" ? "Insert checkboxes" : "Add validation", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    (sheet.validations ??= []).push(full);
  });
  return full;
}

export function updateValidation(v: Validation) {
  const id = st().activeSheetId;
  st().commit("Edit validation", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    const i = sheet.validations?.findIndex((x) => x.id === v.id) ?? -1;
    if (i >= 0) sheet.validations![i] = v;
  });
}

export function removeValidation(vid: string) {
  const id = st().activeSheetId;
  st().commit("Remove validation", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    sheet.validations = sheet.validations?.filter((x) => x.id !== vid);
    if (!sheet.validations?.length) delete sheet.validations;
  });
}

/** Toggle every checkbox cell in a range (all on, unless all are already on). */
export function toggleCheckboxes(range: Range): boolean {
  const s = st();
  const sheet = selectActiveSheet(s);
  const targets: Pos[] = [];
  for (let r = range.r0; r <= Math.min(range.r1, range.r0 + 9999); r++)
    for (let c = range.c0; c <= Math.min(range.c1, range.c0 + 701); c++)
      if (validationAt(sheet, { r, c })?.kind === "checkbox") targets.push({ r, c });
  if (!targets.length) return false;
  const on = (p: Pos) => sheet.cells[cellKey(p.r, p.c)]?.raw.toUpperCase() === "TRUE";
  const next = targets.every(on) ? "FALSE" : "TRUE";
  s.setCells(targets.map((p) => ({ ...p, raw: next })), next === "TRUE" ? "Tick" : "Untick");
  return true;
}

/** Keep list sources pointing at renamed sheets. */
export function renameInSources(v: Validation, from: string, to: string): Validation {
  return v.source?.startsWith("=") ? { ...v, source: renameSheetRefs(v.source, from, to) } : v;
}
