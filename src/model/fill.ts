import { parseNumber } from "./address";

/**
 * Fill-handle logic, Excel-style:
 * - one number           → copied
 * - 2+ numbers, even step → series continues (1, 2 → 3, 4 …)
 * - text ending in digits → increments ("Item 1" → "Item 2")
 * - anything else         → source pattern repeats
 * Formulas repeat as typed for now; reference shifting arrives with the
 * formula engine (Milestone 4).
 */
export function fillSeries(source: string[], count: number): string[] {
  if (source.length === 0 || count <= 0) return [];
  const repeat = () => Array.from({ length: count }, (_, i) => source[i % source.length]);

  if (source.some((s) => s.startsWith("="))) return repeat();

  const nums = source.map(parseNumber);
  if (nums.every((n) => n !== null)) {
    const ns = nums as number[];
    if (ns.length === 1) return repeat();
    const step = ns[1] - ns[0];
    const even = ns.every((n, i) => i === 0 || Math.abs(n - ns[i - 1] - step) < 1e-9);
    if (!even) return repeat();
    const decimals = Math.max(...source.map((s) => (s.split(".")[1] ?? "").length));
    const last = ns[ns.length - 1];
    return Array.from({ length: count }, (_, i) => {
      const v = last + step * (i + 1);
      return decimals > 0 ? v.toFixed(decimals) : String(Math.round(v * 1e9) / 1e9);
    });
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
