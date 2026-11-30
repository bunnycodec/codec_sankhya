import { describe, expect, it } from "vitest";
import { applyFormat, copyFormatOf, pasteArea } from "./paintFormat";
import { newSheet } from "./store";
import type { Sheet } from "./types";

/** The menu sheet from the screenshot: a pink merged heading row, and a plain "Starters" row. */
function menu(): Sheet {
  const sh = newSheet(0);
  sh.cells["1,0"] = { raw: "Welcome Drinks", style: { b: true, fill: "rose" } };
  sh.cells["1,1"] = { raw: "", style: { fill: "rose" } };
  sh.merges.push({ r0: 1, r1: 1, c0: 0, c1: 1 });
  sh.cells["2,0"] = { raw: "1" };
  sh.cells["2,1"] = { raw: "Gondhoraj Virgin Mojito" };
  sh.cells["6,0"] = { raw: "Starters 2 hrs free flow (2+2)" };
  sh.cells["7,0"] = { raw: "1" };
  sh.cells["7,1"] = { raw: "Shahi Paneer" };
  return sh;
}

const one = (r: number, c: number) => ({ r0: r, r1: r, c0: c, c1: c });

describe("copy formatting", () => {
  it("copies a heading row's look onto another row without touching its text", () => {
    const sh = menu();
    const clip = copyFormatOf(sh, one(1, 0)); // the merged cell expands to A2:B2
    expect(clip).toMatchObject({ rows: 1, cols: 2, merges: [{ r0: 0, r1: 0, c0: 0, c1: 1 }] });
    const area = pasteArea(sh, clip, one(6, 0));
    expect(area).toEqual({ r0: 6, r1: 6, c0: 0, c1: 1 });
    expect(applyFormat(sh, clip, area)).toBe(0);
    expect(sh.cells["6,0"]).toEqual({ raw: "Starters 2 hrs free flow (2+2)", style: { b: true, fill: "rose" } });
    expect(sh.cells["6,1"]).toEqual({ raw: "", style: { fill: "rose" } });
    expect(sh.merges).toContainEqual({ r0: 6, r1: 6, c0: 0, c1: 1 });
  });

  it("replaces existing formatting and clears it where the source is plain", () => {
    const sh = menu();
    sh.cells["7,1"].style = { i: true, color: "red" };
    const clip = copyFormatOf(sh, { r0: 2, r1: 2, c0: 0, c1: 1 });
    applyFormat(sh, clip, pasteArea(sh, clip, one(7, 0)));
    expect(sh.cells["7,1"]).toEqual({ raw: "Shahi Paneer" });
  });

  it("repeats the pattern over a bigger selection", () => {
    const sh = menu();
    sh.cells["0,0"] = { raw: "", style: { b: true } };
    const clip = copyFormatOf(sh, one(0, 0));
    applyFormat(sh, clip, pasteArea(sh, clip, { r0: 2, r1: 4, c0: 0, c1: 0 }));
    for (const r of [2, 3, 4]) expect(sh.cells[`${r},0`].style).toEqual({ b: true });
    expect(sh.cells["2,0"].raw).toBe("1");
  });

  it("never merges over text", () => {
    const sh = menu();
    const clip = copyFormatOf(sh, one(1, 0));
    const skipped = applyFormat(sh, clip, pasteArea(sh, clip, one(7, 0))); // B8 holds "Shahi Paneer"
    expect(skipped).toBe(1);
    expect(sh.cells["7,1"].raw).toBe("Shahi Paneer");
    expect(sh.merges).not.toContainEqual({ r0: 7, r1: 7, c0: 0, c1: 1 });
    expect(sh.cells["7,0"].style).toEqual({ b: true, fill: "rose" }); // the look still applies
  });
});
