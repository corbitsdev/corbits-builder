import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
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
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import type { Subprocess } from "bun";
import { atInside, isErrnoCode } from "./safe-files.ts";
import {
  commandTooLongMessage,
  hostPathVariable,
  posixQuote,
  UNIX_TOOLS,
  VALUE_CARRIER,
  windowsRunnerEnvironment,
  windowsSrtWin,
  windowsSystemEnvironment,
} from "./windows.ts";
import { chooseWindowsShell } from "./windows-shell.ts";

export type FilesystemPolicy = Readonly<{
  denyRead: readonly string[];
  allowRead: readonly string[];
  allowWrite: readonly string[];
  denyWrite: readonly string[];
}>;

export type TargetPaths = {
  /** The only folder commands may change, and where they start. */
  workspace: string;
  /** The agent's own folder for state: TMPDIR inside the target, and HOME unless the target has a login environment. */
  home: string;
  /** The plugin executables, readable but never writable from inside. */
  bin: string;
  /** Host-only folder that holds the sandbox settings. */
  state: string;
  /** The host's socket inside a per-target directory, which the plugin executables call. */
  socket: string;
};

/** The variables an unrestricted command takes from the person's login shell. */
export type LoginEnvironment = Readonly<
  { HOME: string; PATH: string } & Record<string, string>
>;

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
  /**
   * "none" runs commands without the sandbox, as the server's user: on machines without the
   * sandbox's tools, and for an agent the person lets run as themselves.
   */
  isolation?: AppFolderIsolation;
  /**
   * The person's variables from their login shell, for commands run without the sandbox. Their
   * HOME replaces the agent's home, and their PATH sits between the target's commands and bun.
   */
  loginEnvironment?: LoginEnvironment;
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
  /** Replaces `readable` for every later command. Only a target on this machine has it. */
  setReadable?(readable: readonly string[]): Promise<void>;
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
const BUN_DIRECTORY = dirname(realpathSync(process.execPath));
const SYSTEM_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
// Bun's transpiler cache lives under HOME by default; "0" turns it off for the runner.
const RUNNER_CACHE_VARIABLE = "BUN_RUNTIME_TRANSPILER_CACHE_PATH";
// A folder commands may read but not write, in each folder they may write and the host uses too. The
// sandbox runtime then also refuses moving or replacing every folder above it, so an agent's home or
// the project's package cache stays the folder it was. The workspace needs none: the runtime denies
// names of its own there, which hold it the same way.
export const HOST_FOLDER = ".host";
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
  // Exclusive, so a link a command left at this name is refused rather than written through.
  await writeFile(join(home, name), output, { flag: "wx" });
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
  const posixShell =
    process.platform === "win32" &&
    ["gitbash", "busybox"].includes(chooseWindowsShell().kind);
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
      // A POSIX shell does not look for `.cmd`: it needs the bare name, as a script it can run.
      if (posixShell)
        await writeFile(
          join(bin, name),
          `#!/bin/sh\nexec ${posixQuote(process.execPath)} --no-env-file ${posixQuote(SHIM)} ${name} "$@"\n`,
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

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

const carrierOf = (index: number) => `${VALUE_CARRIER}${String(index)}`;

/**
 * The command as the sandbox runs it. No variable a caller named may reach the runner, and any local
 * user may read a command line, so the runner's environment carries the values under neutral names
 * (`sandboxRunner`). Here, inside the sandbox, each gets its own name, and a fresh shell runs the
 * command in the workspace. A variable the shell keeps read-only, such as UID, is ignored as it
 * would be in any shell's environment; plain `export` would end the shell on it.
 */
export function sandboxCommand(
  command: string,
  proxied: readonly number[],
  environment: Readonly<Record<string, string>>,
  workspace: string,
): string {
  // The Windows sandbox already leaves NO_PROXY out, and the wrapper below is POSIX shell script.
  if (process.platform === "win32") return command;
  // The runtime's NO_PROXY sends 127.0.0.1 around the proxy, which is the only route to these ports.
  const unset = [
    RUNNER_CACHE_VARIABLE,
    ...(proxied.length > 0 ? ["NO_PROXY", "no_proxy"] : []),
  ];
  const assignments = Object.keys(environment).map(
    (name, index) =>
      `command export ${shellQuote(name)}="$${carrierOf(index)}" 2>/dev/null; unset ${carrierOf(index)}; `,
  );
  const shell = `cd ${shellQuote(workspace)} || exit 126; ${command}`;
  return `unset ${unset.join(" ")}; ${assignments.join("")}exec /bin/sh -c ${shellQuote(shell)}`;
}

/** The host-only files a sandbox runner reads before Seatbelt applies. */
export type RunnerFiles = {
  /** The sandbox settings. */
  settings: string;
  /** An empty bun configuration, so bun reads none from the folders it starts in. */
  config: string;
  /** The folder the runner starts in, which holds its HOME. */
  state: string;
  /**
   * The runner's TMPDIR, where the runtime puts the sockets commands reach its proxy by. It has to be
   * readable in the sandbox, which on Linux hides `state`, and short, as a socket's path is limited.
   */
  tmp: string;
};

export type RunnerLaunch = {
  argv: string[];
  cwd: string;
  environment: {
    HOME: string;
    TMPDIR: string;
    PATH: string;
    [carrier: string]: string;
  };
};

export const targetRunnerFiles = (
  paths: Pick<TargetPaths, "state" | "bin" | "socket">,
): RunnerFiles => ({
  settings: join(paths.state, "sandbox.json"),
  config: join(paths.bin, "bunfig.toml"),
  state: paths.state,
  tmp: dirname(paths.socket),
});

/**
 * How the host starts the sandbox runner. Bun and the sandbox runtime load code and configuration
 * from the working folder, HOME, TMPDIR, PATH and bun's own variables before Seatbelt applies, so
 * each of those names a host-only folder and no caller's variable reaches the runner under its own
 * name: `carried` holds the values `sandboxCommand` names. The runner moves to `workspace` itself
 * once everything is loaded.
 */
export function sandboxRunner(
  files: RunnerFiles,
  command: string,
  workspace: string,
  carried: Readonly<Record<string, string>> = {},
): RunnerLaunch {
  return {
    argv: [
      process.execPath,
      "--no-env-file",
      `--config=${files.config}`,
      RUNNER,
      files.settings,
      command,
      workspace,
    ],
    cwd: files.state,
    environment: {
      HOME: join(files.state, "home"),
      TMPDIR: files.tmp,
      ...(process.platform === "win32"
        ? windowsRunnerEnvironment(BUN_DIRECTORY, files.tmp)
        : { PATH: [BUN_DIRECTORY, ...SYSTEM_PATH].join(":") }),
      [RUNNER_CACHE_VARIABLE]: "0",
      ...Object.fromEntries(
        Object.values(carried).map((value, index) => [carrierOf(index), value]),
      ),
    },
  };
}

/** Makes the folders and the empty configuration `sandboxRunner` names. */
export function prepareSandboxRunner(files: RunnerFiles): void {
  const { environment } = sandboxRunner(files, "", files.state);
  for (const folder of [
    environment.HOME,
    environment.TMPDIR,
    dirname(files.config),
  ])
    mkdirSync(folder, { recursive: true });
  writeFileSync(files.config, "");
}

/** The real path of `path`, or of its nearest existing folder joined with the rest. */
async function realPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (cause) {
    if (!isErrnoCode(cause, "ENOENT") || dirname(path) === path) throw cause;
    return join(await realPath(dirname(path)), basename(path));
  }
}

