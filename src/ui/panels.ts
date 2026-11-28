import { create } from "zustand";
import { useSession } from "../io/session";

/** Which side panel is open beside the grid (version history lives in the session). */
export type PanelKind = "cf" | "dv" | "chart";

/** `startNew`: the panel should open straight into a new rule (consumed by the panel). */
export const usePanel = create<{ panel: PanelKind | null; startNew: boolean; chartId: string | null }>()(() => ({
  panel: null,
  startNew: false,
  chartId: null,
}));

/** Edit one chart in the side panel. */
export function openChartPanel(chartId: string) {
  useSession.setState({ versionsOpen: false });
  usePanel.setState({ panel: "chart", chartId, startNew: false });
}

export function openPanel(panel: PanelKind, startNew = false) {
  useSession.setState({ versionsOpen: false });
  usePanel.setState({ panel, startNew });
}

export function togglePanel(panel: PanelKind) {
  if (usePanel.getState().panel === panel) closePanel();
  else openPanel(panel);
}

export const closePanel = () => usePanel.setState({ panel: null });

// Version history and data panels share the space: opening one closes the other.
useSession.subscribe((s, prev) => {
  if (s.versionsOpen && !prev.versionsOpen) usePanel.setState({ panel: null });
});
