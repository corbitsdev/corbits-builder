import {
  ansiColorFormatter,
  configureSync,
  getConfig,
  getConsoleSink,
  getJsonLinesFormatter,
} from "@logtape/logtape";

// LogTape drops every record until something configures it. A warning or an error logged before
// the process sets up its own sinks (or in a script and a test that never do) should still reach
// stderr, so an unconfigured process gets a console sink at warning level. The process's own
// `configure({ reset: true })` replaces it.
export function installDefaultSink(): void {
  if (getConfig() !== null) return;
  // A terminal gets colour; anything else, such as a container's log collector, gets JSON lines.
  const terminal = typeof process === "undefined" || process.stderr.isTTY;
  configureSync({
    sinks: {
      default: getConsoleSink({
        formatter: terminal ? ansiColorFormatter : getJsonLinesFormatter(),
      }),
    },
    loggers: [
      {
        category: ["logtape", "meta"],
        lowestLevel: "warning",
        sinks: ["default"],
      },
      { category: [], lowestLevel: "warning", sinks: ["default"] },
    ],
  });
}
