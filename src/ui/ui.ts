import { create } from "zustand";

/** Workbook-window overlays that menus, shortcuts and the palette can open. */
export const useUi = create<{ overview: boolean; palette: boolean; shortcuts: boolean; print: boolean }>()(() => ({
  overview: false,
  palette: false,
  shortcuts: false,
  print: false,
}));

export const openOverlay = (k: "overview" | "palette" | "shortcuts" | "print") =>
  useUi.setState({ overview: false, palette: false, shortcuts: false, print: false, [k]: true });
export const closeOverlay = (k: "overview" | "palette" | "shortcuts" | "print") => useUi.setState({ [k]: false });
