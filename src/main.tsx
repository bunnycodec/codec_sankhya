import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "./theme/ThemeProvider";
import { AppShell } from "./ui/AppShell";
import { Home } from "./ui/Home";
import { useSession } from "./io/session";
import "./engine/engine";
import "./theme/base.css";

function Root() {
  const screen = useSession((s) => s.screen);
  return screen === "home" ? <Home /> : <AppShell />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <Root />
    </ThemeProvider>
  </StrictMode>,
);
