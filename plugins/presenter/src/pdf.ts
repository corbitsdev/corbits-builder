import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type PdfResult =
  | { ok: true; engine: string }
  | { ok: false; reason: string };

const CHROMIUM_BINS = [
  "chromium",
  "chromium-browser",
  "google-chrome",
  "chrome",
];

const MACOS_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

function findChromium(): string | undefined {
  for (const name of CHROMIUM_BINS) {
    const found = Bun.which(name);
    if (found !== null) return found;
  }
  for (const candidate of MACOS_PATHS) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

interface CommandOutcome {
  ok: boolean;
  stderr: string;
}

const COMMAND_TIMEOUT_MS = 60_000;

async function runCommand(
  cmd: string[],
  timeoutMs = COMMAND_TIMEOUT_MS,
): Promise<CommandOutcome> {
  try {
    const proc = Bun.spawn(cmd, { stdout: "ignore", stderr: "pipe" });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGKILL");
    }, timeoutMs);
    try {
      const [code, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      if (timedOut) {
        return {
          ok: false,
          stderr: `command timed out after ${String(timeoutMs)}ms`,
        };
      }
      return { ok: code === 0, stderr: stderr.trim() };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    return {
      ok: false,
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function printDeckPdf(
  htmlPath: string,
  pdfPath: string,
): Promise<PdfResult> {
  const absHtml = resolve(htmlPath);
  const absPdf = resolve(pdfPath);
  const url = pathToFileURL(absHtml).href;
  const failures: string[] = [];

  const chromium = findChromium();
  if (chromium !== undefined) {
    const result = await runCommand([
      chromium,
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--print-to-pdf=${absPdf}`,
      "--no-pdf-header-footer",
      url,
    ]);
    if (result.ok && existsSync(absPdf))
      return { ok: true, engine: "chromium" };
    failures.push(
      result.stderr !== ""
        ? `chromium failed: ${result.stderr}`
        : "chromium failed without producing a PDF",
    );
  }

  const agentBrowser = Bun.which("agent-browser");
  if (agentBrowser !== null) {
    const session = `presenter-pdf-${crypto.randomUUID().slice(0, 8)}`;
    let opened: CommandOutcome = { ok: false, stderr: "" };
    let printed: CommandOutcome | undefined;
    try {
      opened = await runCommand([
        agentBrowser,
        "--session",
        session,
        "open",
        url,
      ]);
      if (opened.ok) {
        printed = await runCommand([
          agentBrowser,
          "--session",
          session,
          "pdf",
          absPdf,
        ]);
      }
    } finally {
      await runCommand([agentBrowser, "--session", session, "close"]);
    }
    if (printed?.ok === true && existsSync(absPdf)) {
      return { ok: true, engine: "agent-browser" };
    }
    const detail = !opened.ok ? opened.stderr : (printed?.stderr ?? "");
    failures.push(
      detail !== ""
        ? `agent-browser failed: ${detail}`
        : "agent-browser failed without producing a PDF",
    );
  }

  return {
    ok: false,
    reason:
      failures.length > 0
        ? failures.join("; ")
        : "headless Chromium and agent-browser are unavailable; skipped PDF export",
  };
}
