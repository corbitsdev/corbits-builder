export function buildDiagnosticSummary(): string {
  const path =
    typeof window !== "undefined" ? window.location.pathname : "unknown";
  const platform =
    typeof navigator !== "undefined" && Boolean(navigator.platform)
      ? navigator.platform
      : "unknown";
  const browser =
    typeof navigator !== "undefined" && navigator.userAgent !== ""
      ? navigator.userAgent
      : "unknown";
  return [
    `Builder: v${__BUILDER_VERSION__}`,
    `Path: ${path}`,
    `Platform: ${platform}`,
    `Browser: ${browser}`,
  ].join("\n");
}
