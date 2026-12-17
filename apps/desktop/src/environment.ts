// The only module in the desktop app that reads the environment.
const raw: Readonly<Record<string, string | undefined>> = process.env;

/** The bun that runs the server: BUILDER_BUN, else the one on PATH. */
export function bunExecutable(): string {
  const configured = raw.BUILDER_BUN;
  return configured === undefined || configured === "" ? "bun" : configured;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
]);

/**
 * In development, where the windows load the interface from instead of the server: the Vite dev
 * server, which forwards /api to the server, so an edit shows in the app without a rebuild. The
 * address the windows open carries the boot token, so a packaged app ignores it, and so does any
 * app when it is not on this machine.
 */
export function interfaceOverride(packaged: boolean): URL | undefined {
  const configured = raw.BUILDER_DESKTOP_UI_URL;
  if (packaged || configured === undefined || configured === "")
    return undefined;
  const url = new URL(configured);
  if (LOOPBACK_HOSTS.has(url.hostname)) return url;
  console.warn(
    `BUILDER_DESKTOP_UI_URL is ignored: ${url.hostname} is not this machine.`,
  );
  return undefined;
}

/** The app's own environment, which the server inherits. */
export const inheritedEnvironment = raw;
