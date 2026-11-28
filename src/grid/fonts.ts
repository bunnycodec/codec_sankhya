import interExt from "@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?url";
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";

/**
 * Canvas can't use CSS font-variant-numeric, so the grid registers its own
 * face of Inter with tabular figures baked in: every digit is the same width
 * and numbers line up exactly in a column. Verified in WebKit.
 */
export const GRID_FAMILY = "Inter Grid";
const FALLBACK = '-apple-system, "Helvetica Neue", sans-serif';

export const cellFont = (size = 13, weight = 400) => `${weight} ${size}px "${GRID_FAMILY}", ${FALLBACK}`;

const FAMILIES = {
  sans: `"${GRID_FAMILY}", ${FALLBACK}`,
  serif: '"Source Serif 4 Variable", Georgia, serif',
  mono: '"JetBrains Mono Variable", Menlo, monospace',
} as const;

/** Canvas font string for a cell style (family, size, bold, italic). */
export function styleFont(st?: { font?: keyof typeof FAMILIES; size?: number; b?: boolean; i?: boolean }): string {
  return `${st?.i ? "italic " : ""}${st?.b ? 650 : 400} ${st?.size ?? 13}px ${FAMILIES[st?.font ?? "sans"]}`;
}

let ready: Promise<void> | null = null;

export function loadGridFonts(): Promise<void> {
  ready ??= (async () => {
    const opts = { weight: "100 900", featureSettings: '"tnum" 1, "cv11" 1' } as FontFaceDescriptors;
    const faces = [
      new FontFace(GRID_FAMILY, `url(${inter})`, { ...opts, unicodeRange: "U+0000-00FF, U+2000-206F, U+20AC, U+2122, U+2190-2199" }),
      new FontFace(GRID_FAMILY, `url(${interExt})`, { ...opts, unicodeRange: "U+0100-024F, U+20A0-20AB, U+20AD-20C0, U+2C60-2C7F" }),
    ];
    await Promise.all(faces.map((f) => f.load().then(() => document.fonts.add(f))));
    // The serif and mono faces come from CSS (@fontsource); make sure canvas can use them.
    await Promise.all(
      ['13px "Source Serif 4 Variable"', '13px "JetBrains Mono Variable"', 'italic 13px "Source Serif 4 Variable"'].map((f) =>
        document.fonts.load(f).catch(() => undefined),
      ),
    );
  })().catch(() => undefined);
  return ready;
}
