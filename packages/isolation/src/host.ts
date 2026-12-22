import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { type } from "arktype";
import type { Serve, Server } from "bun";
import { isErrnoCode } from "./safe-files.ts";
import {
  arrayFieldError,
  closestCommands,
  commandName,
  OUTPUT_FLAGS,
  positionals,
  toolHelp,
  toolList,
  type HostTool,
} from "./tools.ts";

type Call = typeof CallSchema.infer;
type CallOutput = { out?: string; err?: string; code?: number };
type Input = Record<string, unknown>;
type Parsed =
  | { kind: "input"; input: Input }
  | { kind: "help" }
  | { kind: "error"; message: string };

const CallSchema = type({
  plugin: "string",
  argv: "string[]",
  stdin: "string",
  cwd: "string",
});

const InputSchema = type
  .Record("string", "unknown")
  .narrow((value) => !Array.isArray(value));

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const IPV4_LOOPBACK = "127.0.0.1";
const IPV6_LOOPBACK = "::1";
const LOOPBACK_HOSTS = new Set(["localhost", IPV4_LOOPBACK, IPV6_LOOPBACK]);
const IPV6_UNAVAILABLE = ["EADDRNOTAVAIL", "EAFNOSUPPORT", "EPROTONOSUPPORT"];
const BIND_ATTEMPTS = 3;
const JsonText = type("string.json.parse");

function isHelp(arg: string | undefined) {
  return arg === "--help" || arg === "-h" || arg === "help";
}

function usage(tools: readonly HostTool[]) {
  return `builder <tool> [args] [--field value ...]   builder <tool> --help for its fields\n\nTools:\n${toolList(tools)}`;
}

export function serveLoopback<SocketData = undefined>(
  options: Serve.Options<SocketData> & { port: number; hostname?: string },
) {
  const hostname = options.hostname ?? IPV4_LOOPBACK;
  const loopback = LOOPBACK_HOSTS.has(hostname);
  for (let attempt = 1; ; attempt++) {
    const primary = Bun.serve<SocketData>({
      ...options,
      hostname: loopback ? IPV4_LOOPBACK : hostname,
    });
    let ipv6: Server<SocketData> | undefined;
    try {
      if (loopback) {
        ipv6 = Bun.serve<SocketData>({
          ...options,
          hostname: IPV6_LOOPBACK,
          port: primary.port,
        });
      }
    } catch (cause) {
      if (!IPV6_UNAVAILABLE.some((code) => isErrnoCode(cause, code))) {
        void primary.stop(true);
        // An ephemeral IPv4 port can already be in use on IPv6.
        if (
          options.port === 0 &&
          attempt < BIND_ATTEMPTS &&
          isErrnoCode(cause, "EADDRINUSE")
        )
          continue;
        throw cause;
      }
    }
    return {
      port: primary.port,
      url: primary.url,
      async stop(closeActiveConnections?: boolean): Promise<void> {
        await Promise.all([
          primary.stop(closeActiveConnections),
          ipv6?.stop(closeActiveConnections),
        ]);
      },
    };
  }
}

function parseFlagValue(text: string): unknown {
  const parsed = JsonText(text);
  return parsed instanceof type.errors ? text : parsed;
}

function setPath(input: Input, path: string, value: unknown) {
  const keys = path.split(".");
  if (keys.some((key) => FORBIDDEN_KEYS.has(key))) return;
  const last = keys.pop() ?? path;
  let at = input;
  for (const key of keys) {
    const next = Object.hasOwn(at, key) ? at[key] : undefined;
    const parsed = InputSchema(next);
    at = parsed instanceof type.errors ? (at[key] = {}) : parsed;
  }
  at[last] = value;
}

function parseJsonObject(text: string): Input | string {
  try {
    const parsed = InputSchema(JSON.parse(text));
    if (!(parsed instanceof type.errors)) return parsed;
    return "takes one JSON object";
  } catch {
    return "takes one JSON object";
  }
}

