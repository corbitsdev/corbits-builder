import "@corbits/react-ui/styles.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@corbits/react-ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App.jsx";
import { TrayPanel } from "./pages/tray/tray-panel.tsx";
import "./pages/workspace/screens/screen-files.ts";
import { queryClient } from "./queries/client.ts";
import { redirectHashLink, trayInUrl } from "./lib/routes.ts";
import { trackFocusSource } from "./lib/focus-source.ts";
import { diagnosticLog } from "./lib/diagnostic-log.ts";

// First, so the feedback form can report errors from the very start.
diagnosticLog.install(window, console);
redirectHashLink();
trackFocusSource();
const root = document.getElementById("root");
if (!root) throw new Error("The app root element is missing from index.html.");
createRoot(root).render(
  <StrictMode>
    {/* Light unless the person chooses otherwise: the reading surfaces — a
        brief, a plan, a manifest — are designed light first. */}
    <ThemeProvider
      storageKey={trayInUrl() ? "builder-tray-theme" : "builder-theme"}
      defaultMode={trayInUrl() ? "system" : "light"}
    >
      <QueryClientProvider client={queryClient}>
        {/* The menu bar's panel is a window of its own, so it runs none of the app's shell. */}
        {trayInUrl() ? <TrayPanel /> : <App />}
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
