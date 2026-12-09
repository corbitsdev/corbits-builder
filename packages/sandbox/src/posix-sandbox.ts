import type { Stats } from "node:fs";
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { isIP } from "node:net";
import { homedir, tmpdir } from "node:os";
import {
  SandboxManager,
  SandboxRuntimeConfigSchema,
} from "@anthropic-ai/sandbox-runtime";
import { type } from "arktype";
import { getLogger } from "@intx/log";
import { hasCode } from "@intx/types/has-code";
import { type ToolCall, ToolResult } from "@intx/types/runtime";
import type { buildPackageLayout } from "./package-layout.ts";
import { COMMAND_PROGRESS_FILE } from "@corbits-builder/schemas/activity";
import type {
  AppRun,
  SandboxToolchains,
} from "@corbits-builder/schemas/installed-workflows";

type PythonProbeResult =
  | { kind: "found"; runtime: PythonRuntime }
  | { kind: "none" }
  | { kind: "transient" };
type PythonRuntime = {
  executable: string;
  readPaths: readonly string[];
};
type SandboxPolicy = ReturnType<typeof SandboxRuntimeConfigSchema.parse>;
// What a log line says about a failure. The host supplies the fields it can safely emit.
export type ErrorFields = {
  code: (error: unknown) => Record<string, unknown>;
  metadata: (error: unknown) => Record<string, unknown>;
};
/** Extra access a platform needs beyond the base policy; it applies on darwin only. */
export type PlatformProfile = {
  readPaths: readonly string[];
  writePaths: readonly string[];
  machServices: readonly string[];
};

const COMMAND_NAME = /^[A-Za-z0-9._-]+$/;
const DEFAULT_ERROR_FIELDS: ErrorFields = {
  code: () => ({}),
  metadata: (error) => {
    if (error instanceof Error)
      return { errorType: "Error", errorLocations: [] };
    return { errorType: "UnknownError", errorLocations: [] };
  },
};
const EMPTY_PLATFORM_PROFILE: PlatformProfile = {
  readPaths: [],
  writePaths: [],
  machServices: [],
};
// File tools reuse one sandboxed child because they never leave background processes behind.
const FILE_TOOLS = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "grep",
  "search_files",
]);
// macOS /usr/bin/python3 is an xcrun shim that reads /var/select/developer_dir (denied inside Seatbelt).
const MACOS_PYTHON_CANDIDATES = [
  "/usr/bin/python3",
  "/opt/homebrew/bin/python3",
  "/usr/local/bin/python3",
] as const;
const MAX_PROGRESS_LINE = 200;
// Caps an unfinished log line without a newline so progress bars cannot grow memory without bound.
const MAX_UNBOUNDED_LINE_BYTES = 64 * 1024;
// Set only for hub-owned commands so agent commands do not emit progress lines into tool output.
const PROGRESS_ENV = "SB_PROGRESS";
// Progress is read on a poll; writing it more often than this changes nothing the person sees.
const PROGRESS_MIN_INTERVAL_MS = 1_000;
// Marks stderr lines that the sandbox relays as progress instead of keeping them as errors.
const PROGRESS_PREFIX = "progress: ";
const PYTHON_PROBE_ENV = { PATH: "/usr/bin:/bin" } as const;
const PYTHON_PROBE_SCRIPT =
  'import json, os, sys; print(json.dumps({"executable": os.path.realpath(sys.executable), "basePrefix": os.path.realpath(sys.base_prefix)}))';
const PYTHON_PROBE_TIMEOUT_MS = 3_000;
const PythonRuntimeInfo = type({
  executable: "string > 0",
  basePrefix: "string > 0",
});
// Read-only file tools can run concurrently without conflicting with each other.
const READ_TOOLS = new Set(["read_file", "grep", "search_files"]);
// Allowlist only standard system, Xcode/CLT, framework, and Homebrew Python roots so probe output cannot expose broad host trees.
const SAFE_MACOS_PYTHON_ROOTS = [
  /^\/Applications\/Xcode[^/]*\.app\/Contents\/Developer\//,
  /^\/Library\/Developer\/CommandLineTools\//,
  /^\/Library\/Frameworks\/Python\.framework\//,
  /^\/System\/Library\/Frameworks\/Python\.framework\//,
  /^\/opt\/homebrew\/Cellar\/python[^/]*\//,
  /^\/opt\/homebrew\/opt\/python[^/]*\//,
  /^\/usr\/local\/Cellar\/python[^/]*\//,
  /^\/usr\/local\/opt\/python[^/]*\//,
] as const;

const log = getLogger(["corbits-builder", "hub", "posix-sandbox"]);

/** Where a command's latest word about itself sits: beside the workspace, out of the sandbox's reach. */
const progressFile = (workspace: string) =>
  join(dirname(workspace), COMMAND_PROGRESS_FILE);

/**
 * Records what a long command in the workspace is doing now, for the hub to show the person. A
 * note that cannot be written costs the person a line, never the command, so it is logged instead.
 */
export async function noteCommandProgress(
  workspace: string,
  line: string,
  errorFields: ErrorFields = DEFAULT_ERROR_FIELDS,
) {
  try {
    await writeFile(
      progressFile(workspace),
      JSON.stringify({
        line: line.replace(/\s+/g, " ").trim().slice(0, MAX_PROGRESS_LINE),
        at: new Date().toISOString(),
      }),
    );
  } catch (error) {
    log.warn("Command progress could not be noted", {
      workspace,
      ...errorFields.metadata(error),
    });
  }
}

/** Forgets the command's progress once it has ended. */
export async function clearCommandProgress(
  workspace: string,
  errorFields: ErrorFields = DEFAULT_ERROR_FIELDS,
) {
  try {
    await rm(progressFile(workspace), { force: true });
  } catch (error) {
    log.warn("Command progress could not be cleared", {
      workspace,
      ...errorFields.metadata(error),
    });
  }
}

/**
 * Yields completed lines from a byte stream. Pipes can split a line across arbitrary chunk
 * boundaries, so incomplete tails wait for the next newline. Throws when a line exceeds maxBytes.
 */
async function* readLines(
  stream: ReadableStream<Uint8Array>,
  maxBytes?: number,
) {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    const text = decoder.decode(chunk, { stream: true });
    const end = text.lastIndexOf("\n");
    if (end === -1) {
      pending += text;
    } else {
      const done = (pending + text.slice(0, end)).split("\n");
      pending = text.slice(end + 1);
      for (const line of done) {
        if (maxBytes !== undefined && Buffer.byteLength(line) > maxBytes)
          throw new BuildExecutionError("tool_output_limit_exceeded");
        yield line;
      }
    }
    if (maxBytes !== undefined) {
      if (Buffer.byteLength(pending) > maxBytes)
        throw new BuildExecutionError("tool_output_limit_exceeded");
    } else if (Buffer.byteLength(pending) > MAX_UNBOUNDED_LINE_BYTES) {
      yield pending;
      pending = "";
    }
  }
  pending += decoder.decode();
  if (pending !== "") {
    if (maxBytes !== undefined && Buffer.byteLength(pending) > maxBytes)
      throw new BuildExecutionError("tool_output_limit_exceeded");
    yield pending;
  }
}

/**
 * Relays a command's progress lines to the hub as they arrive and keeps the rest of its stderr
 * for a failure. A progress line is noted at most once a second, since it is read on a poll.
 */
