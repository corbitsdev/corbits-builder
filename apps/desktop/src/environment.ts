// The only module in the desktop app that reads the environment.
const raw: Readonly<Record<string, string | undefined>> = process.env;

/** The bun that runs the server: BUILDER_BUN, else the one on PATH. */
export function bunExecutable(): string {
  const configured = raw.BUILDER_BUN;
  return configured === undefined || configured === "" ? "bun" : configured;
}

/**
 * In development, where the windows load the interface from instead of the server: the Vite dev
 * server, which forwards /api to the server, so an edit shows in the app without a rebuild.
 */
export function interfaceOverride(): URL | undefined {
  const configured = raw.BUILDER_DESKTOP_UI_URL;
  return configured === undefined || configured === ""
    ? undefined
    : new URL(configured);
}

/** The app's own environment, which the server inherits. */
export const inheritedEnvironment = raw;
