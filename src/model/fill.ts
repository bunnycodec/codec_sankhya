import { parseNumber } from "./address";

/**
 * Fill-handle logic:
 * - numbers               → series: one number counts up by 1 (1 → 2, 3 …);
 *                           2+ numbers with an even step continue it (2, 4 → 6, 8 …)
 * - ₹ / $ / % numbers     → the same, keeping the symbol
 * - dates (DD/MM/YYYY)    → one date steps by a day; 2+ continue their step
 * - text ending in digits → increments ("Item 1" → "Item 2")
 * - anything else         → source pattern repeats
 * `copy` (⌥ while dragging) repeats the source as it is.
 * Formulas repeat; the grid shifts their references.
 */
export function fillSeries(source: string[], count: number, copy = false): string[] {
  if (source.length === 0 || count <= 0) return [];
  const repeat = () => Array.from({ length: count }, (_, i) => source[i % source.length]);
  if (copy || source.some((s) => s.startsWith("="))) return repeat();

  const nums = numbersOf(source);
  if (nums) {
    const { values, prefix, suffix, decimals } = nums;
    const step = values.length === 1 ? 1 : values[1] - values[0];
    if (!evenStep(values, step)) return repeat();
    const last = values[values.length - 1];
    return Array.from({ length: count }, (_, i) => {
      const v = last + step * (i + 1);
      const text = decimals > 0 ? v.toFixed(decimals) : String(Math.round(v * 1e9) / 1e9);
      return text.startsWith("-") ? `-${prefix}${text.slice(1)}${suffix}` : `${prefix}${text}${suffix}`;
    });
  }

  const days = source.map(parseDay);
  if (days.every((d) => d !== null)) {
    const ds = days as number[];
    const step = ds.length === 1 ? 1 : ds[1] - ds[0];
    if (!evenStep(ds, step)) return repeat();
    const last = ds[ds.length - 1];
    return Array.from({ length: count }, (_, i) => formatDay(last + step * (i + 1)));
  }

  if (source.length === 1) {
    const m = /^(.*\D)(\d+)$/.exec(source[0]);
    if (m) {
      const [, prefix, digits] = m;
      const start = Number(digits);
      return Array.from({ length: count }, (_, i) => prefix + String(start + i + 1).padStart(digits.length, "0"));
    }
  }

  return repeat();
}

const evenStep = (ns: number[], step: number) => ns.every((n, i) => i === 0 || Math.abs(n - ns[i - 1] - step) < 1e-9);

/** Plain, ₹/$ or % numbers, all written the same way. */
function numbersOf(source: string[]) {
  let prefix: string | null = null;
  let suffix: string | null = null;
  const values: number[] = [];
  let decimals = 0;
  for (const s of source) {
    const m = /^\s*(-?)([₹$]?)\s*([\d,]*\.?\d+)\s*(%?)\s*$/.exec(s);
    if (!m) return null;
    const [, sign, pre, body, suf] = m;
    if ((prefix !== null && pre !== prefix) || (suffix !== null && suf !== suffix)) return null;
    prefix = pre;
    suffix = suf;
    const n = parseNumber(sign + body);
    if (n === null) return null;
    values.push(n);
    decimals = Math.max(decimals, (body.split(".")[1] ?? "").length);
  }
  return { values, prefix: prefix ?? "", suffix: suffix ?? "", decimals };
}

const DAY = 86_400_000;

/** "DD/MM/YYYY" (also D/M/YYYY) → whole days since 1970, or null. */
function parseDay(s: string): number | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null; // 31/02 etc.
  return Math.round(t / DAY);
}

function formatDay(day: number): string {
  const d = new Date(day * DAY);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}