async function relayStderr(
  stderr: ReadableStream<Uint8Array>,
  workspace: string,
  errors: string[],
  errorFields: ErrorFields,
) {
  let noted = 0;
  for await (const line of readLines(stderr)) {
    if (!line.startsWith(PROGRESS_PREFIX)) {
      errors.push(line);
      continue;
    }
    const now = Date.now();
    if (now - noted < PROGRESS_MIN_INTERVAL_MS) continue;
    noted = now;
    await noteCommandProgress(
      workspace,
      line.slice(PROGRESS_PREFIX.length),
      errorFields,
    );
  }
}

export type BuildPackageLayout = Awaited<ReturnType<typeof buildPackageLayout>>;
// The program running in the workspace: its command, the address its port answers on, the port each
// variable was given, whether it runs, whether it printed its waitFor line, and its recent output.
// stopped names the workspace whose script failed while the rest kept running, as `bun --filter`
// names it; a script that finished cleanly, such as a build step, stopped nothing.
export type DevApp = {
  command: string;
  url: string;
  ports: Record<string, number>;
  running: boolean;
  ready: boolean;
  log: string[];
  stopped?: string;
};
// What runs, and whether its address serves a page the page watcher keeps open.
export type Running = { run: AppRun; page: boolean };

export interface BuildExecutionPolicy {
  commandTimeoutMs: number;
  maxToolResultBytes: number;
}
export class BuildExecutionError extends Error {}
export const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
// `bun --filter`'s line when one workspace's script fails: "@app/server dev: Exited with code 1".
const PART_EXITED = /^(\S+) \S+: Exited with code [1-9]\d*$/;
const PART_LINE = /^(\S+) \S+: (.*)$/;
// Changes the app makes itself, or that a restart would not pick up.
export const IGNORED_CHANGES =
  /(^|[/\\])(node_modules|\.git|dist|\.builder)([/\\]|$)/;
// A line the dev app prints when something broke: Bun's "error: …", a thrown TypeError, Vite's
// "Internal server error" or "Pre-transform error", or a workspace's dev script exiting.
const COMPLAINT =
  /(^|[\s\]])(\w*Error|error|Uncaught|Unhandled)\b|Exited with code [1-9]/;
// Bun prints the source lines and a caret before its error, then the frame after it.
const SOURCE_LINE = /^\s*(\d+ \||\^)/;
const FRAME = /^\s*at\s/;
// Node's own frames, and the bare "Error" Vite prints before them, locate nothing in the app.
const RUNTIME_FRAME = /\((internal|node):/;
const BARE_ERROR = /^\s*\w*Error:?\s*$/;
// Vite stamps its own lines with the time of day.
const TIME_OF_DAY = /^\d{1,2}:\d{2}:\d{2}\s*([AP]M)?\s*/;
const MAX_COMPLAINTS = 5;
// Several installs in a row restart the app once, then at most this often.
const RESTART_COOLDOWN_MS = 5_000;
const PageError = type({ detail: "string" });

function parseToolResult(line: string): ToolResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new BuildExecutionError("invalid_native_tool_result");
    throw error;
  }
  const result = ToolResult(parsed);
  if (result instanceof type.errors)
    throw new BuildExecutionError("invalid_native_tool_result");
  return result;
}
// The macOS sandbox profile has no mach-lookup for com.apple.FSEvents, so Vite's watcher never
// hears a write, and chokidar keeps FSEvents even under CHOKIDAR_USEPOLLING. The starter's Vite
// config polls when given WATCH_POLL_MS, which stays inside the read policy; bun --watch uses
// kqueue and needs neither.
const MACOS_WATCH_POLLING = { WATCH_POLL_MS: "300" };
const SANDBOX_RUNTIME_VERSION = "0.0.81";
// Hash these build options so flag changes invalidate cached executables.
const COMMAND_BUILD = {
  minify: true,
  autoloadDotenv: false,
  autoloadBunfig: false,
};
const CURRENT_UID = process.getuid?.();
// Hard-links require the same filesystem as shim folders; macOS Seatbelt denies reads here.
export const COMMAND_CACHE = commandCacheDir(CURRENT_UID);
// Where the sandbox allows Unix sockets: for the browser, and on Linux for the app's relays.
const needsSockets = (options: { browser?: boolean; app?: boolean }) =>
  options.browser === true ||
  (options.app === true && process.platform === "linux");
const allowsLinuxUnixSockets = (
  sockets: string | undefined,
  browsers: string | undefined,
) =>
  process.platform === "linux" &&
  (sockets !== undefined || browsers !== undefined);
// srt's manager is process-global. A second job must use another sidecar
// process; it cannot silently replace the policy protecting a running job.
let leased = false;

/**
 * How the dev app is reached from outside its wrap. On macOS every wrap shares the host's loopback,
 * so the app's own port serves. On Linux every wrap has a loopback of its own, so the app is reached
 * through a Unix socket in the sockets folder: a relay inside the app's wrap serves the socket, a
 * relay in this process serves the socket on a port of its own, and a relay inside every other wrap
 * serves it on that same port, so one URL holds for the hub, the browser and the page watcher
 * alike. The port is picked once and kept across restarts of the app, which the browser outlives.
 */
type AppRelay = {
  /** Picks the relayed port, once. */
  reserve(): Promise<void>;
  /** The app's URL as every party reaches it, given the port its client listens on. */
  url(clientPort: number): string;
  /** The prefix for the app's own wrap: serves its client port on the socket. */
  serve(clientPort: number): string;
  /** A command for any other wrap, prefixed to serve the socket on the relayed port there. */
  into(command: string): string;
  /** Serves the socket on the relayed port in this process, for the hub. */
  start(): Promise<void>;
  stop(): Promise<void>;
};

const LINUX_RELAY_BINDS = [
  "--new-session",
  "--die-with-parent",
  "--unshare-user",
  "--unshare-pid",
  "--ro-bind",
  "/usr",
  "/usr",
  "--ro-bind",
  "/bin",
  "/bin",
  "--ro-bind",
  "/lib",
  "/lib",
  "--ro-bind-try",
  "/lib64",
  "/lib64",
] as const;

function createAppRelay(sockets: string | undefined): AppRelay {
  const socat = process.platform === "linux" ? Bun.which("socat") : null;
  const bwrap = process.platform === "linux" ? Bun.which("bwrap") : null;
  if (sockets === undefined || socat === null || bwrap === null)
    return {
      reserve: async () => undefined,
      url: (clientPort) => `http://127.0.0.1:${String(clientPort)}`,
      serve: () => "",
      into: (command) => command,
      start: async () => undefined,
      stop: async () => undefined,
    };
  const socket = join(sockets, "app.sock");
  const quiet = ">/dev/null 2>&1 & ";
  let port: number | undefined;
  let child: Bun.Subprocess | undefined;
  const listen = () =>
    `TCP-LISTEN:${String(port)},bind=127.0.0.1,fork,reuseaddr`;
  const stop = async () => {
    if (!child) return;
    const current = child;
    child = undefined;
    current.kill("SIGKILL");
    await current.exited;
  };
  return {
    reserve: async () => {
      port ??= await freePort();
    },
    url: (clientPort) => `http://127.0.0.1:${String(port ?? clientPort)}`,
    serve: (clientPort) =>
      `${quote(socat)} UNIX-LISTEN:${quote(socket)},fork,reuseaddr,unlink-early TCP:127.0.0.1:${String(clientPort)} ${quiet}`,
    into: (command) =>
      port === undefined
        ? command
        : `${quote(socat)} ${listen()} UNIX-CONNECT:${quote(socket)} ${quiet}${command}`,
    start: async () => {
      await stop();
      if (port === undefined) return;
      // Isolate the host relay's filesystem view to the sockets folder so a
      // symlink planted there by the sandboxed app cannot reach host sockets.
      child = Bun.spawn(
        [
          bwrap,
          ...LINUX_RELAY_BINDS,
          "--bind",
          sockets,
          sockets,
          "--",
          socat,
          listen(),
          `UNIX-CONNECT:${socket}`,
        ],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        },
      );
    },
    stop,
  };
}
// What bun, sh, curl, unzip and Chrome's headless shell load to run; nothing here holds user data.
const SYSTEM_READ_PATHS =
  process.platform === "darwin"
    ? [
        "/usr",
        "/bin",
        "/sbin",
        "/System",
        "/dev",
        // The /etc, /tmp and /var links alone, so paths through them resolve; Bun's WebView fails
        // to start Chrome without /tmp. /bin/sh reads which shell it is from select.
        "/etc",
        "/tmp",
        "/var",
        "/private/var/select/sh",
        "/private/etc/ssl",
        "/private/etc/hosts",
        "/private/etc/localtime",
        "/private/etc/resolv.conf",
        "/private/var/run/resolv.conf",
        "/private/var/db/timezone",
      ]
    : [
        "/usr",
        "/bin",
        "/sbin",
        "/lib",
        "/lib64",
        "/etc",
        "/dev",
        "/proc",
        "/sys",
      ];

