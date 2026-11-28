/**
 * Sankhya colour system.
 *
 * Each palette defines five base tokens per mode; every other UI colour is
 * derived from them so light and dark stay consistent. The same values are
 * used by CSS (as custom properties) and by the canvas grid renderer.
 */

export type PaletteId = "slate";
export type Mode = "auto" | "light" | "dark";
export type ResolvedMode = "light" | "dark";

export interface BaseTokens {
  canvas: string;
  surface: string;
  ink: string;
  grid: string;
  accent: string;
}

export interface Palette {
  id: PaletteId;
  name: string;
  mood: string;
  light: BaseTokens;
  dark: BaseTokens;
}

// Slate Teal was chosen as Sankhya's palette on 2026-11-26 (the other three
// candidates were retired). The list shape is kept so a future palette can
// be added without touching the theme plumbing.
export const PALETTES: readonly Palette[] = [
  {
    id: "slate",
    name: "Slate Teal",
    mood: "Blue-grey slate neutrals with a deep teal accent.",
    light: { canvas: "#F5F7F8", surface: "#FFFFFF", ink: "#1B2328", grid: "#E1E6E9", accent: "#2A8A8F" },
    dark: { canvas: "#101517", surface: "#182023", ink: "#E4EAED", grid: "#283236", accent: "#5CC2C7" },
  },
] as const;

export const DEFAULT_PALETTE: PaletteId = "slate";

export function getPalette(id: PaletteId): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}

// ---------- colour math ----------

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Mix `a` toward `b`; amount 0 = a, 1 = b. */
export function mix(a: string, b: string, amount: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex([0, 1, 2].map((i) => ca[i] + (cb[i] - ca[i]) * amount) as [number, number, number]);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours (1–21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- derived tokens ----------

export interface ThemeTokens extends BaseTokens {
  inkMuted: string;
  inkSubtle: string;
  gridStrong: string;
  header: string;
  accentSoft: string;
  accentHover: string;
  onAccent: string;
  /** Formula errors (#DIV/0!, #REF! …). */
  danger: string;
}

export function deriveTokens(base: BaseTokens, mode: ResolvedMode): ThemeTokens {
  // Pick whichever of white / canvas reads better on the accent.
  const onAccent = contrast("#FFFFFF", base.accent) >= contrast(base.canvas, base.accent) ? "#FFFFFF" : base.canvas;
  return {
    ...base,
    inkMuted: mix(base.ink, base.surface, 0.34),
    inkSubtle: mix(base.ink, base.surface, 0.58),
    gridStrong: mix(base.grid, base.ink, mode === "light" ? 0.1 : 0.12),
    header: mode === "light" ? mix(base.canvas, base.grid, 0.25) : mix(base.surface, base.grid, 0.3),
    accentSoft: mix(base.surface, base.accent, mode === "light" ? 0.12 : 0.2),
    accentHover: mode === "light" ? mix(base.accent, base.ink, 0.15) : mix(base.accent, "#FFFFFF", 0.15),
    onAccent,
    danger: mode === "light" ? "#C0392B" : "#F28B7D",
  };
}

export function resolveTokens(id: PaletteId, mode: ResolvedMode): ThemeTokens {
  const p = getPalette(id);
  return deriveTokens(mode === "light" ? p.light : p.dark, mode);
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());

/** Tokens as CSS custom properties, e.g. { "--ink-muted": "#…" }. */
export function toCssVars(tokens: ThemeTokens): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens)) out[`--${kebab(k)}`] = v;
  return out;
}
