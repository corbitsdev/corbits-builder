import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type } from "arktype";

const Port = type("string.integer.parse").to("1 <= number.integer <= 65535");
const PortRange = type(/^\d+-\d+$/).pipe((value, ctx) => {
  const [fromText, toText] = value.split("-");
  const from = Number(fromText);
  const to = Number(toText);
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 1 ||
    to > 65535 ||
    from > to
  )
    return ctx.error("a port range like 4100-4119 between 1 and 65535");
  return { from, to };
});
const BooleanFlag = type("'0' | '1' | 'true' | 'false'").pipe(
  (value) => value === "1" || value === "true",
);

const ServerEnv = type({
  "HOST?": "string > 0",
  "PORT?": Port,
  "FILES_PORT?": Port,
  "LIVE_APP_PORTS?": PortRange,
  "BUILDER_DB_PATH?": "string > 0",
  "BUILDER_DATA?": "string > 0",
  "SERVER_PUBLIC_URL?": "string.url",
  "UI_PUBLIC_URL?": "string.url",
  "BETTER_AUTH_SECRET?": "string >= 32",
  "BUILDER_SINGLE_USER?": BooleanFlag,
  "BUILDER_COLLABORATORS?": BooleanFlag,
  // Set by a launcher that runs the server as its child: the closing pipe means the launcher is gone.
  "BUILDER_STOP_ON_STDIN_EOF?": BooleanFlag,
  "CREDENTIAL_ENCRYPTION_KEY?": "string > 0",
  "HF_OAUTH_CLIENT_ID?": "string > 0",
  "BUILDER_ISOLATION?":
    "'auto' | 'seatbelt' | 'docker' | 'apple-container' | 'smolvm'",
});

export type ServerEnvironment = typeof ServerEnv.infer;

const SERVER_ENV_KEYS = [
  "HOST",
  "PORT",
  "FILES_PORT",
  "LIVE_APP_PORTS",
  "BUILDER_DB_PATH",
  "BUILDER_DATA",
  "SERVER_PUBLIC_URL",
  "UI_PUBLIC_URL",
  "BETTER_AUTH_SECRET",
  "BUILDER_SINGLE_USER",
  "BUILDER_COLLABORATORS",
  "BUILDER_STOP_ON_STDIN_EOF",
  "CREDENTIAL_ENCRYPTION_KEY",
  "HF_OAUTH_CLIENT_ID",
  "BUILDER_ISOLATION",
] as const;

// Single validated entry point for reading process environment variables in apps/server.
const raw: Readonly<Record<string, string | undefined>> = process.env;

export function parseServerEnv(
  source: Record<string, string | undefined>,
): ServerEnvironment {
  const input: Record<string, string | undefined> = {};
  for (const key of SERVER_ENV_KEYS) {
    const value = source[key];
    if (value !== undefined && value !== "") input[key] = value;
  }
  const parsed = ServerEnv(input);
  if (parsed instanceof type.errors) {
    throw new Error(`Invalid server environment: ${parsed.summary}`);
  }
  return parsed;
}

export const env: ServerEnvironment = parseServerEnv(raw);

/** How agents are sandboxed: the macOS sandbox unless the environment names another. */
export const ISOLATION_MODE = env.BUILDER_ISOLATION ?? "seatbelt";

/** The home folder of the person the server runs as. */
export const homeDirectory = (): string => homedir();

export function readEnv(name: string): string | undefined {
  return raw[name];
}

export function readPort(name: string, fallback: number): number {
  const value = raw[name];
  if (value === undefined || value === "") return fallback;
  const parsed = Port(value);
  if (parsed instanceof type.errors) {
    throw new Error(`Invalid ${name}: ${parsed.summary}`);
  }
  return parsed;
}

export function defaultDataDirectory(): string {
  if (env.BUILDER_DATA !== undefined) return resolve(env.BUILDER_DATA);
  if (process.platform === "win32") {
    const localAppData = readEnv("LOCALAPPDATA");
    const base =
      localAppData !== undefined && localAppData !== ""
        ? localAppData
        : join(homedir(), "AppData", "Local");
    return join(base, "corbits", "builder");
  }
  if (process.platform === "linux") {
    const xdgDataHome = readEnv("XDG_DATA_HOME");
    const base =
      xdgDataHome !== undefined && xdgDataHome !== ""
        ? xdgDataHome
        : join(homedir(), ".local", "share");
    return join(base, "corbits", "builder");
  }
  return join(homedir(), ".corbits", "builder");
}