// srt asks with the host as the client spelled it but dials its canonical form, and checks resolved
// addresses only for names, never for IP literals or localhost. So a host passes only when its
// canonical form, as WHATWG URL parsing gives it (127.1, 2130706433 and 0x7f.1 are all 127.0.0.1),
// is a public name.
export function publicHostName(host: string): boolean {
  let name: string;
  try {
    name = new URL(`http://${host}/`).hostname.toLowerCase().replace(/\.$/, "");
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return false;
  }
  return (
    name.length > 0 &&
    !name.startsWith("[") &&
    isIP(name) === 0 &&
    name !== "localhost" &&
    !name.endsWith(".localhost")
  );
}

// macOS answers EPERM, not ESRCH, when every member of the group is an unreaped zombie.
function isGroupGone(error: unknown) {
  return hasCode(error) && (error.code === "ESRCH" || error.code === "EPERM");
}

// Playwright launches Chrome with its own sandbox off; the macOS sandbox profile lets no process
// register Mach services, so Chrome also runs as one process, as check-app runs it.
const BROWSER_CONFIG = JSON.stringify({
  browser: { launchOptions: { args: ["--single-process", "--no-zygote"] } },
});

async function freePort(): Promise<number> {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined)
    throw new BuildExecutionError("sandbox_port_unavailable");
  return port;
}

// A stopped app's sockets close as its processes die, a moment after its wrapper exits.
async function becomesFree(port: number): Promise<boolean> {
  for (let tries = 0; tries < 10; tries++) {
    try {
      const probe = Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: () => new Response(),
      });
      await probe.stop(true);
      return true;
    } catch (error) {
      if (!hasCode(error) || error.code !== "EADDRINUSE") throw error;
    }
    await Bun.sleep(100);
  }
  return false;
}

