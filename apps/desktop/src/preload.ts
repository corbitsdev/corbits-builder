/// <reference lib="dom" />
// The window draws no title bar on macOS, so the page draws its own strip under the traffic lights.
// The preload runs before <html> exists; the document turns interactive once it is parsed, before
// the page's scripts run.
document.addEventListener(
  "readystatechange",
  () => {
    document.documentElement.dataset.titleBar = "hidden-inset";
  },
  { once: true },
);
