import { EmptyValue, FunctionArgumentType, FunctionPlugin, HyperFormula, type ImplementedFunctions } from "hyperformula";

// HyperFormula does not export its AST / state types; they are opaque here.
type ProcedureAst = { args: unknown[] };
type InterpreterState = unknown;

/**
 * The two catalogue functions HyperFormula 3.5 lacks.
 *  - CONCAT: Excel's modern join, accepting ranges (CONCATENATE does not).
 *  - AVERAGEIFS: rewritten to SUMIFS/COUNTIFS before evaluation, which
 *    matches Excel exactly, including #DIV/0! when nothing matches.
 */

class SankhyaPlugin extends FunctionPlugin {
  static implementedFunctions: ImplementedFunctions = {
    CONCAT: {
      method: "concat",
      parameters: [{ argumentType: FunctionArgumentType.SCALAR }],
      repeatLastArgs: 1,
      expandRanges: true,
    },
  };

  concat(ast: ProcedureAst, state: InterpreterState) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return this.runFunction(ast.args as any, state as any, this.metadata("CONCAT"), (...values: unknown[]) =>
      values.map((v) => (v === EmptyValue ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v))).join(""),
    );
  }
}

let registered = false;
export function registerPlugins() {
  if (registered) return;
  registered = true;
  HyperFormula.registerFunctionPlugin(SankhyaPlugin, { enGB: { CONCAT: "CONCAT" }, enUS: { CONCAT: "CONCAT" } });
}

/** Split a call's argument list at top-level commas (respects parens and strings). */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        out.push(cur);
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** AVERAGEIFS(avg, r1, c1, …) → (SUMIFS(avg, r1, c1, …)/COUNTIFS(r1, c1, …)), nested-safe. */
export function rewriteFormula(formula: string): string {
  return rewriteBooleans(rewriteAverageIfs(formula));
}

/** Bare TRUE / FALSE (Excel constants) → TRUE() / FALSE(), outside string literals. */
function rewriteBooleans(formula: string): string {
  if (!/true|false/i.test(formula)) return formula;
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<![A-Za-z0-9_.$'!])(TRUE|FALSE)(?![A-Za-z0-9_.(!])/gi, (m) => `${m.toUpperCase()}()`)))
    .join("");
}

function rewriteAverageIfs(formula: string): string {
  const re = /AVERAGEIFS\(/i;
  let m = re.exec(formula);
  while (m) {
    const open = m.index + m[0].length;
    let depth = 1;
    let quoted = false;
    let i = open;
    for (; i < formula.length && depth > 0; i++) {
      const ch = formula[i];
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === "(") depth++;
      else if (!quoted && ch === ")") depth--;
    }
    if (depth !== 0) return formula; // unbalanced: let the engine report it
    const inner = formula.slice(open, i - 1);
    const args = splitArgs(rewriteAverageIfs("=" + inner).slice(1));
    const rest = args.slice(1).join(",");
    const replacement = `(SUMIFS(${args.join(",")})/COUNTIFS(${rest}))`;
    formula = formula.slice(0, m.index) + replacement + formula.slice(i);
    m = re.exec(formula);
  }
  return formula;
}
