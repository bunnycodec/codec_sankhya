// Writes the static brand assets from src/brand/geometry.ts.
// Run: node scripts/export-brand.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { logoSvg } from "../src/brand/geometry.ts";

const palettes = {
  slate: { light: "#2A8A8F", dark: "#5CC2C7", darkBg: "#182023" },
};

const out = "src/brand/assets";
mkdirSync(out, { recursive: true });
for (const [id, c] of Object.entries(palettes)) {
  writeFileSync(`${out}/icon-${id}.svg`, logoSvg({ variant: "tile", accent: c.light }));
  writeFileSync(`${out}/mark-${id}-light.svg`, logoSvg({ variant: "mark", accent: c.light, background: "#FFFFFF" }));
  writeFileSync(`${out}/mark-${id}-dark.svg`, logoSvg({ variant: "mark", accent: c.dark, background: c.darkBg }));
}
// Favicon + app icon master use the final palette, Slate Teal.
writeFileSync("public/favicon.svg", logoSvg({ variant: "tile", accent: palettes.slate.light, size: 32 }));
writeFileSync(`${out}/app-icon.svg`, logoSvg({ variant: "tile", accent: palettes.slate.light, size: 1024 }));
// macOS app icon master (1024², Big Sur+ grid): the tile sits inset at 824²
// with transparent margins, as Apple's template expects.
const tile = logoSvg({ variant: "tile", accent: palettes.slate.light }).replace(/^<svg[^>]*>|<\/svg>\n$/g, "");
writeFileSync(
  `${out}/app-icon-macos.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(6.4375)">${tile}</g></svg>\n`,
);
console.log("brand assets written");
