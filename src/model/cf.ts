import { engine, type CellVal } from "../engine/engine";
import { inputNumber, todaySerial } from "../engine/format";
import { cellKey, inRange, parseKey, type Pos, type Range } from "./address";
import { rangeText } from "./ranges";
import { selectActiveSheet, uid, useWorkbook } from "./store";
import type { CfKind, CfRule, Sheet } from "./types";

/**
 * Conditional formatting. Rules are checked top to bottom; the first rule
 * that matches decides each property (fill, text colour, bold), so a higher
 * rule always wins. Bars and colour scales draw behind the text.
 */

export interface CfLook {
  fill?: string;
  color?: string;
  b?: boolean;
  /** Data bar: share of the cell width (0–1), in the rule's colour. */
  bar?: { ratio: number; colour: string };
  /** Colour scale: strength (0–1) of the rule's colour. */
  scale?: { ratio: number; colour: string };
}

export const CF_KINDS: { id: CfKind; label: string; inputs: 0 | 1 | 2; hint?: string }[] = [
  { id: "gt", label: "Greater than", inputs: 1, hint: "e.g. 1000" },
  { id: "lt", label: "Less than", inputs: 1, hint: "e.g. 0" },
  { id: "between", label: "Between", inputs: 2 },
  { id: "eq", label: "Equal to", inputs: 1 },
  { id: "ne", label: "Not equal to", inputs: 1 },
  { id: "contains", label: "Text contains", inputs: 1, hint: "e.g. Pending" },
  { id: "overdue", label: "Date is before today", inputs: 0 },
  { id: "today", label: "Date is today", inputs: 0 },
  { id: "next7", label: "Date in the next 7 days", inputs: 0 },
  { id: "blank", label: "Is empty", inputs: 0 },
  { id: "notblank", label: "Is not empty", inputs: 0 },
  { id: "duplicate", label: "Duplicate values", inputs: 0 },
  { id: "bar", label: "Data bars", inputs: 0 },
  { id: "scale", label: "Colour scale", inputs: 0 },
];

/** Highlight presets: theme-aware fill + text swatch pairs. */
export const CF_STYLES: { id: string; label: string; style: CfRule["style"] }[] = [
  { id: "green", label: "Green", style: { fill: "green", color: "green" } },
  { id: "coral", label: "Red", style: { fill: "coral", color: "coral" } },
  { id: "amber", label: "Amber", style: { fill: "amber", color: "amber" } },
  { id: "teal", label: "Teal", style: { fill: "teal", color: "teal" } },
  { id: "blue", label: "Blue", style: { fill: "blue", color: "blue" } },
  { id: "violet", label: "Violet", style: { fill: "violet", color: "violet" } },
  { id: "bold-coral", label: "Bold red text", style: { color: "coral", b: true } },
  { id: "muted", label: "Muted text", style: { color: "muted" } },
];

/** Colours offered for bars and scales (text swatch ids: strong enough to read). */
export const CF_RAMP = ["teal", "green", "blue", "amber", "coral", "violet"];

export function describeRule(rule: CfRule): string {
  const k = CF_KINDS.find((x) => x.id === rule.kind)!;
  if (k.inputs === 0) return k.label;
  if (k.inputs === 2) return `Between ${rule.a ?? ""} and ${rule.b ?? ""}`;
  const op = { gt: ">", lt: "<", eq: "=", ne: "≠" }[rule.kind as "gt"];
  return op ? `Value ${op} ${rule.a ?? ""}` : `Contains “${rule.a ?? ""}”`;
}

const num = (v: CellVal) => (typeof v === "number" ? v : null);
const isBlank = (v: CellVal) => v === null || v === "";
const textOf = (v: CellVal) => (v === null ? "" : typeof v === "object" ? v.error : String(v));

/** Stored cells inside a range, without scanning empty space. */
function cellsIn(sheet: Sheet, range: Range): Pos[] {
  const out: Pos[] = [];
  for (const k of Object.keys(sheet.cells)) {
    const p = parseKey(k);
    if (inRange(range, p) && sheet.cells[k].raw) out.push(p);
  }
  return out;
}

interface Prepared {
  rule: CfRule;
  a: number | null;
  b: number | null;
  /** Range statistics for bars / scales / duplicates. */
  min?: number;
  max?: number;
  counts?: Map<string, number>;
}

/**
 * Prepare a sheet's rules once per change, then ask `at(r, c)` per visible
 * cell. Range-wide rules (bars, scales, duplicates) are measured up front.
 */
