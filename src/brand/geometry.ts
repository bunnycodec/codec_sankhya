/**
 * Single source of truth for the Sankhya "Sutra" mark (chosen 2026-11-26).
 *
 * Sūtra = thread. One continuous line weaves an S through a 3×3 field of
 * cells, the way formulas stitch data together. It starts at a dot and ends
 * in a fill-handle square, the brand's signature detail.
 *
 * Coordinates are on a 128-unit canvas. Used by the React <Logo> and by
 * scripts/export-brand.ts. No imports, so Node can run it directly.
 */

export const SUTRA = {
  /** The thread: top-right → left → down → right → down → left. */
  path: "M92 36 H36 V64 H92 V92 H44",
  stroke: 10,
  start: { cx: 92, cy: 36, r: 9 },
  handle: { x: 26, y: 82, size: 20, radius: 4, ring: 4 },
  tileRadius: 28,
  /** Tight crop used when the mark stands alone (no tile). */
  markViewBox: "19 22 87 87",
} as const;

export interface LogoSvgOptions {
  variant: "mark" | "tile";
  accent: string;
  /** Line colour on a tile (default white). */
  on?: string;
  /** What the mark sits on; used for the ring around the fill handle. */
  background?: string;
  size?: number;
}

/** Standalone SVG markup for exports (favicon, app icon, docs). */
export function logoSvg({ variant, accent, on = "#FFFFFF", background = "#FFFFFF", size = 128 }: LogoSvgOptions): string {
  const s = SUTRA;
  const tile = variant === "tile";
  const ink = tile ? on : accent;
  const ring = tile ? accent : background;
  const parts: string[] = [];
  if (tile) parts.push(`<rect width="128" height="128" rx="${s.tileRadius}" fill="${accent}"/>`);
  parts.push(
    `<path d="${s.path}" fill="none" stroke="${ink}" stroke-width="${s.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<circle cx="${s.start.cx}" cy="${s.start.cy}" r="${s.start.r}" fill="${ink}"/>`,
    `<rect x="${s.handle.x}" y="${s.handle.y}" width="${s.handle.size}" height="${s.handle.size}" rx="${s.handle.radius}" fill="${ink}" stroke="${ring}" stroke-width="${s.handle.ring}"/>`,
  );
  const viewBox = tile ? "0 0 128 128" : s.markViewBox;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" role="img" aria-label="Sankhya">${parts.join("")}</svg>\n`;
}
