/// <reference lib="dom" />
import { WINDOW_RADIUS_SWITCH } from "./window-corner.ts";

// The window's corner radius, which main passes as an argument on macOS alone, where the window
// draws no title bar, so the page can sit its surfaces concentric with the window's corners.
const radius = process.argv
  .find((argument) => argument.startsWith(WINDOW_RADIUS_SWITCH))
  ?.slice(WINDOW_RADIUS_SWITCH.length);

// The page marks itself as the desktop app, so it can behave as a native app does where a web
// page should not, such as text that is not for selecting. On macOS the window draws no title bar,
// so the page's header stands in for it, the traffic lights at its start.
// The preload runs before <html> exists; the document turns interactive once it is parsed, before
// the page's scripts run.
document.addEventListener(
  "readystatechange",
  () => {
    const root = document.documentElement;
    root.dataset.shell = "desktop";
    if (radius === undefined) return;
    root.dataset.titleBar = "hidden-inset";
    root.style.setProperty("--window-radius", `${radius}px`);
  },
  { once: true },
);