/**
 * The tool's input from its args: JSON as the only argument, or stdin JSON, positionals and flags;
 * `literals` are the args after `--`, positionals whatever they look like. A help flag counts only
 * where a flag can stand, not as another flag's value.
 * node:util parseArgs needs every option declared up front, and dotted flags such as --input.kind
 * name fields no schema lists, so the args are read here.
 */
function parseInput(
  tool: HostTool,
  args: readonly string[],
  literals: readonly string[],
  stdin: string,
): Parsed {
  const [first] = args;
  if (
    args.length === 1 &&
    literals.length === 0 &&
    first?.trim().startsWith("{")
  ) {
    const given = parseJsonObject(first);
    if (typeof given === "string") return { kind: "error", message: given };
    return { kind: "input", input: given };
  }
  const input = stdin.trim() === "" ? {} : parseJsonObject(stdin);
  if (typeof input === "string")
    return { kind: "error", message: `stdin ${input}` };
  const lead = positionals(tool);
  const extra: string[] = [];
  const place = (word: string) => {
    const name = lead.find((field) => input[field] === undefined);
    if (name === undefined) extra.push(word);
    else input[name] = word;
  };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (!arg.startsWith("--")) {
      place(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    const next = args[index + 1];
    if (equals !== -1)
      setPath(input, name, parseFlagValue(arg.slice(equals + 1)));
    else if (next === undefined || next.startsWith("--"))
      setPath(input, name, true);
    else {
      setPath(input, name, parseFlagValue(next));
      index++;
    }
  }
  literals.forEach(place);
  const [unplaced] = extra;
  if (unplaced !== undefined)
    return {
      kind: "error",
      message: `does not take "${unplaced}" here; give fields as --name value`,
    };
  return { kind: "input", input };
}

/** Runs one call from the isolation target against its tool, on the host. */
export async function runCall(
  tools: readonly HostTool[],
  call: Call,
  signal?: AbortSignal,
): Promise<CallOutput> {
  const [name, ...args] = call.argv;
  if (name === undefined || isHelp(name)) return { out: usage(tools) };
  const tool = tools.find(
    (candidate) => candidate.name === name || commandName(candidate) === name,
  );
  if (!tool) {
    const closest = closestCommands(name, tools);
    const hint =
      closest.length > 0
        ? `\n\nClosest valid commands:\n${closest.map((cmd) => `  - ${cmd}`).join("\n")}`
        : "";
    return {
      err: `builder has no command "${name}".${hint}\n\n${usage(tools)}`,
      code: 127,
    };
  }
  if (isHelp(args[0])) return { out: toolHelp(tool) };
  const end = args.includes("--") ? args.indexOf("--") : args.length;
  const options = args.slice(0, end);
  const json = options.includes("--json");
  const fields = options.filter(
    (arg) => !OUTPUT_FLAGS.some((flag) => flag === arg),
  );
  const parsed = parseInput(tool, fields, args.slice(end + 1), call.stdin);
  if (parsed.kind === "help") return { out: toolHelp(tool) };
  if (parsed.kind === "error")
    return {
      err: `builder ${commandName(tool)} ${parsed.message}.\n\n${toolHelp(tool)}`,
      code: 2,
    };
  const { input } = parsed;
  const arrayError = arrayFieldError(tool, input);
  if (arrayError !== undefined) return { err: arrayError, code: 2 };
  try {
    const result = await tool.run(input, { cwd: call.cwd, signal });
    const answer = typeof result === "string" ? { content: result } : result;
    if (json && answer.data === undefined)
      return {
        err: `builder ${commandName(tool)} has no JSON output; run it without --json.`,
        code: 2,
      };
    const out = json ? JSON.stringify(answer.data, null, 2) : answer.content;
    return answer.isError ? { err: out, code: 1 } : { out };
  } catch (cause) {
    // The agent reads this and decides what to do next, so a failed tool is an answer, not a crash.
    return {
      err: cause instanceof Error ? cause.message : String(cause),
      code: 1,
    };
  }
}

function tokenMatches(header: string | null, expected: string): boolean {
  if (header === null) return false;
  const given = Buffer.from(header);
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

function createTargetFetchHandler(options: {
  expectedAuth: string;
  tools: () => readonly HostTool[];
  shown: (text: string) => string;
  requirePostRoot?: boolean;
}) {
  const { expectedAuth, tools, shown, requirePostRoot = false } = options;
  return async (
    request: Request,
    bun: { timeout(req: Request, seconds: number): void },
  ): Promise<Response> => {
    // A tool such as starting a preview may hold its call open for minutes.
    bun.timeout(request, 0);
    if (!tokenMatches(request.headers.get("authorization"), expectedAuth))
      return Response.json({ err: "not allowed", code: 1 }, { status: 401 });
    if (
      requirePostRoot &&
      (request.method !== "POST" || new URL(request.url).pathname !== "/")
    )
      return Response.json(
        { err: "method not allowed", code: 1 },
        { status: 405 },
      );
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return Response.json(
        { err: "invalid JSON body", code: 2 },
        { status: 400 },
      );
    }
    const call = CallSchema(raw);
    if (call instanceof type.errors)
      return Response.json({ err: call.summary, code: 2 }, { status: 400 });
    const { out, err, code } = await runCall(tools(), call, request.signal);
    return Response.json({
      ...(out === undefined ? {} : { out: shown(out) }),
      ...(err === undefined ? {} : { err: shown(err) }),
      code: code ?? 0,
    });
  };
}

/** Listens on a target's socket for calls from the tool executables in it; `shown` writes each answer as the model sees paths. */
export async function serveTarget(
  socket: string,
  token: string,
  tools: () => readonly HostTool[],
  shown: (text: string) => string,
): Promise<{ stop(): Promise<void> }> {
  const socketDir = dirname(socket);
  await mkdir(socketDir, { recursive: true });
  await chmod(socketDir, 0o700);
  await rm(socket, { force: true });
  const server = Bun.serve({
    unix: socket,
    fetch: createTargetFetchHandler({
      expectedAuth: `Bearer ${token}`,
      tools,
      shown,
    }),
  });
  return {
    stop: async () => {
      await server.stop(true);
      await rm(socket, { force: true });
    },
  };
}

export type ServeTargetHttpOptions = {
  hostname?: string;
  containerBridge?: boolean;
  shown?: (text: string) => string;
};

export type HttpTargetHost = {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
};

/**
 * Listens on an ephemeral HTTP port for tool calls from container/VM targets,
 * authenticating every `POST /` request with a per-session 32-byte hex bearer token.
 */
export function serveTargetHttp(
  tools: readonly HostTool[] | (() => readonly HostTool[]),
  options?: ServeTargetHttpOptions,
): Promise<HttpTargetHost> {
  const hostname =
    options?.hostname ?? (options?.containerBridge ? "0.0.0.0" : "127.0.0.1");
  const shown = options?.shown ?? ((text: string) => text);
  const resolveTools = typeof tools === "function" ? tools : () => tools;
  const token = randomBytes(32).toString("hex");
  const server = Bun.serve({
    hostname,
    port: 0,
    fetch: createTargetFetchHandler({
      expectedAuth: `Bearer ${token}`,
      tools: resolveTools,
      shown,
      requirePostRoot: true,
    }),
  });
  const port = server.port;
  if (port === undefined) {
    void server.stop(true);
    return Promise.reject(
      new Error("serveTargetHttp failed to bind an ephemeral port"),
    );
  }
  const url = `http://${hostname}:${String(port)}`;
  return Promise.resolve({
    url,
    port,
    token,
    close: async () => {
      await server.stop(true);
    },
  });
}