const within = (root: string, path: string) => {
  const rest = relative(root, path);
  return rest === "" || !(rest.startsWith("..") || isAbsolute(rest));
};

/**
 * Throws when a sandboxed command could write something the target's runner reads before Seatbelt
 * applies: its working folder, HOME, TMPDIR, PATH, configuration, settings, its own code or bun.
 */
export async function checkSandboxRunner(
  options: TargetOptions,
): Promise<void> {
  const files = targetRunnerFiles(options.paths);
  const { cwd, environment } = sandboxRunner(
    files,
    "",
    options.paths.workspace,
  );
  const { allowWrite } = sandboxSettings(
    options,
    BUN_DIRECTORY,
    proxiedPorts(options),
  ).filesystem;
  const writable = await Promise.all(allowWrite.map(realPath));
  const exposed: string[] = [];
  for (const read of [
    cwd,
    environment.HOME,
    environment.TMPDIR,
    ...environment.PATH.split(delimiter),
    files.config,
    files.settings,
    dirname(RUNNER),
    process.execPath,
  ]) {
    if (!isAbsolute(read)) exposed.push(read);
    else {
      const real = await realPath(read);
      if (writable.some((root) => within(root, real))) exposed.push(read);
    }
  }
  if (exposed.length > 0)
    throw new Error(
      `The sandbox runner would read what sandboxed commands may write: ${exposed.join(", ")}`,
    );
}

/** The folders outside the workspace that commands may write. */
const writableRoots = ({ paths, writable = [], cacheDir }: TargetOptions) => [
  paths.home,
  ...writable,
  ...(cacheDir ? [cacheDir] : []),
];

