// The only module in the desktop app that reads the environment.
const raw: Readonly<Record<string, string | undefined>> = process.env;

/** The bun that runs the server: BUILDER_BUN, else the one on PATH. */
export function bunExecutable(): string {
  const configured = raw.BUILDER_BUN;
  return configured === undefined || configured === "" ? "bun" : configured;
}

/** The app's own environment, which the server inherits. */
export const inheritedEnvironment = raw;
