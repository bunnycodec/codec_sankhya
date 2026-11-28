import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_PALETTE,
  PALETTES,
  resolveTokens,
  toCssVars,
  type Mode,
  type PaletteId,
  type ResolvedMode,
  type ThemeTokens,
} from "./palettes";

interface ThemeState {
  palette: PaletteId;
  mode: Mode;
  resolved: ResolvedMode;
  tokens: ThemeTokens;
  setPalette: (id: PaletteId) => void;
  setMode: (mode: Mode) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);
const STORAGE_KEY = "sankhya.theme";

function load(): { palette: PaletteId; mode: Mode } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw);
      const palette = PALETTES.some((p) => p.id === v.palette) ? v.palette : DEFAULT_PALETTE;
      const mode = ["auto", "light", "dark"].includes(v.mode) ? v.mode : "auto";
      return { palette, mode };
    }
  } catch {
    /* storage unavailable: fall back to defaults */
  }
  return { palette: DEFAULT_PALETTE, mode: "auto" };
}

function useSystemMode(): ResolvedMode {
  const query = "(prefers-color-scheme: dark)";
  const [mode, setMode] = useState<ResolvedMode>(() => (matchMedia(query).matches ? "dark" : "light"));
  useEffect(() => {
    const mq = matchMedia(query);
    const onChange = () => setMode(mq.matches ? "dark" : "light");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mode;
}

function applyTheme(palette: PaletteId, resolved: ResolvedMode) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(toCssVars(resolveTokens(palette, resolved)))) root.style.setProperty(k, v);
  root.dataset.palette = palette;
  root.dataset.mode = resolved;
  root.style.colorScheme = resolved;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Apply the saved theme synchronously, before any child measures layout, so
  // the first style computation already uses the right colours (no fade-in).
  const [{ palette, mode }, setState] = useState(() => {
    const saved = load();
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved.palette, saved.mode === "auto" ? (dark ? "dark" : "light") : saved.mode);
    return saved;
  });
  const system = useSystemMode();
  const resolved: ResolvedMode = mode === "auto" ? system : mode;
  const tokens = useMemo(() => resolveTokens(palette, resolved), [palette, resolved]);

  useLayoutEffect(() => applyTheme(palette, resolved), [palette, resolved]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ palette, mode }));
    } catch {
      /* ignore */
    }
  }, [palette, mode]);

  const value = useMemo<ThemeState>(
    () => ({
      palette,
      mode,
      resolved,
      tokens,
      setPalette: (id) => setState((s) => ({ ...s, palette: id })),
      setMode: (m) => setState((s) => ({ ...s, mode: m })),
    }),
    [palette, mode, resolved, tokens],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
