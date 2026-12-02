import { writeFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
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
import type { ToolCall, ToolResult } from "@intx/types/runtime";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import type { buildPackageLayout } from "./package-layout.ts";
import { BROWSER_ARGS } from "./browser.ts";
import { shellTimedOut } from "./workspace-paths.ts";
import { COMMAND_PROGRESS_FILE } from "@corbits-builder/schemas/activity";
import type {
  AppRun,
  SandboxToolchains,
} from "@corbits-builder/schemas/installed-workflows";

const log = getLogger(["corbits-builder", "hub", "posix-sandbox"]);

// A command's own word on its progress: a stderr line with this prefix, which the sandbox relays
// to the hub and keeps out of the command's output. Set for commands the hub runs, so a command
// the agent runs itself prints no such lines into what the agent reads.
const PROGRESS_PREFIX = "progress: ";
const PROGRESS_ENV = "SB_PROGRESS";
const MAX_PROGRESS_LINE = 200;
// The agent's tools that change no file, so stopping one mid-work leaves nothing half-written.
const READ_TOOLS = new Set(["read_file", "grep", "glob"]);
// Progress is read on a poll; writing it more often than this changes nothing the person sees.
const PROGRESS_MIN_INTERVAL_MS = 1_000;

/** Where a command's latest word about itself sits: beside the workspace, out of the sandbox's reach. */
const progressFile = (workspace: string) =>
  join(dirname(workspace), COMMAND_PROGRESS_FILE);

/**
 * Records what a long command in the workspace is doing now, for the hub to show the person. A
 * note that cannot be written costs the person a line, never the command, so it is logged instead.
 */
export async function noteCommandProgress(workspace: string, line: string) {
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
      ...requestErrorMetadata(error),
    });
  }
}

