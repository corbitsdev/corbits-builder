import {
  checkWindowsDependenciesAsync,
  installWindowsSandboxAsync,
  resolveSrtWin,
  VENDORED_SRT_WIN_EXE,
} from "@anthropic-ai/sandbox-runtime";

/**
 * Windows sandboxing runs commands as a dedicated low-privilege user behind a firewall filter. Both
 * are created once per machine by srt-win, which asks for administrator approval (one UAC prompt).
 */

/** The srt-win binary that ships with the sandbox runtime. Windows needs it named explicitly. */
export const windowsSrtWin = { path: VENDORED_SRT_WIN_EXE } as const;

/** The shell commands run in. PowerShell ships with every Windows, so nothing else is installed. */
export const WINDOWS_SHELL = "powershell";

/**
 * The shell that runs a sandboxed command on Windows. Bun's own shell is the default: it is already
 * bundled and speaks the Unix syntax models write (`&&`, `||`, `2>/dev/null`, pipes, `export`).
 * BUILDER_WINDOWS_SHELL=powershell falls back to Windows PowerShell 5.1.
 */
export function windowsShell(): "bun" | "powershell" {
  return process.env.BUILDER_WINDOWS_SHELL === "powershell" ? "powershell" : "bun";
}

/** `bun exec <script>`: the running Bun as the inner shell of the sandbox. */
export function bunBinShell(): { exe: string; args: string[] } {
  return { exe: process.execPath, args: ["exec"] };
}

/** A single-quoted string for Bun's shell, which reads `\` literally inside quotes. */
const posixQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** The Bun-shell counterpart of {@link withWindowsEnvironment}: exports, then a move into `cwd`. */
export function withBunShellEnvironment(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): string {
  const assignments = Object.entries(env)
    .filter(
      (entry): entry is [string, string] =>
        FORWARDED.test(entry[0]) && entry[1] !== undefined,
    )
    .map(([name, value]) => `export ${name}=${posixQuote(value)}`);
  return [
    ...assignments,
    `export PWD=${posixQuote(cwd)}`,
    `cd ${posixQuote(cwd)}`,
    command,
  ].join("\n");
}

let ready: Promise<void> | undefined;

/**
 * Makes sure the machine's sandbox user and firewall filter exist, installing them the first time
 * (which shows the UAC prompt). Safe to call for every command: it checks once per process, and a
 * failed or declined install is tried again on the next call.
 *
 * @param allowLoopback must match the sandbox settings' `network.allowLocalBinding`
 */
export function ensureWindowsSandbox(allowLoopback: boolean): Promise<void> {
  ready ??= prepare(allowLoopback).catch((cause: unknown) => {
    ready = undefined;
    throw cause;
  });
  return ready;
}

async function prepare(allowLoopback: boolean): Promise<void> {
  const options = { srtWin: resolveSrtWin(windowsSrtWin), allowLoopback };
  const before = await checkWindowsDependenciesAsync(options);
  if (before.errors.length === 0) return;
  const installed = await installWindowsSandboxAsync({
    ...options,
    force: before.reinstallRequired !== undefined,
  });
  if ("cancelled" in installed && installed.cancelled === true) {
    throw new Error(
      "Builder's Windows sandbox needs your approval to finish setting up. Open Builder again and accept the Windows prompt.",
    );
  }
  const after = await checkWindowsDependenciesAsync(options);
  if (after.errors.length > 0) {
    throw new Error(
      `Windows sandbox setup did not complete: ${after.errors.join("; ")}`,
    );
  }
}

// Windows programs, srt-win among them, fail without these. They are copied by name instead of
// inheriting the whole server environment, which can hold secrets.
const SYSTEM_VARIABLES = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "COMSPEC",
  "PATHEXT",
  "OS",
  "COMPUTERNAME",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
  "LOCALAPPDATA",
  "APPDATA",
  "USERPROFILE",
  "USERNAME",
  "USERDOMAIN",
  "HOMEDRIVE",
  "HOMEPATH",
  "ALLUSERSPROFILE",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "CommonProgramFiles",
  "PUBLIC",
  "TEMP",
  "TMP",
] as const;

/** The variables of the real Windows user session that a launched Windows program needs. */
export function windowsSystemEnvironment(): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of SYSTEM_VARIABLES) {
    const value = process.env[name];
    if (value !== undefined && value !== "") found[name] = value;
  }
  return found;
}

/**
 * Windows PowerShell 5.1 has no `&&` or `||`, and models write them all the time. This rewrites the
 * ones outside quotes and brackets as statements it does have, keeping the shell's meaning: the
 * right side runs only when the left one succeeded (`&&`) or failed (`||`), judged left to right,
 * and the command's exit code is the last native program's.
 */
export function withChainOperators(command: string): string {
  const segments: string[] = [];
  const operators: ("&&" | "||")[] = [];
  let start = 0;
  let depth = 0;
  let quote: "'" | '"' | undefined;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command.charAt(i);
    if (quote !== undefined) {
      if (ch === "`" && quote === '"') i += 1;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "`") i += 1;
    else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
    else if (depth === 0 && (command.startsWith("&&", i) || command.startsWith("||", i))) {
      segments.push(command.slice(start, i));
      operators.push(command.startsWith("&&", i) ? "&&" : "||");
      i += 1;
      start = i + 1;
    }
  }
  if (operators.length === 0) return command;
  segments.push(command.slice(start));
  const steps = [`${segments[0]?.trim() ?? ""}; $__ok=$?`];
  operators.forEach((operator, index) => {
    const condition = operator === "&&" ? "$__ok" : "-not $__ok";
    steps.push(
      `if (${condition}) { ${segments[index + 1]?.trim() ?? ""}; $__ok=$? }`,
    );
  });
  steps.push(
    "if (-not $__ok) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }",
  );
  return steps.join("; ");
}

/** A PowerShell single-quoted string, so a value can never end the quotes or expand. */
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

// The sandboxed command starts with the sandbox user's own environment plus only what is passed in,
// so Builder's variables reach it as assignments in front of the command.
const FORWARDED = /^(BUILDER_|BUN_|npm_config_|HOME$|NO_COLOR$)/;

/**
 * `command` behind PowerShell assignments for the variables Builder set for this target, and a move
 * into `cwd`. The sandbox starts every command in C:\ whatever folder the caller is in.
 */
export function withWindowsEnvironment(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): string {
  const assignments = Object.entries(env)
    .filter(
      (entry): entry is [string, string] =>
        FORWARDED.test(entry[0]) && entry[1] !== undefined,
    )
    .map(([name, value]) => `$env:${name}=${quote(value)}`);
  return [
    ...assignments,
    `$env:PWD=${quote(cwd)}`,
    // PowerShell lists every parent folder to fix a path's capitalization, which the sandbox user
    // may not do, so a plain Set-Location fails and the command would start in C:\. A drive rooted
    // at the workspace has no parents to list.
    `New-PSDrive -Name ws -PSProvider FileSystem -Root ${quote(cwd)} -Scope Global | Out-Null`,
    "Set-Location -LiteralPath ws:\\",
    withChainOperators(command),
  ].join("; ");
}
