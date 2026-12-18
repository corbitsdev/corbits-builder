import {
  chmod,
  mkdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Subprocess } from "bun";
import {
  commandTooLongMessage,
  hostPathVariable,
  UNIX_TOOLS,
  windowsSrtWin,
  windowsSystemEnvironment,
} from "./windows.ts";

export type FilesystemPolicy = Readonly<{
  denyRead: readonly string[];
  allowRead: readonly string[];
  allowWrite: readonly string[];
  denyWrite: readonly string[];
}>;

export type TargetPaths = {
  /** The only folder commands may change, and where they start. */
  workspace: string;
  /** HOME and TMPDIR inside the target. */
  home: string;
  /** The plugin executables, readable but never writable from inside. */
  bin: string;
  /** Host-only folder that holds the sandbox settings. */
  state: string;
  /** The host's socket inside a per-target directory, which the plugin executables call. */
  socket: string;
};

export type TargetOptions = {
  paths: TargetPaths;
  /** Names of the executables to put on PATH; each calls the host with its own name. */
  commands: readonly string[];
  token: string;
  /** Host folders commands may read but never change; the model reaches them through links. */
  readable?: readonly string[];
  /** Host folders outside the workspace that commands may also change, such as the project's app. */
  writable?: readonly string[];
  /** Host folders commands may not read, supplied by the caller's access policy. */
  denyRead?: readonly string[];
  /**
   * Per-project package cache root, never shared across projects. Both `bun install` and
   * `npm install` fail with `EACCES` on a read-only cache directory, so each project gets its own
   * writable cache (`<cacheDir>/bun` and `<cacheDir>/npm`) shared only by targets in that project.
   */
  cacheDir?: string;
  /** "none" runs commands unsandboxed, for tests on machines without the sandbox's tools. */
  isolation?: "sandbox" | "none";
  /** Optional host URL for container/microVM targets that call the host over HTTP instead of a Unix socket. */
  hostUrl?: string;
  /** Optional ephemeral host HTTP port from serveTargetHttp, combined with the target's bridge hostname. */
  hostPort?: number;
  /** Optional bearer token for authenticating HTTP tool-host calls (defaults to `token`). */
  hostToken?: string;
  /** Allow processes in this target to bind loopback ports. Defaults to false for agent sandboxes. */
  allowLocalBinding?: boolean;
  /** Specific loopback TCP ports this target may dial outbound without enabling broad local binding. */
  allowLocalPorts?: readonly number[];
  /** No outbound network from commands; the host socket and `allowLocalPorts` still work. */
  network?: "none";
};

export type ExecOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
  onOutput?: (chunk: string) => void;
  /** Extra environment variables for this command only. */
  env?: Record<string, string>;
};

export type ExecResult = { code: number; output: string; timedOut: boolean };

/**
 * Where commands run. The agent loop stays on the host; only its commands come here. The target owns
 * how the model sees the filesystem: `paths` are host paths for host code only, and every path the
 * model gives or reads goes through hostPath or modelText, so a target may show the model any layout.
 */
export type Target = {
  paths: TargetPaths;
  /** Shows the model a host folder at `name` inside its workspace, such as agents/<id> or app. */
  link(name: string, host: string): Promise<void>;
  /** The host path a model's path names, read from the folder `from` the model gave it in. */
  hostPath(path: string, from: string): string;
  /** Text for the model with every host path it can reach written as it sees it, never absolute. */
  modelText(text: string): string;
  exec(command: string, options?: ExecOptions): Promise<ExecResult>;
  /** Starts a command that keeps running, such as a dev server. The caller owns its lifetime. */
  start(
    command: string,
    env?: Record<string, string>,
  ): Subprocess<"ignore", "pipe", "pipe">;
  /** Ends a started command with every process it started, and waits for it to exit. */
  stop(child: Subprocess): Promise<void>;
  /** Optional cleanup hook to stop and remove an underlying container or microVM. */
  close?(): Promise<void>;
};

/** Pluggable port for constructing an isolation target (local Seatbelt, remote cloud, etc.). */
export type TargetFactory = (options: TargetOptions) => Promise<Target>;