async function isReachable(url: string): Promise<boolean> {
  try {
    await fetch(url);
    return true;
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
}

function withAllUnixSockets(policy: SandboxPolicy): SandboxPolicy {
  const copy = structuredClone(policy);
  copy.network.allowAllUnixSockets = true;
  return copy;
}

// Runs work once every earlier call has settled; their failures belong to their own callers.
async function after<T>(
  earlier: readonly Promise<unknown>[],
  work: () => Promise<T>,
): Promise<T> {
  await Promise.allSettled(earlier);
  return work();
}

// The call queue waits on this so it does not keep each call's result in memory.
async function settled(promise: Promise<unknown>): Promise<void> {
  await Promise.allSettled([promise]);
}

async function configureLinuxBridgeSockets(policy: SandboxPolicy) {
  if (process.platform !== "linux") return;
  await SandboxManager.waitForNetworkInitialization();
  const bridges = new Set(
    [
      SandboxManager.getLinuxHttpSocketPath(),
      SandboxManager.getLinuxSocksSocketPath(),
    ].filter((path): path is string => path !== undefined),
  );
  if (bridges.size) {
    policy.filesystem.allowRead?.push(...bridges);
    SandboxManager.updateConfig(policy);
  }
}

// What a command finds in the sandbox, as the executor below sets it up: the shims and Bun ahead of
// the system's folders on PATH, writes only in the workspace and its home, which is also TMPDIR.
// macOS's mktemp takes its folder from the system rather than TMPDIR, so it needs a template.
export const SANDBOX_SHELL =
  'Commands run in a sandbox with Bun and no Node: node runs Bun, and npm and npx are not there. A command writes only inside the workspace and $HOME, which is also $TMPDIR; /tmp is not writable, so give mktemp a template there, such as mktemp "$TMPDIR/x.XXXXXX".';

// Whether a path is the folder or inside it.
const contains = (parent: string, path: string) => {
  const tail = relative(parent, path);
  return tail === "" || (tail !== ".." && !tail.startsWith(`..${sep}`));
};

// undefined = not probed yet; null = probed and no safe Python runtime found.
let macOsPython: PythonRuntime | null | undefined;
let macOsPythonPending: Promise<PythonRuntime | null> | undefined;

function isSafeRuntimePath(path: string): boolean {
  return SAFE_MACOS_PYTHON_ROOTS.some((root) => root.test(path));
}

async function isSafePythonCandidate(candidate: string): Promise<boolean> {
  if (candidate === "/usr/bin/python3") return true;
  try {
    return isSafeRuntimePath(await realpath(candidate));
  } catch {
    return false;
  }
}

async function runPythonProbe(candidate: string): Promise<PythonProbeResult> {
  if (!(await isSafePythonCandidate(candidate))) return { kind: "none" };
  let child: Bun.Subprocess<"ignore", "pipe", "ignore">;
  try {
    // -I ignores PYTHONPATH, PYTHONHOME, cwd, and user site hooks; -S skips global sitecustomize/.pth.
    child = Bun.spawn([candidate, "-I", "-S", "-c", PYTHON_PROBE_SCRIPT], {
      cwd: "/",
      env: PYTHON_PROBE_ENV,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return { kind: "none" };
    return { kind: "transient" };
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, PYTHON_PROBE_TIMEOUT_MS);
  try {
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    if (timedOut) return { kind: "transient" };
    if (exitCode !== 0) return { kind: "none" };
    const runtime = await parsePythonRuntime(stdout.trim());
    if (runtime === undefined) return { kind: "none" };
    return { kind: "found", runtime };
  } catch {
    child.kill("SIGKILL");
    return { kind: "transient" };
  } finally {
    clearTimeout(timer);
  }
}

async function parsePythonRuntime(
  stdout: string,
): Promise<PythonRuntime | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const info = PythonRuntimeInfo(parsed);
  if (info instanceof type.errors) return undefined;
  let executable: string;
  let basePrefix: string;
  try {
    executable = await realpath(info.executable);
    basePrefix = await realpath(info.basePrefix);
  } catch {
    return undefined;
  }
  if (!isSafeRuntimePath(executable) || !isSafeRuntimePath(basePrefix))
    return undefined;
  const readPaths = [basePrefix];
  if (!contains(basePrefix, executable)) readPaths.push(executable);
  return { executable, readPaths };
}

async function probeMacOsPython(): Promise<PythonProbeResult> {
  let sawTransient = false;
  for (const candidate of MACOS_PYTHON_CANDIDATES) {
    const result = await runPythonProbe(candidate);
    if (result.kind === "found") return result;
    if (result.kind === "transient") sawTransient = true;
  }
  if (sawTransient) return { kind: "transient" };
  return { kind: "none" };
}

function cachedMacOsPython(): Promise<PythonRuntime | null> {
  if (process.platform !== "darwin") return Promise.resolve(null);
  if (macOsPython !== undefined) return Promise.resolve(macOsPython);
  if (macOsPythonPending === undefined) {
    macOsPythonPending = (async () => {
      try {
        const result = await probeMacOsPython();
        if (result.kind === "found") {
          macOsPython = result.runtime;
          return result.runtime;
        }
        if (result.kind === "none") macOsPython = null;
        return null;
      } finally {
        macOsPythonPending = undefined;
      }
    })();
  }
  return macOsPythonPending;
}

async function installMacOsPythonShim(
  shimDirectory: string,
  forbidden: readonly string[],
): Promise<readonly string[]> {
  const python = await cachedMacOsPython();
  if (python === null) return [];
  const overlaps = python.readPaths.some((path) =>
    forbidden.some((own) => contains(path, own) || contains(own, path)),
  );
  if (overlaps) return [];
  const pythonShim = join(shimDirectory, "python3");
  await writeFile(
    pythonShim,
    `#!/bin/sh\nexec ${quote(python.executable)} "$@"\n`,
  );
  await chmod(pythonShim, 0o755);
  return python.readPaths;
}

export async function toolchainReadPaths(
  toolchains: SandboxToolchains,
  writable: readonly string[],
) {
  if (toolchains.paths.length === 0) return [];
  const protectedPaths = await Promise.all(
    [toolchains.dataDir, ...writable].map((path) => realpath(path)),
  );
  const reads: string[] = [];
  for (const path of toolchains.paths) {
    const resolved = await realpath(path);
    if (
      protectedPaths.some(
        (own) => contains(resolved, own) || contains(own, resolved),
      )
    )
      throw new BuildExecutionError(
        `SANDBOX_TOOLCHAIN_PATHS: ${path} overlaps hub data or a writable folder`,
      );
    reads.push(path, resolved);
  }
  return reads;
}

function commandCacheDir(uid: number | undefined): string {
  if (uid === undefined) return join(tmpdir(), "sb-commands");
  return join(tmpdir(), `sb-commands-${uid}`);
}

function isValidCommandName(name: string): boolean {
  return name !== "." && name !== ".." && COMMAND_NAME.test(name);
}

function isTrustedCacheDir(info: Stats): boolean {
  if (!info.isDirectory() || info.isSymbolicLink()) return false;
  if (CURRENT_UID === undefined) return true;
  return info.uid === CURRENT_UID && (info.mode & 0o777) === 0o700;
}

function isTrustedCacheFile(info: Stats): boolean {
  if (!info.isFile() || info.isSymbolicLink()) return false;
  if (CURRENT_UID === undefined) return true;
  return info.uid === CURRENT_UID && (info.mode & 0o022) === 0;
}

// Reject symlinks or shared folders in tmpdir so another user cannot poison cached executables.
async function trustedCacheDir(dir: string): Promise<boolean> {
  try {
    return isTrustedCacheDir(await lstat(dir));
  } catch (error) {
    if (!hasCode(error) || error.code !== "ENOENT") return false;
  }
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return isTrustedCacheDir(await lstat(dir));
  } catch {
    return false;
  }
}

// Distinguish missing cache entries from untrusted ones so mismatches bypass cache writes too.
async function cacheEntryStatus(
  path: string,
): Promise<"missing" | "trusted" | "untrusted"> {
  try {
    if (isTrustedCacheFile(await lstat(path))) return "trusted";
    return "untrusted";
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return "missing";
    return "untrusted";
  }
}

// Workflow runs use separate processes, so the disk cache persists compiled executables across starts.
// Atomic hard-links prevent partial reads under concurrent starts and keep running sandboxes intact on prune.
async function compileCommand(
  name: string,
  source: string,
  modules: Readonly<Record<string, string>>,
  executable: string,
  binary: string,
) {
  const folder = join(COMMAND_CACHE, name);
  let cached: string | undefined;
  if (
    (await trustedCacheDir(COMMAND_CACHE)) &&
    (await trustedCacheDir(folder))
  ) {
    const version = new Bun.CryptoHasher("sha256")
      .update(
        JSON.stringify([
          Bun.revision,
          executable,
          COMMAND_BUILD,
          source,
          modules,
        ]),
      )
      .digest("hex");
    const candidate = join(folder, `${version}.bin`);
    const status = await cacheEntryStatus(candidate);
    if (status === "trusted") {
      try {
        await link(candidate, binary);
        return;
      } catch (error) {
        if (!hasCode(error) || error.code !== "ENOENT") throw error;
      }
      cached = candidate;
    } else if (status === "missing") {
      cached = candidate;
    }
  }
  const entry = `/${name}.ts`;
  const built = await Bun.build({
    entrypoints: [entry],
    files: { ...modules, [entry]: source },
    target: "bun",
    minify: COMMAND_BUILD.minify,
    compile: {
      outfile: binary,
      executablePath: executable,
      autoloadDotenv: COMMAND_BUILD.autoloadDotenv,
      autoloadBunfig: COMMAND_BUILD.autoloadBunfig,
    },
  });
  if (!built.success)
    throw new BuildExecutionError(
      `command_build_failed:${name} ${built.logs.join("; ")}`,
    );
  if (cached === undefined) return;
  if (
    !(await trustedCacheDir(COMMAND_CACHE)) ||
    !(await trustedCacheDir(folder))
  )
    return;
  try {
    await link(binary, cached);
  } catch (error) {
    if (!hasCode(error) || error.code !== "EEXIST") throw error;
  }
  for (const file of await readdir(folder))
    if (join(folder, file) !== cached)
      await rm(join(folder, file), { force: true });
}

// Compiled binaries hide helper source from agents on macOS, where Seatbelt allows exec without read access.
// A readable shim handles PATH lookup because macOS read-denial also blocks stat metadata.
export async function installCommands(
  shimDirectory: string,
  executable: string,
  commands: Readonly<Record<string, string>>,
  modules: Readonly<Record<string, string>>,
) {
  const executables: string[] = [];
  for (const [name, source] of Object.entries(commands)) {
    if (!isValidCommandName(name))
      throw new BuildExecutionError("invalid_command_name");
    const binary = join(shimDirectory, `${name}.bin`);
    await compileCommand(name, source, modules, executable, binary);
    const shim = join(shimDirectory, name);
    // srt points TMPDIR at a folder it does not make inside the sandbox's own /tmp, and Bun's
    // WebView cannot start Chrome without a temp folder.
    await writeFile(
      shim,
      `#!/bin/sh\n[ -z "$TMPDIR" ] || mkdir -p -- "$TMPDIR"\nexec ${quote(binary)} "$@"\n`,
    );
    await chmod(shim, 0o755);
    executables.push(binary);
  }
  return executables;
}

export type ReplayExecutorFactory = (
  workspace: string,
  options: Parameters<typeof createSandboxExecutor>[3],
) => ReturnType<typeof createSandboxExecutor>;

export async function createPosixBuildExecutor(
  ...args: Parameters<typeof createSandboxExecutor>
) {
  const [workspace, , , options] = args;
  if (options?.toolchains?.replay) {
    const replay: { createReplayExecutor: ReplayExecutorFactory } =
      await import(options.toolchains.replay);
    return replay.createReplayExecutor(workspace, options);
  }
  return createSandboxExecutor(...args);
}

export function platformAccess(
  profile: PlatformProfile,
  platform: NodeJS.Platform,
) {
  if (platform !== "darwin") return EMPTY_PLATFORM_PROFILE;
  return profile;
}

// Non-public IP ranges blocked for DNS-resolved hosts (LAN, CGNAT/Tailscale, cloud metadata, loopback, link-local).
export const DENIED_RESOLVED_ADDRESSES: readonly string[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "127.0.0.0/8",
  "fc00::/7",
  "fe80::/10",
  "::1/128",
];

function requireSandboxRuntime(layout: BuildPackageLayout) {
  if (layout.runtimeVersion !== SANDBOX_RUNTIME_VERSION)
    throw new BuildExecutionError(
      `sandbox_unavailable:runtime_version ${layout.runtimeVersion}`,
    );
  if (!SandboxManager.isSupportedPlatform())
    throw new BuildExecutionError(
      `sandbox_unavailable:platform ${process.platform}`,
    );
  const dependencies = SandboxManager.checkDependencies({
    command: layout.ripgrepPath,
  });
  if (dependencies.errors.length)
    throw new BuildExecutionError(
      `sandbox_unavailable:dependencies ${dependencies.errors.join("; ")}`,
    );
}

async function createSandboxExecutor(
  workspace: string,
  limits: BuildExecutionPolicy,
  layout: BuildPackageLayout,
  options: {
    openNetwork?: boolean;
    // Public domains allowed when openNetwork is false (for example, the runtime's package registry).
    allowedDomains?: readonly string[];
    // Extra commands on PATH, each a Bun script kept beside the shims where the sandbox cannot write.
    commands?: Readonly<Record<string, string>>;
    // Modules the commands import, by their path from the root, such as "/steps.ts".
    commandModules?: Readonly<Record<string, string>>;
    // Workspace folders the agent reads but never writes, such as the coder's copy of the design.
    readOnly?: readonly string[];
    // A Bun script that keeps the dev app's page open and prints each error it meets as a JSON line.
    pageWatcher?: string;
    // Whether the agent drives its app in Playwright's browser, which browser() starts.
    browser?: boolean;
    // Whether a program that keeps running runs here, which app() starts.
    app?: boolean;
    // The shared Chrome install, which the sandbox reads through $HOME/browsers but never writes.
    browsers?: string | undefined;
    // Toolchain folders the operator lets every build read but never write (SANDBOX_TOOLCHAIN_PATHS).
    toolchains?: SandboxToolchains;
    // Playwright MCP arguments that confine the browser; the host owns which origins it may reach.
    browserArgs?: readonly string[];
    // What log lines say about a failure; the host passes the fields it may emit.
    errorFields?: ErrorFields;
    // Extra reads, writes and mach services for a platform such as Xcode work; darwin only, empty by default.
    platformProfile?: PlatformProfile;
  } = {},
) {
  const errorFields = options.errorFields ?? DEFAULT_ERROR_FIELDS;
  const platform = platformAccess(
    options.platformProfile ?? EMPTY_PLATFORM_PROFILE,
    process.platform,
  );
  if (leased) throw new BuildExecutionError("sandbox_already_leased");
  for (const value of [limits.commandTimeoutMs, limits.maxToolResultBytes])
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new BuildExecutionError(
        "explicit_positive_execution_limits_required",
      );
  leased = true;
  let initialized = false;
  let shimDirectory: string | undefined;
  let sockets: string | undefined;
  let stage = "workspace";
  try {
    const cwd = await realpath(workspace);
    stage = "dependencies";
    const protectedPaths = [
      layout.assetDirectory,
      layout.childPath,
      ...layout.dependencyRoots,
    ];
    if (
      cwd === homedir() ||
      cwd === "/" ||
      protectedPaths.some((path) => contains(cwd, path) || contains(path, cwd))
    )
      throw new BuildExecutionError("owned_build_workspace_required");
    const executable = await realpath(process.execPath);
    // Standard `#!/usr/bin/env node` launchers must resolve inside the sandbox,
    // which has no Node, and the hub's Bun need not be named `bun` (npm installs
    // it as bun.exe); hub-owned shims on PATH run both with the hub's Bun.
    shimDirectory = await realpath(await mkdtemp(join(tmpdir(), "sb-shim-")));
    for (const name of ["node", "bun"]) {
      const shim = join(shimDirectory, name);
      await writeFile(
        shim,
        `#!/bin/sh\nexec ${quote(executable)} --no-env-file "$@"\n`,
      );
      await chmod(shim, 0o755);
    }
    // Resolve workspace packages before isolation: Bun's runtime lookup scans repository paths
    // the sandbox must keep hidden. The bundled runner needs no host package discovery.
    const toolChild = join(shimDirectory, "posix-child.js");
    const toolBuild = await Bun.build({
      entrypoints: [layout.childPath],
      outdir: shimDirectory,
      naming: "posix-child.js",
      target: "bun",
      conditions: ["intx-src"],
      packages: "bundle",
      minify: true,
    });
    if (!toolBuild.success)
      throw new BuildExecutionError(
        `tool_runner_build_failed: ${toolBuild.logs.join("; ")}`,
      );
    const executables = await installCommands(
      shimDirectory,
      executable,
      options.commands ?? {},
      options.commandModules ?? {},
    );
    const pageWatcher = join(shimDirectory, "watch-page.ts");
    if (options.pageWatcher) await writeFile(pageWatcher, options.pageWatcher);
    const rg = layout.ripgrepPath;
    requireSandboxRuntime(layout);
    // Bun's install cache and Library go to HOME; keeping that beside the
    // workspace leaves the app tree holding only what the coder wrote.
    const home = join(dirname(cwd), "home");
    await mkdir(home, { recursive: true });
    // A home set up before the install was shared holds its own copy of Chrome here.
    await rm(join(home, "browsers"), { recursive: true, force: true });
    if (options.browsers)
      await symlink(options.browsers, join(home, "browsers"));
    // Playwright's MCP server always serves its browser on a Unix socket, which the sandbox allows
    // only here. Under /tmp, as a socket's path fits in 104 bytes on macOS. On Linux the dev app is
    // reached through a socket here too, since every wrap there has a loopback of its own.
    if (needsSockets(options))
      sockets = await realpath(await mkdtemp("/tmp/sb-browser-"));
    const writable = [cwd, home, ...(sockets ? [sockets] : [])];
    const toolchains = options.toolchains
      ? await toolchainReadPaths(options.toolchains, writable)
      : [];
    const pythonReadPaths = await installMacOsPythonShim(shimDirectory, [
      ...writable,
      ...protectedPaths,
      shimDirectory,
      COMMAND_CACHE,
      ...(options.toolchains?.dataDir ? [options.toolchains.dataDir] : []),
    ]);
    let allowedDomains: string[] = [];
    if (!options.openNetwork && options.allowedDomains) {
      allowedDomains = [...options.allowedDomains];
    }
    const denyRead = ["/", join(cwd, "**/.env"), join(cwd, "**/.env.*")];
    if (process.platform === "darwin")
      denyRead.push(...executables, COMMAND_CACHE);
    stage = "policy";
    const policy = SandboxRuntimeConfigSchema.parse({
      filesystem: {
        // Reads are default-deny: the host's homes, projects, hub data and other workspaces stay
        // hidden, and only the system runtime and this job's own trees are re-opened.
        denyRead,
        allowRead: [
          ...SYSTEM_READ_PATHS,
          cwd,
          executable,
          shimDirectory,
          ...layout.dependencyRoots,
          ...toolchains,
          ...pythonReadPaths,
          home,
          ...(options.browsers ? [options.browsers] : []),
          ...(sockets ? [sockets] : []),
          ...platform.readPaths,
        ],
        allowWrite: [...writable, ...platform.writePaths],
        denyWrite: [
          ...protectedPaths,
          shimDirectory,
          "/tmp/claude",
          "/private/tmp/claude",
          ...(options.readOnly ?? []).map((path) => join(cwd, path)),
        ],
      },
      network: {
        allowedDomains,
        deniedDomains: [],
        allowUnixSockets: sockets ? [sockets] : [],
        allowLocalBinding: true,
        allowMachLookup: [...platform.machServices],
        deniedResolvedAddresses: [...DENIED_RESOLVED_ADDRESSES],
      },
      mandatoryDenySearchDepth: 5,
      ripgrep: { command: rg },
    });
    stage = "initialize";
    // srt rejects a bare "*" allow entry, so its ask callback opens the network.
    await SandboxManager.initialize(
      policy,
      options.openNetwork
        ? async ({ host }) => publicHostName(host)
        : undefined,
    );
    initialized = true;
    // On Linux srt relays the sandbox's proxy ports to the host over Unix sockets in the host's temp
    // folder, which the default-deny read policy hides; srt binds them before that deny lands, so
    // every connection through the proxy was reset. Named in allowRead, they are bound back over it.
    await configureLinuxBridgeSockets(policy);
    // SRT's Linux wrapper supports exec composition. The namespace owner
    // must be a direct child in the workflow group, so parent death and the
    // native spawner's group cleanup also reach an interrupted tool.
    const linux = process.platform === "linux";
    // SRT's generateProxyEnvVars sets TMPDIR=/tmp/claude inside the sandbox,
    // which does not exist on a clean Linux host; export the sandbox's own
    // writable home as TMPDIR before execing the inner command.
    const wrapShell = async (
      command: string,
      customConfig?: Parameters<typeof SandboxManager.wrapWithSandbox>[2],
      signal?: AbortSignal,
    ) => {
      const wrappedCommand = await SandboxManager.wrapWithSandbox(
        `export TMPDIR=${quote(home)}; ${command}`,
        "/bin/sh",
        customConfig,
        signal,
      );
      return linux ? `exec ${wrappedCommand}` : wrappedCommand;
    };
    stage = "wrap";
    const childCommand = `exec ${[executable, "--no-env-file", toolChild, cwd].map(quote).join(" ")}`;
    const wrapped = await wrapShell(childCommand);
    // Agent tool calls use `wrapped` above with Unix sockets blocked by seccomp;
    // sidecar-owned helpers wrapped below (dev app relay, browser, check-app)
    // need Unix sockets for socat, Playwright and Chrome IPC. srt reads this
    // switch only from its global config and holds the policy given to
    // initialize by reference, so the agent's policy is never edited in place
    // and no agent tool child is wrapped again after this point.
    if (allowsLinuxUnixSockets(sockets, options.browsers)) {
      SandboxManager.updateConfig(withAllUnixSockets(policy));
    }
    // What app() starts again when it is called with nothing to run: the last program it started.
    let lastRun: Running | undefined;
    let devApp:
      | {
          running: Running;
          process: Bun.Subprocess<"ignore", "pipe", "pipe">;
          view: () => DevApp;
          page?: Bun.Subprocess<"pipe", "pipe", "ignore">;
        }
      | undefined;
    // The port each variable was given, kept for every later start so the app's address, the
    // preview and anything the agent wrote down stay right; a port taken meanwhile is replaced.
    const ports = new Map<string, number>();
    const portFor = async (name: string) => {
      const kept = ports.get(name);
      if (kept !== undefined && (await becomesFree(kept))) return kept;
      const taken = new Set(ports.values());
      let port = await freePort();
      while (taken.has(port)) port = await freePort();
      ports.set(name, port);
      return port;
    };
    // What the running app complained of since the agent last heard, each once and newest last.
    const complaints = new Set<string>();
    const complain = (text: string) => {
      const cleaned = text
        .replaceAll(cwd + sep, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300);
      complaints.delete(cleaned);
      complaints.add(cleaned);
      if (complaints.size > MAX_COMPLAINTS)
        complaints.delete(complaints.values().next().value!);
      return cleaned;
    };
    const kill = (child: Bun.Subprocess) => {
      if (linux) {
        // Killing the namespace owner terminates its complete PID namespace;
        // signaling its inherited group would also kill the workflow host.
        child.kill("SIGKILL");
        return;
      }
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (!isGroupGone(error)) throw error;
        child.kill("SIGKILL");
      }
    };
    const childEnv = {
      PATH: `${shimDirectory}:${dirname(executable)}:/usr/local/bin:/usr/bin:/bin`,
      HOME: home,
      TMPDIR: home,
      NO_COLOR: "1",
    };
    const appRelay = createAppRelay(sockets);
    let browser: { process: Bun.Subprocess; url: string } | undefined;
    let browserStarting: Promise<string> | undefined;
    // A turn's tool calls run in parallel; app() calls take turns, so two app_status calls never
    // each start a server and no call answers with the launch of a program it did not ask for.
    let appTurn: Promise<unknown> = Promise.resolve();
    let restarting: Promise<DevApp> | undefined;
    let restartedAt = 0;
    const commands = new Set<Bun.Subprocess>();
    // Every tool child alive now; dispose kills them, so a call in flight fails with sandbox_closed.
    const toolChildren = new Set<Bun.Subprocess>();
    let disposed = false;
    // A sandboxed child that answers tool calls written as NDJSON on stdin and returned on stdout
    // in completion order. Aborting or timing out a call kills the child, since nothing inside it
    // can be cancelled, and any other call on that child fails with tool_child_stopped.
    const startToolChild = () => {
      const child = Bun.spawn(["/bin/sh", "-c", wrapped], {
        cwd,
        env: childEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        detached: !linux,
      });
      toolChildren.add(child);
      // Drained concurrently so a chatty failing child cannot fill the
      // pipe and block before its own exit status is observed.
      const diagnostics = new Response(child.stderr).text();
      const waiting = new Map<string, PromiseWithResolvers<ToolResult>>();
      let alive = true;
      const fail = (error: unknown) => {
        if (!alive) return;
        alive = false;
        kill(child);
        for (const waiter of waiting.values()) waiter.reject(error);
        waiting.clear();
      };
      const readAnswers = async () => {
        try {
          for await (const line of readLines(
            child.stdout,
            limits.maxToolResultBytes,
          )) {
            const result = parseToolResult(line);
            const waiter = waiting.get(result.callId);
            if (!waiter)
              throw new BuildExecutionError("invalid_native_tool_result");
            waiting.delete(result.callId);
            waiter.resolve(result);
          }
          await child.exited;
          if (!alive) return;
          if (disposed) throw new BuildExecutionError("sandbox_closed");
          // A discarded stderr makes a sandbox refusal indistinguishable
          // from a broken child bundle; surface its tail.
          throw new BuildExecutionError(
            `sandbox_tool_process_failed: ${(await diagnostics).slice(-2000)}`,
          );
        } catch (error) {
          if (disposed) {
            fail(new BuildExecutionError("sandbox_closed"));
          } else if (alive && waiting.size === 0) {
            log.warn("Sandboxed tool child exited while idle", {
              exitCode: child.exitCode,
              ...errorFields.metadata(error),
            });
            fail(error);
          } else if (
            error instanceof BuildExecutionError &&
            error.message === "tool_output_limit_exceeded" &&
            waiting.size > 1
          ) {
            fail(new BuildExecutionError("tool_child_stopped"));
          } else {
            fail(error);
          }
        } finally {
          await child.exited;
          toolChildren.delete(child);
        }
      };
      void readAnswers();
      return {
        alive: () => alive,
        async call(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
          if (!alive) {
            if (disposed) throw new BuildExecutionError("sandbox_closed");
            throw new BuildExecutionError("tool_child_stopped");
          }
          if (waiting.has(call.id))
            throw new BuildExecutionError("duplicate_tool_call_id");
          const waiter = Promise.withResolvers<ToolResult>();
          waiting.set(call.id, waiter);
          const end = (error: unknown) => {
            waiting.delete(call.id);
            if (disposed) {
              waiter.reject(new BuildExecutionError("sandbox_closed"));
            } else {
              waiter.reject(error);
            }
            fail(new BuildExecutionError("tool_child_stopped"));
          };
          const timer = setTimeout(
            () => end(new BuildExecutionError("tool_deadline_exceeded")),
            limits.commandTimeoutMs,
          );
          const abort = () => end(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          try {
            try {
              child.stdin.write(`${JSON.stringify(call)}\n`);
            } catch (error) {
              waiting.delete(call.id);
              if (disposed) throw new BuildExecutionError("sandbox_closed");
              fail(new BuildExecutionError("tool_child_stopped"));
              throw error;
            }
            const [result] = await Promise.all([
              waiter.promise,
              child.stdin.flush(),
            ]);
            return result;
          } catch (error) {
            if (disposed) throw new BuildExecutionError("sandbox_closed");
            fail(new BuildExecutionError("tool_child_stopped"));
            throw error;
          } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
            waiting.delete(call.id);
          }
        },
        async stop() {
          fail(new BuildExecutionError("tool_child_stopped"));
          await child.exited;
        },
      };
    };
    // The file tools share one long-lived child, started again after it stops.
    let fileChild: ReturnType<typeof startToolChild> | undefined;
    // A shell command gets a child of its own, whose process group dies with the call, so nothing
    // it left running in the background outlives it.
    const execute = async (
      call: ToolCall,
      signal: AbortSignal,
    ): Promise<ToolResult> => {
      if (disposed) throw new BuildExecutionError("sandbox_closed");
      signal.throwIfAborted();
      if (FILE_TOOLS.has(call.name)) {
        if (!fileChild?.alive()) fileChild = startToolChild();
        return fileChild.call(call, signal);
      }
      const shell = startToolChild();
      try {
        return await shell.call(call, signal);
      } finally {
        await shell.stop();
      }
    };
    // Interchange runs a turn's tool calls concurrently (INFERENCE.md "Parallel execution"). Reads
    // run together; a write or a shell command waits for every call before it and holds back every
    // call after it, so each call still sees the work of the calls made before it.
    let exclusive: Promise<void> = Promise.resolve();
    const reading = new Set<Promise<void>>();
    const trackRead = async (done: Promise<void>) => {
      reading.add(done);
      await done;
      reading.delete(done);
    };
    const stopApp = async () => {
      if (!devApp) return;
      const { process: child, page } = devApp;
      devApp = undefined;
      kill(child);
      if (page) kill(page);
      await Promise.all([child.exited, page?.exited, appRelay.stop()]);
    };
    const inAppTurn = (work: () => Promise<DevApp>) => {
      const turn = after([appTurn], work);
      appTurn = Promise.allSettled([turn]);
      return turn;
    };
    const ensureApp = async (next?: Running): Promise<DevApp> => {
      if (disposed) throw new BuildExecutionError("sandbox_closed");
      const wanted = next ?? lastRun;
      if (!wanted) throw new BuildExecutionError("nothing_to_run");
      if (
        devApp &&
        devApp.running.run.command === wanted.run.command &&
        devApp.process.exitCode === null &&
        devApp.view().stopped === undefined
      )
        return devApp.view();
      lastRun = wanted;
      const { run, page: watchesPage } = wanted;
      await stopApp();
      const given: Record<string, number> = {};
      for (const name of [run.port, ...run.extraPorts])
        given[name] = await portFor(name);
      const address = given[run.port]!;
      await appRelay.reserve();
      const command = await wrapShell(
        `${appRelay.serve(address)}exec /bin/sh -c ${quote(run.command)}`,
      );
      if (disposed) throw new BuildExecutionError("sandbox_closed");
      const appEnv: Record<string, string> = { ...childEnv };
      for (const [name, port] of Object.entries(given))
        appEnv[name] = String(port);
      if (process.platform === "darwin")
        Object.assign(appEnv, MACOS_WATCH_POLLING);
      const child = Bun.spawn(["/bin/sh", "-c", command], {
        cwd,
        env: appEnv,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        detached: !linux,
      });
      const output: string[] = [];
      let stopped: string | undefined;
      let seen = run.waitFor === undefined;
      const current = () => !disposed && devApp?.process === child;
      const collect = async (stream: ReadableStream<Uint8Array>) => {
        // The last complaint on this stream, which the frame on the next line locates.
        let complaint: string | undefined;
        for await (const line of readLines(stream)) {
          if (!line.trim()) continue;
          if (output.push(line) > 200) output.shift();
          if (run.waitFor !== undefined && line.includes(run.waitFor))
            seen = true;
          // `bun --filter` keeps the other half running when one fails, so the dev server still
          // answers while its API is gone; the next app() call starts the whole app again.
          const exited = PART_EXITED.exec(line);
          if (exited) stopped ??= exited[1];
          if (!current()) continue;
          const match = PART_LINE.exec(line);
          const part = match?.[1] ?? "app";
          const said = match?.[2] ?? line;
          const text = said.replace(TIME_OF_DAY, "");
          if (FRAME.test(text)) {
            if (complaint && !RUNTIME_FRAME.test(text)) {
              complaints.delete(complaint);
              complain(`${complaint} (${text.trim()})`);
            }
            complaint = undefined;
          } else if (
            COMPLAINT.test(text) &&
            !SOURCE_LINE.test(text) &&
            !BARE_ERROR.test(text)
          ) {
            complaint = complain(`${part}: ${text}`);
          } else {
            complaint = undefined;
          }
        }
      };
      void Promise.all([collect(child.stdout), collect(child.stderr)]);
      await appRelay.start();
      // Where the wraps have loopbacks of their own, the relays serve it on one port everywhere.
      const url = appRelay.url(address);
      const view = (): DevApp => {
        const snapshot: DevApp = {
          command: run.command,
          url,
          ports: given,
          running: child.exitCode === null,
          ready: child.exitCode === null && seen,
          log: output.slice(-40),
        };
        if (stopped !== undefined) snapshot.stopped = stopped;
        return snapshot;
      };
      devApp = { running: wanted, process: child, view };
      if (options.pageWatcher && watchesPage) {
        const page = Bun.spawn(
          [
            "/bin/sh",
            "-c",
            await wrapShell(
              appRelay.into(
                `exec ${[executable, "--no-env-file", pageWatcher, url].map(quote).join(" ")}`,
              ),
            ),
          ],
          {
            cwd,
            env: childEnv,
            stdin: "pipe",
            stdout: "pipe",
            stderr: "ignore",
            detached: !linux,
          },
        );
        devApp.page = page;
        async function readPageReports() {
          try {
            for await (const line of readLines(page.stdout)) {
              if (!line.trim() || !current()) continue;
              let parsed: unknown;
              try {
                parsed = JSON.parse(line);
              } catch (error) {
                if (error instanceof SyntaxError) continue;
                throw error;
              }
              const report = PageError(parsed);
              if (!(report instanceof type.errors))
                complain(`page: ${report.detail}`);
            }
          } catch (error) {
            log.warn(
              "Reading the page watcher's output failed",
              errorFields.metadata(error),
            );
          }
        }
        void readPageReports();
      }
      return view();
    };
    const startApp = (next?: Running): Promise<DevApp> =>
      inAppTurn(() => ensureApp(next));
    // Playwright's MCP server for the coder's browser, under the same sandbox as its app and driving
    // the shared Chrome under $HOME/browsers.
    const startBrowser = (): Promise<string> => {
      if (disposed)
        return Promise.reject(new BuildExecutionError("sandbox_closed"));
      if (!sockets)
        return Promise.reject(
          new BuildExecutionError("browser_not_provisioned"),
        );
      if (browser && browser.process.exitCode === null)
        return Promise.resolve(browser.url);
      const launchBrowser = async () => {
        const [chrome] = await Array.fromAsync(
          new Bun.Glob("chrome-headless-shell-*/chrome-headless-shell").scan({
            cwd: join(home, "browsers"),
            absolute: true,
          }),
        );
        if (!chrome)
          throw new BuildExecutionError(
            "browser_unavailable: nothing under $HOME/browsers",
          );
        if (!options.browserArgs)
          throw new BuildExecutionError("browser_args_required");
        const config = join(shimDirectory!, "browser.json");
        await writeFile(config, BROWSER_CONFIG);
        const port = await freePort();
        const argv = [
          executable,
          "--no-env-file",
          layout.browserCli,
          ...options.browserArgs,
          "--port",
          String(port),
          "--executable-path",
          chrome,
          "--config",
          config,
          "--output-dir",
          join(home, "browser"),
        ];
        const child = Bun.spawn(
          [
            "/bin/sh",
            "-c",
            await wrapShell(appRelay.into(`exec ${argv.map(quote).join(" ")}`)),
          ],
          {
            cwd,
            env: { ...childEnv, PWTEST_SOCKETS_DIR: sockets },
            stdin: "ignore",
            stdout: "ignore",
            stderr: "pipe",
            detached: !linux,
          },
        );
        const diagnostics = new Response(child.stderr).text();
        browser = { process: child, url: `http://127.0.0.1:${port}/mcp` };
        const deadline = Date.now() + 30_000;
        while (!(await isReachable(browser.url))) {
          if (child.exitCode !== null || disposed || Date.now() > deadline) {
            kill(child);
            throw new BuildExecutionError(
              `browser_unavailable: ${(await diagnostics).slice(-2000)}`,
            );
          }
          await Bun.sleep(250);
        }
        return browser.url;
      };
      const trackBrowser = async () => {
        try {
          return await launchBrowser();
        } finally {
          browserStarting = undefined;
        }
      };
      browserStarting ??= trackBrowser();
      return browserStarting;
    };
    const reloadPreview = async () => {
      const page = devApp?.page;
      if (page?.exitCode !== null) return;
      try {
        page.stdin.write("reload\n");
        await page.stdin.flush();
      } catch (error) {
        log.warn("Reloading the preview after a write failed", {
          ...errorFields.code(error),
          ...errorFields.metadata(error),
        });
      }
    };
    const executeAndReload = async (call: ToolCall, signal: AbortSignal) => {
      const result = await execute(call, signal);
      if (call.name === "write_file" || call.name === "edit_file")
        void reloadPreview();
      return result;
    };
    return {
      version: SANDBOX_RUNTIME_VERSION,
      run(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
        const isRead = READ_TOOLS.has(call.name);
        let earlier: Promise<unknown>[];
        if (isRead) {
          earlier = [exclusive];
        } else {
          earlier = [exclusive, ...reading];
        }
        const turn = after(earlier, () => executeAndReload(call, signal));
        const done = settled(turn);
        if (isRead) {
          void trackRead(done);
        } else {
          exclusive = done;
          reading.clear();
        }
        return turn;
      },
      /**
       * Runs one of the extra commands in the sandbox beside the agent's own calls, which keep their
       * queue, and resolves with its exit code and output once it ends or signal stops it.
       */
      async command(
        name: string,
        args: readonly string[],
        signal: AbortSignal,
      ) {
        if (disposed) throw new BuildExecutionError("sandbox_closed");
        if (options.commands?.[name] === undefined)
          throw new BuildExecutionError(`unknown_command: ${name}`);
        signal.throwIfAborted();
        const child = Bun.spawn(
          [
            "/bin/sh",
            "-c",
            await wrapShell(
              appRelay.into(
                `exec ${[join(shimDirectory!, name), ...args].map(quote).join(" ")}`,
              ),
            ),
          ],
          {
            cwd,
            env: { ...childEnv, [PROGRESS_ENV]: "1" },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
            detached: !linux,
          },
        );
        commands.add(child);
        const stop = () => kill(child);
        const timer = setTimeout(stop, limits.commandTimeoutMs);
        signal.addEventListener("abort", stop, { once: true });
        // Progress lines are relayed as they arrive; the rest of stderr is kept for a failure.
        const errors: string[] = [];
        const relay = relayStderr(child.stderr, cwd, errors, errorFields);
        try {
          const output = await new Response(child.stdout).text();
          await relay;
          const exitCode = await child.exited;
          // A command that died before printing its checklist would otherwise fail with nothing said.
          const text =
            exitCode === 0
              ? output
              : [output, errors.join("\n").slice(-2000)]
                  .filter((part) => part.trim())
                  .join("\n");
          return { exitCode, output: text.replaceAll(cwd + sep, "") };
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          // Chrome may outlive the command that started it.
          stop();
          commands.delete(child);
          await clearCommandProgress(cwd, errorFields);
        }
      },
      /** What the running app complained of since the last call: its server's errors and its page's. */
      reports() {
        const said = [...complaints];
        complaints.clear();
        return said;
      },
      /**
       * Starts a program that keeps running in the workspace under the same sandbox and keeps it
       * running until dispose or until another is started, which stops it first. Called with
       * nothing to run, it returns the last program started, restarted when it or one of its
       * halves has failed.
       */
      app: startApp,
      /** The coder's browser server's URL, started on first use and again whenever it has exited. */
      browser: startBrowser,
      /** The app's address, state and recent output, or undefined until it is started. */
      appState: (): DevApp | undefined => devApp?.view(),
      /**
       * Starts the running app again so it loads packages installed since it started; calls within
       * the cooldown share one restart. Nothing happens when no app is running.
       */
      restartApp(): Promise<DevApp> | undefined {
        if (!devApp) return undefined;
        restarting ??= (async () => {
          await Bun.sleep(
            Math.max(0, restartedAt + RESTART_COOLDOWN_MS - Date.now()),
          );
          // An install that finishes from here on needs a restart of its own.
          restarting = undefined;
          restartedAt = Date.now();
          return inAppTurn(async () => {
            if (disposed) throw new BuildExecutionError("sandbox_closed");
            await stopApp();
            return ensureApp();
          });
        })();
        return restarting;
      },
      /** Stops everything the sandbox runs; tool calls still in flight fail with sandbox_closed. */
      async dispose() {
        if (disposed) return;
        disposed = true;
        const children = [...toolChildren, ...commands];
        if (browser) children.push(browser.process);
        for (const child of children) kill(child);
        // A launch already under way spawns its app before this stops it.
        await appTurn;
        await stopApp();
        await Promise.all(children.map((child) => child.exited));
        try {
          await SandboxManager.reset();
        } finally {
          leased = false;
          await rm(shimDirectory!, { recursive: true, force: true });
          if (sockets) await rm(sockets, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    if (initialized) await SandboxManager.reset();
    leased = false;
    if (shimDirectory)
      await rm(shimDirectory, { recursive: true, force: true });
    if (sockets) await rm(sockets, { recursive: true, force: true });
    if (
      error instanceof BuildExecutionError &&
      (error.message.startsWith("sandbox_unavailable:") ||
        error.message === "owned_build_workspace_required")
    )
      throw error;
    throw new BuildExecutionError(
      `sandbox_initialization_failed:${stage}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