export function sandboxSettings(
  options: TargetOptions,
  bunDirectory: string,
  proxied: readonly number[],
) {
  const { workspace, bin, state, socket } = options.paths;
  // Isolate each target to its own socket directory so sibling targets cannot reach each other's sockets.
  const socketDir = dirname(socket);
  const readable = options.readable ?? [];
  const writable = options.writable ?? [];
  const roots = writableRoots(options);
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
  const filesystem: FilesystemPolicy = {
    denyRead,
    allowRead: [
      workspace,
      ...roots,
      bin,
      socketDir,
      bunDirectory,
      dirname(SHIM),
      // On Windows the sandbox user starts srt-win itself, so it must be able to read and run it.
      ...(process.platform === "win32" ? [dirname(windowsSrtWin.path)] : []),
      ...readable,
    ],
    allowWrite: [workspace, ...roots],
    // The runner's folders are named because the sandbox runtime allows writes under any HOME's
    // .npm/_logs and .claude/debug, the runner's included.
    denyWrite: [
      ...SHARED_TMP,
      bin,
      state,
      ...roots.map((root) => join(root, HOST_FOLDER)),
      ...readable,
    ],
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
  const sandboxed = options.isolation !== "none";
  if (sandboxed) await checkSandboxRunner(options);
  const socketDir = dirname(paths.socket);
  for (const folder of [
    paths.workspace,
    ...writableRoots(options).map((root) => join(root, HOST_FOLDER)),
    paths.state,
    socketDir,
  ])
    await mkdir(folder, { recursive: true });
  await chmod(socketDir, 0o700);
  await installCommands(paths.bin, options.commands);
  const runnerFiles = targetRunnerFiles(paths);
  const proxied = proxiedPorts(options);
  // The runner reads these again for each command.
  const setReadable = (readable: readonly string[]) =>
    writeFile(
      runnerFiles.settings,
      JSON.stringify(
        sandboxSettings({ ...options, readable }, BUN_DIRECTORY, proxied),
      ),
    );
  await setReadable(options.readable ?? []);
  const login = sandboxed ? undefined : options.loginEnvironment;
  if (sandboxed) prepareSandboxRunner(runnerFiles);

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
  // The model reads ~ as the command's HOME. TMPDIR stays the agent's home either way, where long
  // output is filed under the name the model is given.
  await register(inHome, login?.HOME ?? paths.home, "~");

  const environment = (extra: Record<string, string> = {}) => ({
    ...login,
    ...(process.platform === "win32" ? windowsSystemEnvironment() : {}),
    // Bun comes last, so the builder command runs for a person who has none installed.
    PATH:
      process.platform === "win32"
        ? [paths.bin, BUN_DIRECTORY, hostPathVariable()].join(";")
        : (login
            ? [paths.bin, login.PATH, BUN_DIRECTORY]
            : [
                paths.bin,
                join(paths.home, ".local", "bin"),
                join(paths.home, ".bun", "bin"),
                join(paths.home, ".cargo", "bin"),
                BUN_DIRECTORY,
                ...SYSTEM_PATH,
              ]
          ).join(":"),
    HOME: login?.HOME ?? paths.home,
    TMPDIR: paths.home,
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
  const launch = (command: string, env?: Record<string, string>) => {
    const variables = environment(env);
    if (sandboxed) {
      const runner = sandboxRunner(
        runnerFiles,
        sandboxCommand(command, proxied, variables, paths.workspace),
        paths.workspace,
        variables,
      );
      // No shell snippet can give the variables back their names on Windows, so the runner is told
      // the names, in the order it was given the values, and does it itself.
      return process.platform === "win32"
        ? {
            ...runner,
            argv: [...runner.argv, JSON.stringify(Object.keys(variables))],
          }
        : runner;
    }
    return {
      // Windows has no /bin/sh, so Bun's own shell runs the command.
      argv:
        process.platform === "win32"
          ? [process.execPath, "exec", command]
          : ["/bin/sh", "-c", command],
      cwd: paths.workspace,
      environment: variables,
    };
  };
  const start = (command: string, env?: Record<string, string>) => {
    const runner = launch(command, env);
    return Bun.spawn(runner.argv, {
      cwd: runner.cwd,
      env: runner.environment,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // Its own process group, so stop reaches what it starts, such as a dev server's workers.
      detached: true,
      windowsHide: true,
    });
  };

  return {
    paths,
    setReadable,
    async link(name, host) {
      // Relative, so listing the link shows no host path.
      const to = relative(dirname(join(paths.workspace, name)), host);
      await atInside(paths.workspace, name, true, async (at) => {
        if (await linksTo(at, to, host)) return;
        await rm(at, { force: true });
        await linkFolder(to, at, host);
      });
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
