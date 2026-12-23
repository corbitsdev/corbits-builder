import { rm } from "node:fs/promises";
import {
  SandboxManager,
  SandboxRuntimeConfigSchema,
} from "@anthropic-ai/sandbox-runtime";
import { isBlockedHost, unwrapHostname } from "./private-ip.ts";
import { chooseWindowsShell } from "./windows-shell.ts";
import {
  commandLogger,
  ensureWindowsSandbox,
  environmentOf,
  posixQuote,
  parseCarriedNames,
  restoreCarriedVariables,
  windowsShimScripts,
  writeCommandScript,
  windowsSrtWin,
  withBunShellEnvironment,
  withChainOperators,
  commandTooLongMessage,
  withHereDocuments,
  withShimCommands,
  withWindowsEnvironment,
  withWorkingRedirects,
} from "./windows.ts";

const CLOUD_METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.internal",
  "instance-data",
  "instance-data.ec2.internal",
]);

function isCloudMetadataHost(hostname: string): boolean {
  if (CLOUD_METADATA_HOSTS.has(hostname)) return true;
  return (
    hostname.endsWith(".metadata.google.internal") ||
    hostname.endsWith(".metadata.goog")
  );
}

function stripPatternPort(pattern: string): string {
  const trimmed = pattern.trim();
  if (trimmed.startsWith("[")) {
    const closing = trimmed.indexOf("]");
    return closing === -1 ? trimmed : trimmed.slice(0, closing + 1);
  }
  const colon = trimmed.indexOf(":");
  if (colon === -1) return trimmed;
  // Only strip :port when there is a single colon (not an IPv6 literal).
  return trimmed.indexOf(":", colon + 1) === -1
    ? trimmed.slice(0, colon)
    : trimmed;
}

function matchesAllowlist(
  hostname: string,
  allowedDomains: readonly string[] | undefined,
): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return false;
  for (const rawPattern of allowedDomains) {
    const pattern = unwrapHostname(stripPatternPort(rawPattern));
    if (!pattern) continue;
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1);
      if (hostname.endsWith(suffix) && hostname.length > suffix.length)
        return true;
    } else if (hostname === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Allows public internet egress and explicitly allowlisted proxy hosts, while
 * blocking loopback, cloud metadata endpoints, and RFC1918/ULA/link-local IPs.
 */
export function isAllowedSandboxHost(
  host: string,
  allowedDomains?: readonly string[],
): boolean {
  const clean = unwrapHostname(host);
  if (!clean) return false;
  if (matchesAllowlist(clean, allowedDomains)) return true;
  if (isBlockedHost(clean)) return false;
  if (isCloudMetadataHost(clean)) return false;
  return true;
}

const SANDBOX_EXEC_PROFILE_PREFIX = "/usr/bin/sandbox-exec -p '";
const SEATBELT_FILE_READ_MARKER = "\n; File read\n";

function validateLocalPorts(raw: unknown): readonly number[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new Error("allowLocalPorts must be an array of TCP port numbers");
  }
  const ports = new Set<number>();
  for (const entry of raw) {
    if (
      typeof entry !== "number" ||
      !Number.isInteger(entry) ||
      entry < 1 ||
      entry > 65535
    ) {
      throw new Error(`Invalid allowLocalPorts entry: ${String(entry)}`);
    }
    ports.add(entry);
  }
  return [...ports];
}

/**
 * Splits Builder's per-target `allowLocalPorts` extension from the sandbox-runtime config
 * before passing the rest to `SandboxRuntimeConfigSchema.parse`.
 */
export function parseSandboxSettings(raw: unknown) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("sandbox settings must be a JSON object");
  }
  const allowLocalPorts = validateLocalPorts(
    Reflect.get(raw, "allowLocalPorts"),
  );
  const runtimeSettings = Object.fromEntries(
    Object.entries(raw).filter(([key]) => key !== "allowLocalPorts"),
  );
  return {
    config: SandboxRuntimeConfigSchema.parse(runtimeSettings),
    allowLocalPorts,
  };
}

/**
 * Adds outbound-only Seatbelt rules for specific loopback TCP ports (for example, Builder's
 * ephemeral HTTP credential forwarder) while keeping `allowLocalBinding: false`.
 */
export function injectAllowedLocalPorts(
  wrappedCommand: string,
  ports: readonly number[],
): string {
  const valid = validateLocalPorts(ports);
  if (valid.length === 0) return wrappedCommand;
  const profileStart = wrappedCommand.indexOf(SANDBOX_EXEC_PROFILE_PREFIX);
  if (profileStart === -1) {
    throw new Error(
      "Cannot inject allowLocalPorts: wrapped command has no macOS Seatbelt profile",
    );
  }
  const insertAt = wrappedCommand.indexOf(
    SEATBELT_FILE_READ_MARKER,
    profileStart + SANDBOX_EXEC_PROFILE_PREFIX.length,
  );
  if (insertAt === -1) {
    throw new Error(
      "Cannot inject allowLocalPorts: Seatbelt profile is missing expected network boundary",
    );
  }
  const rules = valid
    .map(
      (port) =>
        `(allow network-outbound (remote ip "localhost:${String(port)}"))`,
    )
    .join("\n");
  return `${wrappedCommand.slice(0, insertAt)}\n${rules}${wrappedCommand.slice(insertAt)}`;
}