export function cfEvaluator(sheet: Sheet, today = todaySerial()): ((r: number, c: number) => CfLook | null) | null {
  const rules = sheet.rules;
  if (!rules?.length) return null;
  const prepared: Prepared[] = rules.map((rule) => {
    const p: Prepared = { rule, a: inputNumber(rule.a ?? ""), b: inputNumber(rule.b ?? "") };
    if (rule.kind === "bar" || rule.kind === "scale") {
      let min = Infinity;
      let max = -Infinity;
      for (const pos of cellsIn(sheet, rule.range)) {
        const v = num(engine.value(sheet.id, pos.r, pos.c));
        if (v === null) continue;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
      p.min = min;
      p.max = max;
    } else if (rule.kind === "duplicate") {
      const counts = new Map<string, number>();
      for (const pos of cellsIn(sheet, rule.range)) {
        const t = textOf(engine.value(sheet.id, pos.r, pos.c)).toLowerCase();
        if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      p.counts = counts;
    }
    return p;
  });

  return (r, c) => {
    let look: CfLook | null = null;
    for (const p of prepared) {
      if (!inRange(p.rule.range, { r, c })) continue;
      const v = sheet.cells[cellKey(r, c)]?.raw ? engine.value(sheet.id, r, c) : null;
      const kind = p.rule.kind;
      if (kind === "bar" || kind === "scale") {
        const n = num(v);
        if (n === null || !Number.isFinite(p.min!) || look?.[kind]) continue;
        const lo = kind === "bar" ? Math.min(0, p.min!) : p.min!;
        const span = p.max! - lo;
        const ratio = span > 0 ? (n - lo) / span : 1;
        look ??= {};
        look[kind] = { ratio: Math.max(0, Math.min(1, ratio)), colour: p.rule.style.fill ?? "teal" };
        continue;
      }
      if (!matches(p, v, today)) continue;
      look ??= {};
      const s = p.rule.style;
      if (s.fill && look.fill === undefined) look.fill = s.fill;
      if (s.color && look.color === undefined) look.color = s.color;
      if (s.b && look.b === undefined) look.b = true;
    }
    return look;
  };
}

function matches(p: Prepared, v: CellVal, today: number): boolean {
  const { rule, a, b } = p;
  const n = num(v);
  switch (rule.kind) {
    case "gt":
      return n !== null && a !== null && n > a;
    case "lt":
      return n !== null && a !== null && n < a;
    case "between":
      return n !== null && a !== null && b !== null && n >= Math.min(a, b) && n <= Math.max(a, b);
    case "eq":
    case "ne": {
      if (isBlank(v)) return rule.kind === "ne" && !!rule.a;
      const same = a !== null && n !== null ? n === a : textOf(v).toLowerCase() === (rule.a ?? "").trim().toLowerCase();
      return rule.kind === "eq" ? same : !same;
    }
    case "contains":
      return !!rule.a && textOf(v).toLowerCase().includes(rule.a.toLowerCase());
    case "overdue":
      return n !== null && Math.floor(n) < today;
    case "today":
      return n !== null && Math.floor(n) === today;
    case "next7":
      return n !== null && Math.floor(n) >= today && Math.floor(n) <= today + 7;
    case "blank":
      return isBlank(v);
    case "notblank":
      return !isBlank(v);
    case "duplicate": {
      const t = textOf(v).toLowerCase();
      return !!t && (p.counts!.get(t) ?? 0) > 1;
    }
    default:
      return false;
  }
}

// ---------- commands ----------

const st = () => useWorkbook.getState();

export function addRule(rule: Omit<CfRule, "id">): CfRule {
  const full = { ...rule, id: uid() };
  const id = st().activeSheetId;
  st().commit("Add rule", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    (sheet.rules ??= []).push(full);
  });
  return full;
}

export function updateRule(rule: CfRule) {
  const id = st().activeSheetId;
  st().commit("Edit rule", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    const i = sheet.rules?.findIndex((x) => x.id === rule.id) ?? -1;
    if (i >= 0) sheet.rules![i] = rule;
  });
}

export function removeRule(ruleId: string) {
  const id = st().activeSheetId;
  st().commit("Delete rule", (wb) => {
    const sheet = wb.sheets.find((x) => x.id === id)!;
    sheet.rules = sheet.rules?.filter((x) => x.id !== ruleId);
    if (!sheet.rules?.length) delete sheet.rules;
  });
}

/** Move a rule up (higher priority) or down. */
export function moveRule(ruleId: string, delta: -1 | 1) {
  const id = st().activeSheetId;
  const rules = selectActiveSheet(st()).rules ?? [];
  const i = rules.findIndex((x) => x.id === ruleId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= rules.length) return;
  st().commit("Reorder rules", (wb) => {
    const list = wb.sheets.find((x) => x.id === id)!.rules!;
    [list[i], list[j]] = [list[j], list[i]];
  });
}

export const ruleRangeText = (rule: CfRule) => rangeText(rule.range);
