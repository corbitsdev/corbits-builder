import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

const COMMAND_KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{"]);

/**
 * Replaces each command Builder supplies (`builder`, `head`, ...), where it is the command of a
 * simple command, with `invoke(name)`. A `.cmd` shim cannot do this job: Bun refuses to hand a batch
 * file an argument holding `&`, `|`, `<`, `>`, `^`, `%` or a quote, which JSON and regular
 * expressions always do. `bun script.ts name` is a program, so its arguments arrive untouched.
 *
 * Only the command position is replaced, so `echo head` and `ls head` are left alone. It reads
 * quotes, `$( )`, pipes, `&&`, `;` and `if ...; then`, and leaves anything else as it was.
 */
export function withShimCommands(
  command: string,
  names: Pick<ReadonlySet<string>, "has" | "size">,
  invoke: (name: string) => string,
): string {
  if (names.size === 0) return command;
  let out = "";
  let atCommand = true;
  let redirectTarget = false;
  let i = 0;
  while (i < command.length) {
    const ch = command.charAt(i);
    if (ch === " " || ch === "\t" || ch === "\r") {
      out += ch;
      i += 1;
    } else if (ch === "\n" || ch === ";" || ch === "(" || ch === "`") {
      out += ch;
      i += 1;
      atCommand = true;
      redirectTarget = false;
    } else if (ch === ")") {
      out += ch;
      i += 1;
      atCommand = false;
    } else if (ch === "|" || ch === "&") {
      // `&>file` redirects; `|`, `||`, `&&` and `&` start another command.
      out += ch;
      i += 1;
      if (ch === "&" && command.charAt(i) === ">") {
        out += ">";
        i += 1;
        if (command.charAt(i) === ">") {
          out += ">";
          i += 1;
        }
        redirectTarget = true;
      } else {
        if (command.charAt(i) === ch) {
          out += ch;
          i += 1;
        }
        atCommand = true;
      }
    } else if (ch === "<" || ch === ">") {
      out += ch;
      i += 1;
      while (command.charAt(i) === ch) {
        out += ch;
        i += 1;
      }
      if (command.charAt(i) === "&") {
        // `2>&1`: the target is a file descriptor, consumed here.
        out += "&";
        i += 1;
        while (/[0-9-]/.test(command.charAt(i))) {
          out += command.charAt(i);
          i += 1;
        }
      } else {
        redirectTarget = true;
      }
    } else {
      // A word, up to an unquoted space or operator. Quotes and `$( )` stay inside it.
      let word = "";
      while (i < command.length) {
        const c = command.charAt(i);
        if (c === "'") {
          const end = command.indexOf("'", i + 1);
          const stop = end === -1 ? command.length : end + 1;
          word += command.slice(i, stop);
          i = stop;
        } else if (c === '"') {
          let j = i + 1;
          while (j < command.length && command.charAt(j) !== '"') j += command.charAt(j) === "\\" ? 2 : 1;
          word += command.slice(i, j + 1);
          i = j + 1;
        } else if (c === "\\") {
          word += command.slice(i, i + 2);
          i += 2;
        } else if (c === "$" && command.charAt(i + 1) === "(") {
          let depth = 1;
          let j = i + 2;
          while (j < command.length && depth > 0) {
            if (command.charAt(j) === "(") depth += 1;
            else if (command.charAt(j) === ")") depth -= 1;
            j += 1;
          }
          const inner = command.slice(i + 2, depth === 0 ? j - 1 : j);
          word += `$(${withShimCommands(inner, names, invoke)}${depth === 0 ? ")" : ""}`;
          i = j;
        } else if (/[\s;|&<>()`]/.test(c)) break;
        else {
          word += c;
          i += 1;
        }
      }
      if (redirectTarget) {
        redirectTarget = false;
        out += word;
      } else if (atCommand && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
        out += word;
      } else if (atCommand && COMMAND_KEYWORDS.has(word)) {
        out += word;
      } else if (atCommand && names.has(word)) {
        out += invoke(word);
        atCommand = false;
      } else {
        out += word;
        atCommand = false;
      }
    }
  }
  return out;
}

/** A single-quoted string for Bun's shell, which reads `\` literally inside quotes. */
export const posixQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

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

/** The Unix tools Builder supplies on Windows, where neither Windows nor Bun's shell has them. */
export const UNIX_TOOLS = ["head", "tail", "wc"] as const;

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

const SETUP_LOCK = join(
  process.env["LOCALAPPDATA"] ?? tmpdir(),
  "corbits",
  "sandbox-setup.lock",
);

async function prepare(allowLoopback: boolean): Promise<void> {
  const options = { srtWin: resolveSrtWin(windowsSrtWin), allowLoopback };
  const before = await checkWindowsDependenciesAsync(options);
  if (before.errors.length === 0) return;
  // Every command is its own process, and the first few can start together on a new machine. One
  // of them sets the sandbox up while the rest wait, so there is a single Windows prompt and no two
  // installs race to create the same account and firewall filter.
  await withSetupLock(SETUP_LOCK, async () => {
    const current = await checkWindowsDependenciesAsync(options);
    if (current.errors.length === 0) return;
    const installed = await installWindowsSandboxAsync({
      ...options,
      force: current.reinstallRequired !== undefined,
      // The install would otherwise make the user's tool folders and package-manager settings
      // readable to every command, among them .npmrc and .gitconfig, which can hold tokens, and
      // let it list the home folder. Commands here only need the folders Builder grants them.
      skipProfileGrant: true,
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
  });
}

const processIsRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    // EPERM: it exists and belongs to someone else. ESRCH: it is gone.
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Runs `work` while holding a lock shared by every process on the machine: a folder only one of them
 * can create. A lock whose owner has gone, or that is far older than any setup, is taken over.
 * Waiting is capped so a stuck Windows prompt fails the command instead of hanging it.
 */
export async function withSetupLock<T>(
  lock: string,
  work: () => Promise<T>,
  options: { waitMs?: number; staleMs?: number; pollMs?: number } = {},
): Promise<T> {
  const { waitMs = 10 * 60_000, staleMs = 15 * 60_000, pollMs = 250 } = options;
  const deadline = Date.now() + waitMs;
  await mkdir(dirname(lock), { recursive: true });
  for (;;) {
    try {
      await mkdir(lock);
      await writeFile(join(lock, "owner"), `${String(process.pid)} ${String(Date.now())}`);
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    }
    const [pid, since] = (await readFile(join(lock, "owner"), "utf8").catch(() => ""))
      .split(" ")
      .map(Number);
    const abandoned =
      pid === undefined || since === undefined
        ? (await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0)) > 5_000
        : !processIsRunning(pid) || Date.now() - since > staleMs;
    if (abandoned) {
      await rm(lock, { recursive: true, force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(
        "Another Builder window is still setting up the Windows sandbox. Wait for its prompt, then try again.",
      );
    }
    await Bun.sleep(pollMs);
  }
  try {
    return await work();
  } finally {
    await rm(lock, { recursive: true, force: true });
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