// The runtime refuses a Windows command line that is too long, with an error that prints its own
// source around the message. Say it briefly, in words a model can act on.
async function orTooLong<T>(
  wrap: () => Promise<T>,
  length: number,
): Promise<T> {
  try {
    return await wrap();
  } catch (error) {
    if (Reflect.get(Object(error), "code") === "argv_too_long") {
      console.error(commandTooLongMessage(length));
      process.exit(1);
    }
    throw error;
  }
}

if (import.meta.main) {
  const [settingsPath, command, workspace, carriedNames] =
    process.argv.slice(2);
  if (!settingsPath || command === undefined || !workspace)
    throw new Error(
      "usage: sandbox-run <settings.json> <command> <workspace> [carried names]",
    );
  // Windows only: the command's variables arrived under neutral names; give them their own back now
  // that this process has loaded everything it will, and before anything reads them.
  if (carriedNames !== undefined)
    restoreCarriedVariables(parseCarriedNames(carriedNames));
  // On Windows these commands run as `bun <script> <name>` straight from the shell script; see
  // withShimCommands. They are named by a restored variable, so this comes after it.
  const shimScripts = windowsShimScripts(import.meta.dir);

  const rawSettings: unknown = JSON.parse(await Bun.file(settingsPath).text());
  const { config, allowLocalPorts } = parseSandboxSettings(rawSettings);

  const windows = process.platform === "win32";
  if (windows)
    await ensureWindowsSandbox(config.network?.allowLocalBinding === true);

  // The runtime has already matched allowedDomains with their ports. isAllowedSandboxHost ignores
  // ports, so passing the list again would open every port of an allowed host.
  await SandboxManager.initialize(
    windows
      ? { ...config, windows: { ...config.windows, srtWin: windowsSrtWin } }
      : config,
    ({ host }) => Promise.resolve(isAllowedSandboxHost(host)),
  );
  // The runtime anchors its protected-file denies (.git/hooks, .vscode, .mcp.json and the rest) at
  // the working folder when it builds the profile. The runner starts in a host-only folder so that
  // nothing it loads comes from the workspace, and moves there only now that everything is loaded.
  process.chdir(workspace);
  const shell = windows ? chooseWindowsShell() : undefined;
  if (shell?.warning) console.error(`builder: ${shell.warning}`);
  const inner = shell && { exe: shell.exe, args: shell.args };
  // BUILDER_DEBUG=1 on the desktop app: what each command was, what was sent to the shell after
  // the rewrites, and how it ended. The rewritten text is where a Windows shell bug shows.
  const record = commandLogger();
  // `sent` is the command after the rewrites and before the variables are exported in front of it:
  // those hold Builder's tokens, which a log must not carry.
  let sent = command;
  let scriptFile: string | undefined;
  const spawned = await orTooLong(async () => {
    if (!shell || !inner) return undefined;
    const cwd = process.cwd();
    // A real POSIX shell takes the command as written. The two fallbacks need it rewritten.
    if (shell.kind === "busybox")
      return SandboxManager.wrapWithSandboxArgv(
        withBunShellEnvironment(command, cwd),
        inner,
        undefined,
        undefined,
        cwd,
      );
    if (shell.kind === "gitbash") {
      // Git Bash cuts the text of `bash -c` at about 8 KB, in the middle of a long heredoc. A script
      // file has no such limit; it sits in the command's home folder, which the sandbox user can read.
      scriptFile = await writeCommandScript(
        withBunShellEnvironment(command, cwd),
      );
      return SandboxManager.wrapWithSandboxArgv(
        scriptFile,
        { exe: shell.exe, args: [] },
        undefined,
        undefined,
        cwd,
      );
    }
    if (shell.kind === "bun") {
      sent = withShimCommands(
        // Temporary: Bun's shell loses output on `2>&1` and rejects heredocs on Windows; see
        // withWorkingRedirects and withHereDocuments.
        withWorkingRedirects(withHereDocuments(command)),
        shimScripts,
        (name) => {
          const script = shimScripts.get(name);
          return `bun --no-env-file ${posixQuote(script ?? "")} ${name}`;
        },
      );
      return SandboxManager.wrapWithSandboxArgv(
        withBunShellEnvironment(sent, cwd),
        inner,
        undefined,
        undefined,
        cwd,
      );
    }
    sent = withChainOperators(command);
    return SandboxManager.wrapWithSandboxArgv(
      withWindowsEnvironment(command, cwd),
      "powershell",
      undefined,
      undefined,
      cwd,
    );
  }, command.length);
  const baseWrapped = windows
    ? ""
    : await SandboxManager.wrapWithSandbox(command, "/bin/sh");
  const wrapped =
    process.platform === "darwin"
      ? injectAllowedLocalPorts(baseWrapped, allowLocalPorts)
      : baseWrapped;
  const child = Bun.spawn(spawned ? spawned.argv : ["/bin/sh", "-c", wrapped], {
    ...(spawned ? { env: environmentOf(spawned), cwd: process.cwd() } : {}),
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    windowsHide: true,
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => child.kill(signal));
  record?.({
    event: "start",
    pid: process.pid,
    shell: shell?.kind ?? "sh",
    cwd: process.cwd(),
    command,
    ...(sent === command ? {} : { sent }),
  });
  const started = Date.now();
  const code = await child.exited;
  record?.({
    event: "end",
    pid: process.pid,
    exit: code,
    ms: Date.now() - started,
  });
  if (scriptFile) await rm(scriptFile, { force: true });
  await SandboxManager.reset();
  process.exit(code);
}
