import { describe, expect, it } from "vitest";
import { PALETTES, contrast, mix, resolveTokens, toCssVars } from "./palettes";

describe("colour helpers", () => {
  it("mixes hex colours linearly", () => {
    expect(mix("#000000", "#FFFFFF", 0)).toBe("#000000");
    expect(mix("#000000", "#FFFFFF", 1)).toBe("#FFFFFF");
    expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#808080");
  });

  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });
});

describe.each(PALETTES.flatMap((p) => (["light", "dark"] as const).map((m) => [p.name, p.id, m] as const)))(
  "%s (%s, %s)",
  (_name, id, mode) => {
    const t = resolveTokens(id, mode);

    it("body text is highly legible on canvas and surface (AAA)", () => {
      expect(contrast(t.ink, t.canvas)).toBeGreaterThanOrEqual(7);
      expect(contrast(t.ink, t.surface)).toBeGreaterThanOrEqual(7);
    });

    it("muted text stays readable (AA)", () => {
      expect(contrast(t.inkMuted, t.surface)).toBeGreaterThanOrEqual(4.5);
    });

    it("accent is visible as a UI element against the surface", () => {
      expect(contrast(t.accent, t.surface)).toBeGreaterThanOrEqual(3);
    });

    it("text on accent buttons is readable (AA large / UI)", () => {
      expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(3);
    });

    it("error text is readable (AA)", () => {
      expect(contrast(t.danger, t.surface)).toBeGreaterThanOrEqual(4.5);
    });

    it("gridlines are subtle: visible but quiet", () => {
      const c = contrast(t.grid, t.surface);
      expect(c).toBeGreaterThan(1.1);
      expect(c).toBeLessThan(2);
    });

    it("exposes kebab-case CSS variables", () => {
      const vars = toCssVars(t);
      expect(vars["--ink-muted"]).toBe(t.inkMuted);
      expect(vars["--accent-soft"]).toBe(t.accentSoft);
    });
  },
);
