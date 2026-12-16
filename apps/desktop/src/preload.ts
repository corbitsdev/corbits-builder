/// <reference lib="dom" />
import { WINDOW_RADIUS_SWITCH } from "./window-corner.ts";

// The window's corner radius, which main passes as an argument, so the page can sit its surfaces
// concentric with the window's corners.
const radius = process.argv
  .find((argument) => argument.startsWith(WINDOW_RADIUS_SWITCH))
  ?.slice(WINDOW_RADIUS_SWITCH.length);

// The window draws no title bar on macOS, so the page's header stands in for it, the traffic
// lights at its start.
// The preload runs before <html> exists; the document turns interactive once it is parsed, before
// the page's scripts run.
document.addEventListener(
  "readystatechange",
  () => {
    document.documentElement.dataset.titleBar = "hidden-inset";
    if (radius !== undefined)
      document.documentElement.style.setProperty(
        "--window-radius",
        `${radius}px`,
      );
  },
  { once: true },
);