/** Forgets the command's progress once it has ended. */
export async function clearCommandProgress(workspace: string) {
  try {
    await rm(progressFile(workspace), { force: true });
  } catch (error) {
    log.warn("Command progress could not be cleared", {
      workspace,
      ...requestErrorMetadata(error),
    });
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
) {
  const decoder = new TextDecoder();
  let pending = "";
  let noted = 0;
  const take = async (line: string) => {
    if (!line.startsWith(PROGRESS_PREFIX)) {
      errors.push(line);
      return;
    }
    const now = Date.now();
    if (now - noted < PROGRESS_MIN_INTERVAL_MS) return;
    noted = now;
    await noteCommandProgress(workspace, line.slice(PROGRESS_PREFIX.length));
  };
  for await (const chunk of stderr) {
    pending += decoder.decode(chunk, { stream: true });
    const end = pending.lastIndexOf("\n");
    if (end === -1) continue;
    const lines = pending.slice(0, end).split("\n");
    pending = pending.slice(end + 1);
    for (const line of lines) await take(line);
  }
  if (pending !== "") await take(pending);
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
// The macOS sandbox profile has no mach-lookup for com.apple.FSEvents, so Vite's watcher never
// hears a write, and chokidar keeps FSEvents even under CHOKIDAR_USEPOLLING. The starter's Vite
// config polls when given WATCH_POLL_MS, which stays inside the read policy; bun --watch uses
// kqueue and needs neither.
const MACOS_WATCH_POLLING = { WATCH_POLL_MS: "300" };
const SANDBOX_RUNTIME_VERSION = "0.0.81";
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
export function isGroupGone(error: unknown) {
  return hasCode(error) && (error.code === "ESRCH" || error.code === "EPERM");
}

// A group can outlive its leader. What is left of it is stopped while it is still on record, so
// nothing it started writes the workspace untracked.
async function forgetGroup(
  child: Bun.Subprocess,
  record: string,
  kill: (child: Bun.Subprocess) => void,
) {
  await child.exited;
  kill(child);
  try {
    await rm(record, { force: true });
  } catch (error) {
    log.warn("Removing the record of a process group failed", {
      ...errorCode(error),
      ...requestErrorMetadata(error),
    });
  }
}

// A record of a process group, in a file named by the group's id. The host reuses an id once its
// group is gone, so the record also holds which boot the group ran under and when its leader
// started: only a group that matches both is the one that was put on record.
export const GroupRecord = type("string.json.parse").to({
  "+": "reject",
  pgid: "number.integer > 1",
  boot: "string > 0",
  started: "string > 0",
});

/**
 * Names the host's current boot, or undefined where the host does not let it be read. No group is
 * then put on record or stopped by its record, since nothing tells this boot's groups from another's.
 */
export async function hostBoot() {
  if (process.platform === "linux")
    return (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  const boot = Bun.spawnSync(["/usr/sbin/sysctl", "-n", "kern.boottime"]);
  if (!boot.success) {
    log.warn("Reading the host's boot time failed: {reason}", {
      reason: boot.stderr.toString().trim(),
    });
    return undefined;
  }
  return boot.stdout.toString().trim();
}

// ps prints the time in the locale's words, so one locale is asked for by every reader.
const ps = (...args: string[]) =>
  Bun.spawnSync(["/bin/ps", ...args], { env: { LC_ALL: "C" } })
    .stdout.toString()
    .split("\n");

/** When the process started, as ps prints it, or the empty string once the process is gone. */
export function processStart(pid: number) {
  return ps("-o", "lstart=", "-p", String(pid)).join("").trim();
}

/** The processes still in a group, each with when it started as ps prints it. */
export function groupMembers(pgid: number) {
  const members: { pid: number; started: string }[] = [];
  for (const line of ps("-ax", "-o", "pid=,pgid=,lstart=")) {
    const row = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line);
    if (row?.[1] && row[3] && Number(row[2]) === pgid)
      members.push({ pid: Number(row[1]), started: row[3] });
  }
  return members;
}

// Off Linux each child leads a process group of its own, which outlives this process when it is
// killed. Each group is put on record in the folder from its start to its leader's exit, so the
// next run to take the workspace stops any that was left running. A child that cannot be put on
// record is stopped.
async function groupRecorder(
  folder: string | undefined,
  kill: (child: Bun.Subprocess) => void,
) {
  if (!folder || process.platform === "linux") return () => undefined;
  await mkdir(folder, { recursive: true });
  const boot = await hostBoot();
  return (child: Bun.Subprocess) => {
    const record = join(folder, String(child.pid));
    try {
      const started = processStart(child.pid);
      // A leader that already ended has no start to tell its group by, and what is left of the
      // group is stopped below.
      if (started && boot)
        writeFileSync(
          record,
          JSON.stringify({ pgid: child.pid, boot, started }),
        );
    } catch (error) {
      kill(child);
      throw error;
    }
    void forgetGroup(child, record, kill);
  };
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

async function configureLinuxBridgeSockets(
  policy: ReturnType<typeof SandboxRuntimeConfigSchema.parse>,
) {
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
    // A folder out of the sandbox's reach that holds a record of each process group running here.
    groupRecords?: string;
    // Toolchain folders the operator lets every build read but never write (SANDBOX_TOOLCHAIN_PATHS).
    toolchains?: SandboxToolchains;
  } = {},
) {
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
    // An agent that can read check-app's source reads it instead of its own work. Each command is
    // compiled to an executable, which macOS runs with its reads denied (Seatbelt checks
    // process-exec apart from file-read*), so the source never sits where the agent can read it.
    // The denial covers metadata too, which a PATH lookup needs, so a readable shim execs it by its
    // path. A Linux sandbox masks a read-denied file, so there the executable stays readable.
    const executables = Object.keys(options.commands ?? {}).map((name) =>
      join(shimDirectory!, `${name}.bin`),
    );
    for (const [name, source] of Object.entries(options.commands ?? {})) {
      const entry = `/${name}.ts`;
      const binary = join(shimDirectory, `${name}.bin`);
      const built = await Bun.build({
        entrypoints: [entry],
        files: { ...options.commandModules, [entry]: source },
        target: "bun",
        minify: true,
        compile: {
          outfile: binary,
          executablePath: executable,
          autoloadDotenv: false,
          autoloadBunfig: false,
        },
      });
      if (!built.success)
        throw new BuildExecutionError(
          `command_build_failed:${name} ${built.logs.join("; ")}`,
        );
      const shim = join(shimDirectory, name);
      // srt points TMPDIR at a folder it does not make inside the sandbox's own /tmp, and Bun's
      // WebView cannot start Chrome without a temp folder.
      await writeFile(
        shim,
        `#!/bin/sh\n[ -z "$TMPDIR" ] || mkdir -p -- "$TMPDIR"\nexec ${quote(binary)} "$@"\n`,
      );
      await chmod(shim, 0o755);
    }
    const pageWatcher = join(shimDirectory, "watch-page.ts");
    if (options.pageWatcher) await writeFile(pageWatcher, options.pageWatcher);
    const rg = layout.ripgrepPath;
    if (layout.runtimeVersion !== SANDBOX_RUNTIME_VERSION)
      throw new BuildExecutionError(
        `sandbox_unavailable:runtime_version ${layout.runtimeVersion}`,
      );
    if (!SandboxManager.isSupportedPlatform())
      throw new BuildExecutionError(
        `sandbox_unavailable:platform ${process.platform}`,
      );
    const dependencies = SandboxManager.checkDependencies({ command: rg });
    if (dependencies.errors.length)
      throw new BuildExecutionError(
        `sandbox_unavailable:dependencies ${dependencies.errors.join("; ")}`,
      );
    // Bun's install cache and Library go to HOME; keeping that beside the
    // workspace leaves the app tree holding only what the coder wrote. An app's
    // workspace is its project's, so the cache is kept from run to run and no
    // other project's sandbox reads or writes it.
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
    let allowedDomains: string[] = [];
    if (!options.openNetwork && options.allowedDomains) {
      allowedDomains = [...options.allowedDomains];
    }
    stage = "policy";
    const policy = SandboxRuntimeConfigSchema.parse({
      filesystem: {
        // Reads are default-deny: the host's homes, projects, hub data and other workspaces stay
        // hidden, and only the system runtime and this job's own trees are re-opened.
        denyRead: [
          "/",
          join(cwd, "**/.env"),
          join(cwd, "**/.env.*"),
          ...(process.platform === "darwin" ? executables : []),
        ],
        allowRead: [
          ...SYSTEM_READ_PATHS,
          cwd,
          executable,
          shimDirectory,
          ...layout.dependencyRoots,
          ...toolchains,
          home,
          ...(options.browsers ? [options.browsers] : []),
          ...(sockets ? [sockets] : []),
        ],
        allowWrite: writable,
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
    // need Unix sockets for socat, Playwright and Chrome IPC.
    if (allowsLinuxUnixSockets(sockets, options.browsers)) {
      policy.network.allowAllUnixSockets = true;
      SandboxManager.updateConfig(policy);
    }
    let trustedGate: { nonce: string; timeoutMs: number } | undefined;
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
    const recordGroup = await groupRecorder(options.groupRecords, kill);
    const childEnv = {
      PATH: `${shimDirectory}:${dirname(executable)}:/usr/local/bin:/usr/bin:/bin`,
      HOME: home,
      TMPDIR: home,
      NO_COLOR: "1",
    };
    const appRelay = createAppRelay(sockets);
    let browser: { process: Bun.Subprocess; url: string } | undefined;
    let browserStarting: Promise<string> | undefined;
    // A turn's tool calls run in parallel; two app_status calls must not each start a server.
    let devAppStarting: Promise<DevApp> | undefined;
    let restarting: Promise<DevApp> | undefined;
    let restartedAt = 0;
    const commands = new Set<Bun.Subprocess>();
    let disposed = false;
    let running = false;
    // Set for good once a call that changes files ended any way but whole: stopped by its time
    // limit, its command's own or its caller, cut off for its output, or killed. Its files may be
    // half-written.
    let interrupted = false;
    // Interchange runs a turn's tool calls concurrently (INFERENCE.md "Parallel
    // execution"); the sandbox holds one child at a time, so calls queue here.
    let queue: Promise<unknown> = Promise.resolve();
    const execute = async (
      call: ToolCall,
      signal: AbortSignal,
    ): Promise<ToolResult> => {
      if (disposed) throw new BuildExecutionError("sandbox_closed");
      signal.throwIfAborted();
      const gateWrapped = trustedGate
        ? await wrapShell(
            childCommand,
            {
              filesystem: {
                ...policy.filesystem,
                allowWrite: [],
                denyWrite: [
                  ...protectedPaths,
                  "/tmp/claude",
                  "/private/tmp/claude",
                  cwd,
                ],
              },
            },
            signal,
          )
        : wrapped;
      const child = Bun.spawn(["/bin/sh", "-c", gateWrapped], {
        cwd,
        env: childEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        detached: !linux,
      });
      running = true;
      const stop = () => kill(child);
      let timedOut = false;
      // Whether the tool's process ran to its own end and exited cleanly.
      let exitedWhole = false;
      // Whether the tool stopped its own command at the command's time limit.
      let cutShort = false;
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, trustedGate?.timeoutMs ?? limits.commandTimeoutMs);
      signal.addEventListener("abort", stop, { once: true });
      try {
        recordGroup(child);
        child.stdin.write(JSON.stringify(call));
        await child.stdin.end();
        // Drained concurrently so a chatty failing child cannot fill the
        // pipe and block before its own exit status is observed.
        const diagnostics = new Response(child.stderr).text();
        const reader = child.stdout.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            length += next.value.length;
            if (length > limits.maxToolResultBytes) {
              stop();
              throw new BuildExecutionError("tool_output_limit_exceeded");
            }
            chunks.push(next.value);
          }
        } finally {
          reader.releaseLock();
        }
        const code = await child.exited;
        signal.throwIfAborted();
        if (timedOut) throw new BuildExecutionError("tool_deadline_exceeded");
        if (code !== 0)
          throw new BuildExecutionError(
            // A discarded stderr makes a sandbox refusal indistinguishable
            // from a broken child bundle; surface its tail.
            `sandbox_tool_process_failed: ${(await diagnostics).slice(-2000)}`,
          );
        exitedWhole = true;
        const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (
          result.callId !== call.id ||
          typeof result.content !== "string" ||
          (result.isError !== undefined && typeof result.isError !== "boolean")
        )
          throw new BuildExecutionError("invalid_native_tool_result");
        cutShort = shellTimedOut(result);
        return result as ToolResult;
      } finally {
        if ((!exitedWhole || cutShort) && !READ_TOOLS.has(call.name))
          interrupted = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        stop();
        await child.exited;
        running = false;
      }
    };
    const stopApp = async () => {
      if (!devApp) return;
      const { process: child, page } = devApp;
      devApp = undefined;
      kill(child);
      if (page) kill(page);
      await Promise.all([child.exited, page?.exited, appRelay.stop()]);
    };
    const startApp = (next?: Running): Promise<DevApp> => {
      if (disposed)
        return Promise.reject(new BuildExecutionError("sandbox_closed"));
      const wanted = next ?? lastRun;
      if (!wanted)
        return Promise.reject(new BuildExecutionError("nothing_to_run"));
      if (
        devApp &&
        devApp.running.run.command === wanted.run.command &&
        devApp.process.exitCode === null &&
        devApp.view().stopped === undefined
      )
        return Promise.resolve(devApp.view());
      lastRun = wanted;
      const { run, page: watchesPage } = wanted;
      const launchDevApp = async () => {
        try {
          await stopApp();
          const given: Record<string, number> = {};
          for (const name of [run.port, ...run.extraPorts])
            given[name] = await portFor(name);
          const address = given[run.port]!;
          await appRelay.reserve();
          const command = await wrapShell(
            `${appRelay.serve(address)}exec /bin/sh -c ${quote(run.command)}`,
          );
          const child = Bun.spawn(["/bin/sh", "-c", command], {
            cwd,
            env: {
              ...childEnv,
              ...Object.fromEntries(
                Object.entries(given).map(([name, port]) => [
                  name,
                  String(port),
                ]),
              ),
              ...(process.platform === "darwin" ? MACOS_WATCH_POLLING : {}),
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
            detached: !linux,
          });
          recordGroup(child);
          const lines: string[] = [];
          let stopped: string | undefined;
          let seen = run.waitFor === undefined;
          const current = () => !disposed && devApp?.process === child;
          const collect = async (stream: ReadableStream<Uint8Array>) => {
            const decoder = new TextDecoder();
            // The last complaint on this stream, which the frame on the next line locates.
            let complaint: string | undefined;
            for await (const chunk of stream)
              for (const line of decoder
                .decode(chunk, { stream: true })
                .split("\n")) {
                if (!line.trim()) continue;
                if (lines.push(line) > 200) lines.shift();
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
                } else
                  complaint =
                    COMPLAINT.test(text) &&
                    !SOURCE_LINE.test(text) &&
                    !BARE_ERROR.test(text)
                      ? complain(`${part}: ${text}`)
                      : undefined;
              }
          };
          void Promise.all([collect(child.stdout), collect(child.stderr)]);
          await appRelay.start();
          // Where the wraps have loopbacks of their own, the relays serve it on one port everywhere.
          const url = appRelay.url(address);
          const view = (): DevApp => ({
            command: run.command,
            url,
            ports: given,
            running: child.exitCode === null,
            ready: child.exitCode === null && seen,
            log: lines.slice(-40),
            ...(stopped === undefined ? {} : { stopped }),
          });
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
            recordGroup(page);
            devApp.page = page;
            async function readPageReports() {
              const decoder = new TextDecoder();
              try {
                for await (const chunk of page.stdout)
                  for (const line of decoder
                    .decode(chunk, { stream: true })
                    .split("\n")) {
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
                  requestErrorMetadata(error),
                );
              }
            }
            void readPageReports();
          }
          return view();
        } finally {
          devAppStarting = undefined;
        }
      };
      devAppStarting ??= launchDevApp();
      return devAppStarting;
    };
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
        const config = join(shimDirectory!, "browser.json");
        await writeFile(config, BROWSER_CONFIG);
        const port = await freePort();
        const argv = [
          executable,
          "--no-env-file",
          layout.browserCli,
          ...BROWSER_ARGS,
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
        recordGroup(child);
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
          ...errorCode(error),
          ...requestErrorMetadata(error),
        });
      }
    };
    const runAfter = async (
      previous: Promise<unknown>,
      call: ToolCall,
      signal: AbortSignal,
    ) => {
      await previous;
      const result = await execute(call, signal);
      if (call.name === "write_file" || call.name === "edit_file")
        void reloadPreview();
      return result;
    };
    return {
      version: SANDBOX_RUNTIME_VERSION,
      run(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
        if (
          call.name === "__sb_host_gate" &&
          (!trustedGate || call.id !== trustedGate.nonce)
        )
          throw new BuildExecutionError("host_gate_invocation_refused");
        if (trustedGate && call.id !== trustedGate.nonce)
          throw new BuildExecutionError("concurrent_build_tool_refused");
        const turn = runAfter(queue, call, signal);
        // oxlint-disable-next-line promise/prefer-await-to-then
        queue = turn.catch(() => undefined);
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
        recordGroup(child);
        commands.add(child);
        const stop = () => kill(child);
        const timer = setTimeout(stop, limits.commandTimeoutMs);
        signal.addEventListener("abort", stop, { once: true });
        // Progress lines are relayed as they arrive; the rest of stderr is kept for a failure.
        const errors: string[] = [];
        const relay = relayStderr(child.stderr, cwd, errors);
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
          await clearCommandProgress(cwd);
        }
      },
      /** What the running app complained of since the last call: its server's errors and its page's. */
      reports() {
        const said = [...complaints];
        complaints.clear();
        return said;
      },
      async runGate(
        config: {
          command: { argv: string[]; cwd: string };
          limits: { timeoutMs: number; maxOutputBytes: number };
        },
        signal: AbortSignal,
      ) {
        if (trustedGate)
          throw new BuildExecutionError("concurrent_build_tool_refused");
        const nonce = crypto.randomUUID();
        trustedGate = { nonce, timeoutMs: config.limits.timeoutMs };
        try {
          const result = await this.run(
            {
              id: nonce,
              name: "__sb_host_gate",
              arguments: {
                nonce,
                argv: config.command.argv,
                cwd: config.command.cwd,
                ...config.limits,
              },
            },
            signal,
          );
          if (typeof result.content !== "string")
            throw new BuildExecutionError("host_gate_result_refused");
          const receipt = JSON.parse(result.content);
          if (
            receipt.nonce !== nonce ||
            typeof receipt.timedOut !== "boolean" ||
            typeof receipt.outputLimited !== "boolean" ||
            (receipt.exitCode !== null &&
              (!Number.isInteger(receipt.exitCode) ||
                receipt.exitCode < 0 ||
                receipt.exitCode > 255))
          )
            throw new BuildExecutionError("host_gate_result_refused");
          return receipt as {
            exitCode: number | null;
            timedOut: boolean;
            outputLimited: boolean;
            stdout: { sha256: string; bytes: number } | null;
            stderr: { sha256: string; bytes: number } | null;
          };
        } finally {
          trustedGate = undefined;
        }
      },
      violationCount: () =>
        SandboxManager.getSandboxViolationStore().getTotalCount(),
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
      /** Whether a call that changes files was ever stopped before it finished. */
      interrupted: () => interrupted,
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
          await stopApp();
          return startApp();
        })();
        return restarting;
      },
      async dispose() {
        if (running) throw new BuildExecutionError("build_tool_still_running");
        if (disposed) return;
        disposed = true;
        await stopApp();
        if (browser) kill(browser.process);
        for (const child of commands) kill(child);
        await Promise.all(
          [...commands, ...(browser ? [browser.process] : [])].map(
            (child) => child.exited,
          ),
        );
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