/** Builds an isolated per-target socket path so sibling targets never share a socket directory. */
export const targetSocketPath = (
  socketsRoot: string,
  targetId: string,
): string => join(socketsRoot, targetId, "s.sock");

const RUNNER = join(import.meta.dir, "sandbox-run.ts");
const SHIM = join(import.meta.dir, "shim.ts");
const UNIX_TOOLS_SCRIPT = join(import.meta.dir, "unix-tools.ts");
const DEFAULT_TIMEOUT_MS = 120_000;
const DRAIN_MS = 500;
const STOP_GRACE_MS = 5_000;
const INLINE_OUTPUT_CHARS = 12_000;
const INLINE_HEAD_CHARS = 4_000;
const INLINE_TAIL_CHARS = INLINE_OUTPUT_CHARS - INLINE_HEAD_CHARS;
// The sandbox runtime always lets commands write here, and every project shares it. It allows both
// names, and while the folder is absent a deny of one does not cover the other.
const SHARED_TMP =
  process.platform === "win32" ? [] : ["/tmp/claude", "/private/tmp/claude"];

export const isErrnoCode = (cause: unknown, code: string) =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  cause.code === code;

export const longestFirst = (map: Map<string, string>) =>
  [...map].sort(([a], [b]) => b.length - a.length);

export function modelText(
  text: string,
  inWorkspace: Map<string, string>,
  inHome: Map<string, string>,
): string {
  let shown = text;
  for (const [host, name] of [
    ...longestFirst(inWorkspace),
    ...longestFirst(inHome),
  ]) {
    // A path ends where its name does; a full stop after it ends the sentence.
    shown = shown.replace(
      new RegExp(`${RegExp.escape(host)}(?:[/\\\\]|(?![\\w-]|\\.[\\w-]))`, "g"),
      (match) =>
        /[/\\]$/.test(match) ? (name === "" ? "" : `${name}/`) : name || ".",
    );
  }
  return shown;
}

