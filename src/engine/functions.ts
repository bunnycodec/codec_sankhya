/**
 * The curated function catalogue: what autocomplete and signature hints
 * offer. HyperFormula can evaluate more, but Sankhya keeps the surface to the
 * essentials for trackers, lists and calculations.
 */

export interface FnInfo {
  name: string;
  args: string[];
  about: string;
}

const f = (name: string, args: string, about: string): FnInfo => ({ name, args: args ? args.split(", ") : [], about });

export const FUNCTIONS: FnInfo[] = [
  // Maths & aggregates
  f("SUM", "number1, [number2], …", "Adds numbers and ranges"),
  f("AVERAGE", "number1, [number2], …", "Average of numbers"),
  f("MIN", "number1, [number2], …", "Smallest value"),
  f("MAX", "number1, [number2], …", "Largest value"),
  f("MEDIAN", "number1, [number2], …", "Middle value"),
  f("PRODUCT", "number1, [number2], …", "Multiplies numbers"),
  f("COUNT", "value1, [value2], …", "Counts cells containing numbers"),
  f("COUNTA", "value1, [value2], …", "Counts non-empty cells"),
  f("COUNTBLANK", "range", "Counts empty cells"),
  f("COUNTIF", "range, criteria", "Counts cells that meet a condition"),
  f("COUNTIFS", "range1, criteria1, [range2, criteria2], …", "Counts cells meeting several conditions"),
  f("SUMIF", "range, criteria, [sum_range]", "Adds cells that meet a condition"),
  f("SUMIFS", "sum_range, range1, criteria1, …", "Adds cells meeting several conditions"),
  f("AVERAGEIF", "range, criteria, [average_range]", "Average of cells that meet a condition"),
  f("AVERAGEIFS", "average_range, range1, criteria1, …", "Average of cells meeting several conditions"),
  f("ROUND", "number, digits", "Rounds to a number of digits"),
  f("ROUNDUP", "number, digits", "Rounds away from zero"),
  f("ROUNDDOWN", "number, digits", "Rounds towards zero"),
  f("ABS", "number", "Absolute value"),
  f("MOD", "number, divisor", "Remainder after division"),
  f("POWER", "number, power", "Raises to a power"),
  f("SQRT", "number", "Square root"),
  f("INT", "number", "Rounds down to an integer"),
  f("CEILING", "number, significance", "Rounds up to a multiple"),
  f("FLOOR", "number, significance", "Rounds down to a multiple"),
  // Logic
  f("IF", "condition, value_if_true, [value_if_false]", "Chooses a value by a condition"),
  f("IFS", "condition1, value1, [condition2, value2], …", "First value whose condition is true"),
  f("AND", "logical1, [logical2], …", "TRUE if all are true"),
  f("OR", "logical1, [logical2], …", "TRUE if any is true"),
  f("NOT", "logical", "Reverses TRUE/FALSE"),
  f("IFERROR", "value, value_if_error", "Fallback when a formula errors"),
  f("SWITCH", "expression, value1, result1, …, [default]", "Matches a value against cases"),
  // Lookup
  f("XLOOKUP", "lookup_value, lookup_array, return_array, [if_not_found]", "Finds a value and returns its match"),
  f("VLOOKUP", "lookup_value, table, column, [exact]", "Looks down the first column of a table"),
  f("HLOOKUP", "lookup_value, table, row, [exact]", "Looks across the first row of a table"),
  f("INDEX", "range, row, [column]", "Value at a position in a range"),
  f("MATCH", "lookup_value, range, [match_type]", "Position of a value in a range"),
  // Text
  f("LEFT", "text, [count]", "First characters of text"),
  f("RIGHT", "text, [count]", "Last characters of text"),
  f("MID", "text, start, count", "Characters from the middle of text"),
  f("LEN", "text", "Length of text"),
  f("CONCAT", "text1, [text2], …", "Joins text and ranges"),
  f("TEXTJOIN", "delimiter, ignore_empty, text1, …", "Joins text with a delimiter"),
  f("TRIM", "text", "Removes extra spaces"),
  f("UPPER", "text", "Converts to upper case"),
  f("LOWER", "text", "Converts to lower case"),
  f("PROPER", "text", "Capitalises each word"),
  f("TEXT", "value, format", "Formats a number as text"),
  f("SUBSTITUTE", "text, old_text, new_text, [instance]", "Replaces text"),
  f("FIND", "find_text, within_text, [start]", "Position of text (case-sensitive)"),
  f("SEARCH", "find_text, within_text, [start]", "Position of text (ignores case)"),
  // Dates
  f("TODAY", "", "Today's date"),
  f("NOW", "", "Current date and time"),
  f("DATE", "year, month, day", "Builds a date"),
  f("DAY", "date", "Day of the month"),
  f("MONTH", "date", "Month number"),
  f("YEAR", "date", "Year"),
  f("WEEKDAY", "date, [type]", "Day of the week as a number"),
  f("DATEDIF", "start_date, end_date, unit", "Difference between dates (\"D\", \"M\", \"Y\")"),
  f("EDATE", "start_date, months", "Same day, months later"),
  f("EOMONTH", "start_date, months", "Last day of a month"),
  f("NETWORKDAYS", "start_date, end_date, [holidays]", "Working days between dates"),
];

const BY_NAME = new Map(FUNCTIONS.map((x) => [x.name, x]));
export const fnInfo = (name: string) => BY_NAME.get(name.toUpperCase());

export function suggest(prefix: string, limit = 8): FnInfo[] {
  const p = prefix.toUpperCase();
  if (!p) return [];
  return FUNCTIONS.filter((x) => x.name.startsWith(p) && x.name !== p).slice(0, limit);
}

/** The partial function name being typed right before the caret, if any. */
export function tokenAtCaret(value: string, caret: number): { token: string; start: number } | null {
  if (!value.startsWith("=")) return null;
  const before = value.slice(0, caret);
  const m = /(^|[=(,+\-*/^&<>:;\s])([A-Za-z][A-Za-z0-9.]*)$/.exec(before);
  if (!m || inString(before)) return null;
  // Not while typing a reference: the end of a range (A1:B…) or a cell like D8.
  if (m[1] === ":" || /^[A-Za-z]{1,2}\d+$/.test(m[2])) return null;
  return { token: m[2], start: caret - m[2].length };
}

/** Innermost function call around the caret and which argument it is in. */
export function callAtCaret(value: string, caret: number): { fn: FnInfo; arg: number } | null {
  if (!value.startsWith("=")) return null;
  let depth = 0;
  let arg = 0;
  let quoted = false;
  for (let i = caret - 1; i >= 1; i--) {
    const ch = value[i];
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth === 0) {
        const m = /([A-Za-z][A-Za-z0-9.]*)$/.exec(value.slice(0, i));
        const fn = m && fnInfo(m[1]);
        return fn ? { fn, arg } : null;
      }
      depth--;
    } else if (ch === "," && depth === 0) arg++;
  }
  return null;
}

function inString(s: string): boolean {
  return (s.match(/"/g)?.length ?? 0) % 2 === 1;
}