function signalGroup(pid: number, signal: NodeJS.Signals) {
  if (process.platform === "win32") {
    // Windows has no process groups to signal. /T ends the whole tree under the command.
    Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(pid)], {
      stdout: "ignore",
      stderr: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch (cause) {
    // On macOS, signaling a process group whose leader exited or transitioned can return EPERM;
    // fall back to the direct PID and ignore ESRCH/EPERM so stopping a preview never crashes the server.
    if (isErrnoCode(cause, "ESRCH")) return;
    if (isErrnoCode(cause, "EPERM")) {
      try {
        process.kill(pid, signal);
      } catch (inner) {
        if (!isErrnoCode(inner, "ESRCH") && !isErrnoCode(inner, "EPERM")) {
          throw inner;
        }
      }
      return;
    }
    throw cause;
  }
}

/**
 * Long output is kept whole in a file the agent can read, and its reply shows the start and the
 * end, where errors usually are, so one big log never fills the conversation.
 */
async function fitOutput(output: string, home: string): Promise<string> {
  if (output.length <= INLINE_OUTPUT_CHARS) return output;
  const name = `output-${crypto.randomUUID().slice(0, 8)}.log`;
  await writeFile(join(home, name), output);
  return `${output.slice(0, INLINE_HEAD_CHARS)}\n[... ${String(output.length - INLINE_OUTPUT_CHARS)} more characters; the whole output is in $TMPDIR/${name} ...]\n${output.slice(-INLINE_TAIL_CHARS)}`;
}

/** Where the link at `path` points; undefined when nothing is there. */
/**
 * Makes `at` point at the folder `host`. Windows refuses symlinks to ordinary users, so there it
 * falls back to a junction, which needs no privilege and behaves the same for a folder.
 */
export async function linkFolder(
  to: string,
  at: string,
  host: string,
): Promise<void> {
  try {
    await symlink(to, at);
  } catch (cause) {
    if (process.platform !== "win32" || !isErrnoCode(cause, "EPERM"))
      throw cause;
    await symlink(resolve(host), at, "junction");
  }
}

/** Whether the existing link at `at` already leads where a new one would (a junction reads back absolute). */
export async function linksTo(
  at: string,
  to: string,
  host: string,
): Promise<boolean> {
  const current = await linkTarget(at);
  if (current === undefined) return false;
  if (current === to) return true;
  const plain = (path: string) => resolve(path.replace(/^\\\\\?\\/, ""));
  return process.platform === "win32" && plain(current) === plain(host);
}

export async function linkTarget(path: string): Promise<string | undefined> {
  try {
    return await readlink(path);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}

async function installCommands(bin: string, commands: readonly string[]) {
  await mkdir(bin, { recursive: true });
  if (process.platform === "win32") {
    // Windows has no head, tail, wc, grep or printf, and Bun's shell does not either.
    for (const tool of UNIX_TOOLS) {
      await writeFile(
        join(bin, `${tool}.cmd`),
        `@echo off\r\n"${process.execPath}" --no-env-file "${UNIX_TOOLS_SCRIPT}" ${tool} %*\r\n`,
      );
    }
  }
  for (const name of commands) {
    if (process.platform === "win32") {
      // The shell finds `name.cmd` when the command is typed as `name`.
      await writeFile(
        join(bin, `${name}.cmd`),
        `@echo off\r\n"${process.execPath}" --no-env-file "${SHIM}" ${name} %*\r\n`,
      );
      continue;
    }
    const path = join(bin, name);
    await writeFile(
      path,
      `#!/bin/sh\nexec bun --no-env-file ${JSON.stringify(SHIM)} ${JSON.stringify(name)} "$@"\n`,
    );
    await chmod(path, 0o755);
  }
}

/** Host loopback ports of the tool bridge and the forwarder. */
export function hostLoopbackPorts(options: TargetOptions): readonly number[] {
  const forwarder = options.allowLocalPorts ?? [];
  if (options.hostPort === undefined) return forwarder;
  return [options.hostPort, ...forwarder];
}

/**
 * Host loopback ports commands reach through the sandbox proxy. Bubblewrap gives a command its own
 * empty loopback, so on Linux the tool bridge and forwarder have no other route; Seatbelt shares
 * the host's loopback and opens `allowLocalPorts` directly.
 */
function proxiedPorts(options: TargetOptions): readonly number[] {
  // Windows fences the sandbox user from direct connections, so its only route is the proxy.
  if (process.platform !== "linux" && process.platform !== "win32") return [];
  return hostLoopbackPorts(options);
}

/** The runtime's NO_PROXY sends 127.0.0.1 around the proxy, which is the only route to these ports. */
export function sandboxCommand(
  command: string,
  proxied: readonly number[],
): string {
  if (proxied.length === 0) return command;
  // The Windows sandbox already leaves NO_PROXY out, and `unset` is not a PowerShell command.
  if (process.platform === "win32") return command;
  return `unset NO_PROXY no_proxy; ${command}`;
}

export function sandboxSettings(
  options: TargetOptions,
  bunDirectory: string,
  proxied: readonly number[],
) {
  const { workspace, home, bin, socket } = options.paths;
  // Isolate each target to its own socket directory so sibling targets cannot reach each other's sockets.
  const socketDir = dirname(socket);
  const readable = options.readable ?? [];
  const writable = options.writable ?? [];
  // On Windows a deny also stamps the folder's parent, which for the user's home is C:\Users and
  // needs an administrator, so the whole grant fails. The sandbox user is a separate account with no
  // rights on the home folder anyway, so the deny is left out there.
  const userHome = resolve(homedir()).toLowerCase();
  const denyRead = [
    ...new Set([...SHARED_TMP, ...(options.denyRead ?? [])]),
  ].filter(
    (path) =>
      process.platform !== "win32" || resolve(path).toLowerCase() !== userHome,
  );
  const caches = options.cacheDir ? [options.cacheDir] : [];
  const filesystem: FilesystemPolicy = {
    denyRead,
    allowRead: [
      workspace,
      home,
      bin,
      socketDir,
      bunDirectory,
      dirname(SHIM),
      // On Windows the sandbox user starts srt-win itself, so it must be able to read and run it.
      ...(process.platform === "win32" ? [dirname(windowsSrtWin.path)] : []),
      ...readable,
      ...writable,
      ...caches,
    ],
    allowWrite: [workspace, home, ...writable, ...caches],
    denyWrite: [...SHARED_TMP, bin, ...readable],
  };
  const allowLocalPorts = options.allowLocalPorts ?? [];
  const offline = options.network === "none";
  return {
    ...(allowLocalPorts.length > 0 ? { allowLocalPorts } : {}),
    filesystem,
    // The runtime requires both lists; sandbox-run filters egress against private/loopback/IMDS hosts.
    network: {
      allowedDomains: proxied.map((port) => `127.0.0.1:${String(port)}`),
      // The runtime checks denies before allows, so "*" would also close the proxied ports.
      // strictAllowlist blocks everything else without it.
      deniedDomains: offline && proxied.length === 0 ? ["*"] : [],
      ...(offline
        ? {
            deniedDomainReasons: {
              "*": "This agent works offline. Use builder search for references and builder look to see your pages.",
            },
            strictAllowlist: true,
          }
        : {}),
      // Block DNS hostnames that resolve into private/intranet/CGNAT/ULA ranges.
      deniedResolvedAddresses: [
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "fc00::/7",
      ],
      // Allow the tool socket and writable dirs (for dynamically created SSH agent sockets on macOS).
      allowUnixSockets: [socket, dirname(socket), ...writable],
      // Never enable allowAllUnixSockets on Linux (would expose docker.sock, D-Bus, and sibling sockets);
      // Linux Seatbelt/bwrap sessions use the authenticated 127.0.0.1 HTTP tool bridge instead.
      allowAllUnixSockets: false,
      // Windows ties this to the one-time machine install, so every session must use the same
      // value. Its firewall filter limits what the sandbox user connects to, not what it listens on.
      allowLocalBinding:
        process.platform !== "win32" && options.allowLocalBinding === true,
      // File watchers (dev servers, bun --watch) hear changes through FSEvents on macOS; without it
      // they never reload.
      allowMachLookup: ["com.apple.FSEvents"],
    },
  };
}

export async function stopProcess(child: Subprocess): Promise<void> {
  signalGroup(child.pid, "SIGTERM");
  const killTimer = setTimeout(
    () => signalGroup(child.pid, "SIGKILL"),
    STOP_GRACE_MS,
  );
  try {
    await child.exited;
  } finally {
    clearTimeout(killTimer);
    signalGroup(child.pid, "SIGKILL");
  }
}

export async function execCommand(
  start: Target["start"],
  home: string,
  command: string,
  execOptions: ExecOptions = {},
): Promise<ExecResult> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, onOutput } = execOptions;
  const extraEnv = Reflect.get<ExecOptions, "env">(execOptions, "env");
  if (signal?.aborted) return { code: 143, output: "", timedOut: false };
  let child: ReturnType<typeof start>;
  try {
    child = start(command, extraEnv);
  } catch (error) {
    // A command line over the Windows limit cannot even be started.
    if (Reflect.get(Object(error), "code") === "ENAMETOOLONG")
      return {
        code: 1,
        output: commandTooLongMessage(command.length),
        timedOut: false,
      };
    throw error;
  }
  let output = "";
  let timedOut = false;
  const readers = [child.stdout.getReader(), child.stderr.getReader()];
  const read = async (reader: {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
  }) => {
    const decoder = new TextDecoder();
    for (
      let next = await reader.read();
      !next.done;
      next = await reader.read()
    ) {
      const chunk = decoder.decode(next.value, { stream: true });
      output += chunk;
      onOutput?.(chunk);
    }
  };
  const drained = Promise.all(readers.map(read));
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= stopProcess(child);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const code = await child.exited;
    // A process the command left running in the background can hold its output open; the
    // command is done when its own process exits, so its output gets a moment to drain.
    await Promise.race([drained, Bun.sleep(DRAIN_MS)]);
    await Promise.all(readers.map((reader) => reader.cancel()));
    return { code, output: await fitOutput(output, home), timedOut };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

export async function createTarget(options: TargetOptions): Promise<Target> {
  const { paths } = options;
  const socketDir = dirname(paths.socket);
  const cacheFolders = options.cacheDir
    ? [join(options.cacheDir, "bun"), join(options.cacheDir, "npm")]
    : [];
  for (const folder of [
    paths.workspace,
    paths.home,
    paths.state,
    socketDir,
    ...cacheFolders,
  ])
    await mkdir(folder, { recursive: true });
  await chmod(socketDir, 0o700);
  await installCommands(paths.bin, options.commands);
  const bunDirectory = dirname(await realpath(process.execPath));
  const settingsPath = join(paths.state, "sandbox.json");
  const proxied = proxiedPorts(options);
  await writeFile(
    settingsPath,
    JSON.stringify(sandboxSettings(options, bunDirectory, proxied)),
  );

  // Seatbelt cannot move folders, so the model sees host paths; Builder's text names them relative
  // to the workspace (`inWorkspace`, host path to name there) or HOME (`inHome`), both forms of each
  // since a shell reports the physical one.
  const inWorkspace = new Map<string, string>();
  const inHome = new Map<string, string>();
  const register = async (
    into: Map<string, string>,
    host: string,
    name: string,
  ) => {
    for (const form of [host, await realpath(host)])
      if (!into.has(form)) into.set(form, name);
  };
  await register(inWorkspace, paths.workspace, "");
  await register(inHome, paths.home, "~");

  const environment = (extra: Record<string, string> = {}) => ({
    ...(process.platform === "win32" ? windowsSystemEnvironment() : {}),
    PATH:
      process.platform === "win32"
        ? [paths.bin, bunDirectory, hostPathVariable()].join(";")
        : `${paths.bin}:${join(paths.home, ".local", "bin")}:${join(paths.home, ".bun", "bin")}:${join(paths.home, ".cargo", "bin")}:${bunDirectory}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
    HOME: paths.home,
    TMPDIR: paths.home,
    // The sandbox runtime replaces TMPDIR with this.
    CLAUDE_CODE_TMPDIR: paths.home,
    // The shell keeps PWD as the path walked, through links, which the builder command sends.
    PWD: paths.workspace,
    NO_COLOR: "1",
    ...(options.cacheDir
      ? {
          BUN_INSTALL_CACHE_DIR: join(options.cacheDir, "bun"),
          npm_config_cache: join(options.cacheDir, "npm"),
        }
      : {}),
    ...(options.commands.length > 0
      ? options.hostPort !== undefined
        ? {
            BUILDER_HOST_URL: `http://127.0.0.1:${String(options.hostPort)}`,
            BUILDER_HOST_TOKEN: options.hostToken ?? options.token,
            BUILDER_TOKEN: options.hostToken ?? options.token,
          }
        : { BUILDER_SOCKET: paths.socket, BUILDER_TOKEN: options.token }
      : {}),
    // The Windows runner names these commands in the script, since a `.cmd` file cannot take every
    // argument.
    ...(process.platform === "win32" && options.commands.length > 0
      ? { BUILDER_COMMANDS: options.commands.join(",") }
      : {}),
    ...extra,
  });
  const argv = (command: string) =>
    options.isolation === "none"
      ? process.platform === "win32"
        ? [process.execPath, "exec", command]
        : ["/bin/sh", "-c", command]
      : [
          process.execPath,
          "--no-env-file",
          RUNNER,
          settingsPath,
          sandboxCommand(command, proxied),
        ];
  const start = (command: string, env?: Record<string, string>) =>
    Bun.spawn(argv(command), {
      cwd: paths.workspace,
      env: environment(env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // Its own process group, so stop reaches what it starts, such as a dev server's workers.
      detached: true,
      windowsHide: true,
    });

  return {
    paths,
    async link(name, host) {
      const at = join(paths.workspace, name);
      // Relative, so listing the link shows no host path.
      const to = relative(dirname(at), host);
      await mkdir(dirname(at), { recursive: true });
      if (!(await linksTo(at, to, host))) {
        await rm(at, { force: true });
        await linkFolder(to, at, host);
      }
      await register(inWorkspace, host, name);
    },
    hostPath(path, from) {
      const at = resolve(from, path);
      // A folder behind a link is read through the link, as the model named it.
      for (const [host, name] of longestFirst(inWorkspace))
        if (at === host || at.startsWith(`${host}${sep}`))
          return join(paths.workspace, name, relative(host, at));
      return at;
    },
    modelText: (text) => modelText(text, inWorkspace, inHome),
    start,
    stop: stopProcess,
    exec: (command, execOptions) =>
      execCommand(start, paths.home, command, execOptions),
  };
}
