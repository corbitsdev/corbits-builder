import { appendFileSync } from "node:fs";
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
  return process.env.BUILDER_WINDOWS_SHELL === "powershell"
    ? "powershell"
    : "bun";
}

/** `bun exec <script>`: the running Bun as the inner shell of the sandbox. */
export function bunBinShell(): { exe: string; args: string[] } {
  return { exe: process.execPath, args: ["exec"] };
}

const COMMAND_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "!",
  "{",
]);

type Names = Pick<ReadonlySet<string>, "has" | "size">;

/** The end of the `$( )` that starts at `start`, as the index just past its closing parenthesis. */
function endOfSubstitution(command: string, start: number): number {
  let depth = 1;
  let at = start + 2;
  while (at < command.length && depth > 0) {
    if (command.charAt(at) === "(") depth += 1;
    else if (command.charAt(at) === ")") depth -= 1;
    at += 1;
  }
  return at;
}

/** One quoted or escaped piece of a word starting at `at`, or undefined when it is plain text. */
function quotedPiece(
  command: string,
  at: number,
): { text: string; next: number } | undefined {
  const c = command.charAt(at);
  if (c === "'") {
    const end = command.indexOf("'", at + 1);
    const next = end === -1 ? command.length : end + 1;
    return { text: command.slice(at, next), next };
  }
  if (c === '"') {
    let j = at + 1;
    while (j < command.length && command.charAt(j) !== '"')
      j += command.charAt(j) === "\\" ? 2 : 1;
    return { text: command.slice(at, j + 1), next: j + 1 };
  }
  if (c === "\\") return { text: command.slice(at, at + 2), next: at + 2 };
  return undefined;
}

/** A word up to an unquoted space or operator; commands inside `$( )` are rewritten too. */
function readWord(
  command: string,
  start: number,
  names: Names,
  invoke: (name: string) => string,
): { word: string; next: number } {
  let word = "";
  let at = start;
  while (at < command.length) {
    const quoted = quotedPiece(command, at);
    if (quoted !== undefined) {
      word += quoted.text;
      at = quoted.next;
    } else if (command.charAt(at) === "$" && command.charAt(at + 1) === "(") {
      const next = endOfSubstitution(command, at);
      const closed = command.charAt(next - 1) === ")";
      const inner = command.slice(at + 2, closed ? next - 1 : next);
      word += `$(${withShimCommands(inner, names, invoke)}${closed ? ")" : ""}`;
      at = next;
    } else if (/[\s;|&<>()`]/.test(command.charAt(at))) break;
    else {
      word += command.charAt(at);
      at += 1;
    }
  }
  return { word, next: at };
}

/** An operator at `at`: its text, whether a command follows it, and whether a file name does. */
function readOperator(
  command: string,
  at: number,
): { text: string; command: boolean | undefined; target: boolean } {
  const ch = command.charAt(at);
  if (ch === "\n" || ch === ";" || ch === "(" || ch === "`")
    return { text: ch, command: true, target: false };
  if (ch === ")") return { text: ch, command: false, target: false };
  if (ch === "|" || ch === "&") {
    // `&>file` redirects; `|`, `||`, `&&` and `&` start another command.
    if (ch === "&" && command.charAt(at + 1) === ">") {
      const text = command.charAt(at + 2) === ">" ? "&>>" : "&>";
      return { text, command: undefined, target: true };
    }
    return {
      text: command.charAt(at + 1) === ch ? ch + ch : ch,
      command: true,
      target: false,
    };
  }
  // `<` or `>`, repeated, then either `&1` (a descriptor, no file name follows) or a file name.
  let text = ch;
  while (command.charAt(at + text.length) === ch) text += ch;
  if (command.charAt(at + text.length) !== "&")
    return { text, command: false, target: true };
  text += "&";
  while (/[0-9-]/.test(command.charAt(at + text.length)))
    text += command.charAt(at + text.length);
  return { text, command: false, target: false };
}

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
  names: Names,
  invoke: (name: string) => string,
): string {
  if (names.size === 0) return command;
  let out = "";
  let atCommand = true;
  let redirectTarget = false;
  let at = 0;
  while (at < command.length) {
    const ch = command.charAt(at);
    if (ch === " " || ch === "\t" || ch === "\r") {
      out += ch;
      at += 1;
    } else if (/[\n;()`|&<>]/.test(ch)) {
      const operator = readOperator(command, at);
      out += operator.text;
      at += operator.text.length;
      if (operator.command !== undefined) atCommand = operator.command;
      redirectTarget = operator.target;
    } else {
      const { word, next } = readWord(command, at, names, invoke);
      at = next;
      const isCommand: boolean = atCommand && !redirectTarget;
      redirectTarget = false;
      if (isCommand && names.has(word)) {
        out += invoke(word);
        atCommand = false;
      } else if (isCommand) {
        out += word;
        // Assignments and keywords leave the next word in command position.
        atCommand =
          /^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || COMMAND_KEYWORDS.has(word);
      } else {
        out += word;
      }
    }
  }
  return out;
}

/** True when `version` (such as "1.4.5" or "1.5.0-canary.3") is older than `than`. */
function bunOlderThan(
  version: string,
  than: readonly [number, number, number],
): boolean {
  const [major = 0, minor = 0, patch = 0] = version
    .split(/[.-]/)
    .slice(0, 3)
    .map(Number);
  if (major !== than[0]) return major < than[0];
  if (minor !== than[1]) return minor < than[1];
  return patch < than[2];
}

/** The first Bun in which a bare `cmd 2>&1` keeps its output; seen working in 1.5.0 canary. */
const BARE_STDERR_FIXED_IN = [1, 5, 0] as const;

// A `2>&1`, `1>&2` or `>&2` standing as a word of its own.
const DUPLICATE = /(?:2>&1|1>&2|>&2)(?![^\s;|&()])/y;

/**
 * TEMPORARY WORKAROUND for a bug in Bun's shell on Windows. Delete this function, its call in
 * sandbox-run.ts and its tests when Bun fixes the cases below (the tripwire tests in windows.test.ts
 * fail once it has), which is expected with Bun 1.5.
 *
 * On Windows, Bun 1.4.5's shell mishandles redirects that duplicate one stream onto another when
 * they follow an external program (`git`, `bun`, `builder`, ...):
 *
 * - `cmd 2>&1` and `cmd 2>&1 | x` run but print nothing, not even the program's own output, and
 *   report success. Models write `2>&1` constantly, so they were told that every command was silent.
 * - `cmd >&2` and `cmd 1>&2` lose their output or fail the whole command.
 * - `cmd > file 2>&1` and `cmd 2>&1 > file` fail with "Failed to run script ... [eval]".
 *
 * Bun 1.5.0 canary prints both streams for a bare `cmd 2>&1` but still fails the other two, so
 * that rewrite stops at 1.5.0 and the other two stay until their tripwire test fails.
 *
 * What the command is rewritten to, outside quotes and outside `$( )` and backticks (where Bun's
 * shell already gets these right):
 *
 * - `> file 2>&1` becomes `&> file` (and `>>` becomes `&>>`), which Bun handles.
 * - A bare `2>&1`, `1>&2` or `>&2` is dropped. The command's output is its stdout and stderr
 *   together anyway, so nothing is lost; the one difference is that in `cmd 2>&1 | filter` the
 *   filter no longer sees stderr, which then appears unfiltered.
 */
export function withWorkingRedirects(
  command: string,
  bunVersion: string = Bun.version,
): string {
  const dropsBareStderr = bunOlderThan(bunVersion, BARE_STDERR_FIXED_IN);
  const edits: { start: number; end: number; text: string }[] = [];
  // The `>` or `>>` that sends stdout to a file in the command being read, if there is one.
  let toFile: { start: number; end: number; append: boolean } | undefined;
  let quote: string | undefined;
  let depth = 0;
  let backtick = false;
  const plain = (c: string | undefined) =>
    c === undefined || /[\s;|&()]/.test(c);
  let at = 0;
  while (at < command.length) {
    const c = command.charAt(at);
    if (quote !== undefined) {
      if (c === "\\" && quote === '"') at += 1;
      else if (c === quote) quote = undefined;
      at += 1;
    } else if (c === "\\") {
      at += 2;
    } else if (c === "'" || c === '"') {
      quote = c;
      at += 1;
    } else if (c === "`") {
      backtick = !backtick;
      at += 1;
    } else if (c === "$" && command.charAt(at + 1) === "(") {
      depth += 1;
      at += 2;
    } else if (depth > 0 || backtick) {
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
      at += 1;
    } else if (c === "\n" || c === ";" || c === "|") {
      toFile = undefined;
      at += 1;
    } else if (c === "&") {
      // `&>` and `&>>` redirect both streams; `&` and `&&` end the command.
      if (command.charAt(at + 1) !== ">") toFile = undefined;
      at += command.charAt(at + 1) === ">" ? 2 : 1;
    } else {
      DUPLICATE.lastIndex = at;
      const duplicate =
        at === 0 || plain(command.charAt(at - 1))
          ? DUPLICATE.exec(command)
          : null;
      if (duplicate !== null) {
        const end = at + duplicate[0].length;
        if (duplicate[0] === "2>&1" && toFile !== undefined) {
          edits.push({
            start: toFile.start,
            end: toFile.end,
            text: toFile.append ? "&>>" : "&>",
          });
          edits.push({ start: at, end, text: "" });
          toFile = undefined;
        } else if (duplicate[0] !== "2>&1" || dropsBareStderr) {
          edits.push({ start: at, end, text: "" });
        }
        at = end;
      } else if (c === ">") {
        const append = command.charAt(at + 1) === ">";
        const length = append ? 2 : 1;
        const after = command.charAt(at + length);
        const fd = command.charAt(at - 1);
        const numbered = /[0-9]/.test(fd) && plain(command.charAt(at - 2));
        // `>&-` and the like are left alone, and so is `2> file`, which goes to its own file.
        if (after !== "&" && !(numbered && fd === "2"))
          toFile = { start: numbered ? at - 1 : at, end: at + length, append };
        at += length;
      } else {
        at += 1;
      }
    }
  }
  let out = command;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

/**
 * For each character of `command`, whether it sits outside quotes, `$( )`, backticks and a
 * backslash escape. Rewrites only touch such characters.
 */
function outsideQuotes(command: string): boolean[] {
  const top = Array.from({ length: command.length }, () => false);
  let quote: string | undefined;
  let depth = 0;
  let backtick = false;
  let at = 0;
  while (at < command.length) {
    const c = command.charAt(at);
    if (quote !== undefined) {
      if (c === "\\" && quote === '"') at += 1;
      else if (c === quote) quote = undefined;
    } else if (c === "\\") {
      at += 1;
    } else if (c === "'" || c === '"') {
      quote = c;
    } else if (c === "`") {
      backtick = !backtick;
    } else if (c === "$" && command.charAt(at + 1) === "(") {
      depth += 1;
      at += 1;
    } else if (depth > 0) {
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
    } else if (!backtick) {
      top[at] = true;
    }
    at += 1;
  }
  return top;
}

/** The first heredoc outside quotes, as where its command starts and what it spans. */
function findHereDocument(command: string):
  | {
      commandStart: number;
      operatorStart: number;
      operatorEnd: number;
      lineEnd: number;
      bodyEnd: number;
      body: string;
      literal: boolean;
    }
  | undefined {
  const top = outsideQuotes(command);
  let commandStart = 0;
  for (let at = 0; at < command.length; at += 1) {
    if (!top[at]) continue;
    const c = command.charAt(at);
    const prev = command.charAt(at - 1);
    const next = command.charAt(at + 1);
    if (c === "\n" || c === ";" || c === "|" || c === "(") {
      commandStart = at + 1;
    } else if (c === "&" && prev !== ">" && next !== ">") {
      commandStart = at + 1;
    } else if (c === "<" && next === "<" && prev !== "<") {
      if (command.charAt(at + 2) === "<") {
        at += 2; // a here-string, which this does not rewrite
        continue;
      }
      let cursor = at + 2;
      const stripTabs = command.charAt(cursor) === "-";
      if (stripTabs) cursor += 1;
      while (/[ \t]/.test(command.charAt(cursor))) cursor += 1;
      const word = /^(?:'([^'\n]*)'|"([^"\n]*)"|(\\?)([^\s;|&<>()'"\\]+))/.exec(
        command.slice(cursor),
      );
      if (word === null) return undefined;
      const delimiter = word[1] ?? word[2] ?? word[4] ?? "";
      const literal = word[4] === undefined || word[3] === "\\";
      const operatorEnd = cursor + word[0].length;
      const lineEnd = command.indexOf("\n", operatorEnd);
      if (lineEnd === -1) return undefined;
      const lines: string[] = [];
      let bodyEnd = command.length;
      let lineStart = lineEnd + 1;
      while (lineStart <= command.length) {
        const newline = command.indexOf("\n", lineStart);
        const stop = newline === -1 ? command.length : newline;
        let line = command.slice(lineStart, stop);
        const bare = line.replace(/\r$/, "");
        if ((stripTabs ? bare.replace(/^\t+/, "") : bare) === delimiter) {
          bodyEnd = stop;
          break;
        }
        if (stripTabs) line = line.replace(/^\t+/, "");
        lines.push(line);
        if (newline === -1) break;
        lineStart = newline + 1;
      }
      let start = commandStart;
      while (/[ \t]/.test(command.charAt(start))) start += 1;
      return {
        commandStart: start,
        operatorStart: at,
        operatorEnd,
        lineEnd,
        bodyEnd,
        body: lines.length === 0 ? "" : `${lines.join("\n")}\n`,
        literal,
      };
    }
  }
  return undefined;
}

/**
 * TEMPORARY WORKAROUND for a bug in Bun's shell on Windows. Delete this function, its tests and its
 * call in sandbox-run.ts when Bun supports heredocs (the tripwire test in windows.test.ts fails once
 * it does). Neither Bun 1.4.5 nor the 1.5.0 canary does.
 *
 * Bun's shell rejects a heredoc (`cat > f <<'EOF' ... EOF`) with "expected a command or assignment
 * but got: Redirect", and a here-string (`<<<`) the same way. Models write heredocs to create files,
 * so each one cost a failed call.
 *
 * A heredoc is rewritten to the equivalent pipe, `echo -n '<body>' | cat > f`. The body is quoted
 * exactly (single quotes, as written) when the delimiter is quoted (`<<'EOF'`, `<<"EOF"`, `<<\EOF`),
 * and in double quotes, so that `$VAR`, `$( )` and backticks expand as they would, when it is not.
 * `<<-` strips leading tabs. Only heredocs outside quotes, `$( )` and backticks are rewritten, and
 * here-strings are left as they are.
 *
 * Limit: the whole command travels as one Windows command line, which holds about 32,000
 * characters, so a body of that size still fails; the sandbox runner says so instead of crashing.
 */
export function withHereDocuments(command: string): string {
  let out = command;
  // One at a time: each rewrite moves the next heredoc's body up behind its own line.
  for (let round = 0; round < 50; round += 1) {
    const found = findHereDocument(out);
    if (found === undefined) return out;
    const body = found.literal
      ? posixQuote(found.body)
      : `"${found.body.replace(/\\"|"/g, (m) => (m === '"' ? '\\"' : '\\\\\\"'))}"`;
    out =
      out.slice(0, found.commandStart) +
      `echo -n ${body} | ` +
      out.slice(found.commandStart, found.operatorStart) +
      out.slice(found.operatorEnd, found.lineEnd) +
      out.slice(found.bodyEnd);
  }
  return out;
}

/**
 * What a model is told when a command is too long to start. Windows passes the whole command as one
 * command line of at most 32,767 characters, and Builder's own wrapper takes about 5,000 of them,
 * so the command may hold about 25,000 (measured). Long file contents need to be written in pieces.
 */
export function commandTooLongMessage(length: number): string {
  return `The command is too long for Windows (${String(length)} characters; about 25,000 is the most). Write the file in smaller pieces: create it with the first part, then add the rest with >> in further commands.`;
}

/** A single-quoted string for Bun's shell, which reads `\` literally inside quotes. */
export const posixQuote = (value: string) =>
  `'${value.replaceAll("'", "'\\''")}'`;

/** The Bun-shell counterpart of {@link withWindowsEnvironment}: exports, then a move into `cwd`. */
export function withBunShellEnvironment(
  command: string,
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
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

/**
 * Experiment only: BUILDER_SHELL_EXE (and BUILDER_SHELL_ARGS, a JSON array) name a shell for the
 * runner to use as it stands, with no rewriting. shell-bench.ts sets them to compare shells.
 */
export function shellOverride(): { exe: string; args: string[] } | undefined {
  const exe = process.env["BUILDER_SHELL_EXE"];
  if (!exe) return undefined;
  const args = JSON.parse(
    process.env["BUILDER_SHELL_ARGS"] ?? "[]",
  ) as string[];
  return { exe, args };
}

const LOGGED_TEXT = 4000;

/**
 * Appends one JSON line per event to the file BUILDER_COMMAND_LOG names, or undefined when it is not
 * set. The desktop app sets it under BUILDER_DEBUG=1. A command's own text can hold file contents,
 * so each text is cut, and the file is for the person debugging on their own machine.
 */
export function commandLogger():
  | ((event: Record<string, string | number>) => void)
  | undefined {
  const path = process.env["BUILDER_COMMAND_LOG"];
  if (!path) return undefined;
  return (event) => {
    const cut = Object.fromEntries(
      Object.entries(event).map(([key, value]) => [
        key,
        typeof value === "string" && value.length > LOGGED_TEXT
          ? `${value.slice(0, LOGGED_TEXT)}... (${String(value.length)} characters)`
          : value,
      ]),
    );
    try {
      appendFileSync(
        path,
        `${JSON.stringify({ time: new Date().toISOString(), ...cut })}\n`,
      );
    } catch {
      // A log that cannot be written must not stop the command.
    }
  };
}

/** The Unix tools Builder supplies on Windows, where neither Windows nor Bun's shell has them. */
export const UNIX_TOOLS = ["head", "tail", "wc", "grep", "printf"] as const;

let ready: Promise<void> | undefined;

/**
 * Makes sure the machine's sandbox user and firewall filter exist, installing them the first time
 * (which shows the UAC prompt). Safe to call for every command: it checks once per process, and a
 * failed or declined install is tried again on the next call.
 *
 * @param allowLoopback must match the sandbox settings' `network.allowLocalBinding`
 */
export function ensureWindowsSandbox(allowLoopback: boolean): Promise<void> {
  ready ??= attempt(allowLoopback);
  return ready;
}

async function attempt(allowLoopback: boolean): Promise<void> {
  try {
    await prepare(allowLoopback);
  } catch (cause) {
    ready = undefined;
    throw cause;
  }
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
      await writeFile(
        join(lock, "owner"),
        `${String(process.pid)} ${String(Date.now())}`,
      );
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    }
    const [pid, since] = (
      await readFile(join(lock, "owner"), "utf8").catch(() => "")
    )
      .split(" ")
      .map(Number);
    const abandoned =
      pid === undefined || since === undefined
        ? (await stat(lock).then(
            (s) => Date.now() - s.mtimeMs,
            () => 0,
          )) > 5_000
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
    else if (
      depth === 0 &&
      (command.startsWith("&&", i) || command.startsWith("||", i))
    ) {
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
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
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

/**
 * The prefix of the neutral names under which a command's variables travel to the runner. No name a
 * caller chose may be a variable of the runner itself, which loads code before the sandbox applies,
 * so the values arrive under these and the runner puts each back under its own name only once it is
 * ready to start the command.
 */
export const VALUE_CARRIER = "BUILDER_SANDBOX_VALUE_";

/**
 * Gives each carried value back its name (the n-th name is carried as `${VALUE_CARRIER}n`) and
 * removes every carrier, so the command's process sees the variables as the caller set them and
 * none of the carriers. On POSIX a shell snippet does this inside the sandbox; Windows has no such
 * shell, so the runner does it for the process it launches.
 */
export function restoreCarriedVariables(names: readonly string[]): void {
  const values = names.map(
    (_, index) => process.env[`${VALUE_CARRIER}${String(index)}`],
  );
  for (const key of Object.keys(process.env))
    if (key.startsWith(VALUE_CARRIER)) Reflect.deleteProperty(process.env, key);
  names.forEach((name, index) => {
    const value = values[index];
    if (value !== undefined && name !== "" && !name.includes("="))
      process.env[name] = value;
  });
}

/** The names a runner was given on its command line, or none when it was not given a list of strings. */
export function parseCarriedNames(text: string): string[] {
  const parsed: unknown = JSON.parse(text);
  // A name that is not text keeps its place, blank, since a name's place is how it finds its value.
  return Array.isArray(parsed)
    ? parsed.map((name): string => (typeof name === "string" ? name : ""))
    : [];
}

/**
 * The environment of the runner itself, which runs as the real user before the sandbox starts: what
 * a Windows program needs to start, a PATH of Bun and the system folders only, and a temp folder of
 * its own, so nothing the caller set reaches it.
 */
export function windowsRunnerEnvironment(
  bunDirectory: string,
  tmp: string,
): Record<string, string> & { PATH: string } {
  const system = windowsSystemEnvironment();
  const root = system["SystemRoot"] ?? "C:\\Windows";
  // Where the runner appends what it ran, when the person turned that on (see commandLogger).
  const log = process.env["BUILDER_COMMAND_LOG"];
  return {
    ...system,
    ...(log ? { BUILDER_COMMAND_LOG: log } : {}),
    TEMP: tmp,
    TMP: tmp,
    PATH: [bunDirectory, join(root, "System32"), root].join(";"),
  };
}

/** The PATH of the real Windows user session, which commands search after Builder's own folders. */
export function hostPathVariable(): string {
  return process.env["PATH"] ?? "";
}

/**
 * The commands to run as `bun <script> <name>`: those the target supplies (`BUILDER_COMMANDS`, run
 * through the shim) and the Unix tools, with the script that serves each. `folder` holds both.
 */
export function windowsShimScripts(folder: string): Map<string, string> {
  const scripts = new Map<string, string>();
  for (const name of (process.env["BUILDER_COMMANDS"] ?? "").split(",")) {
    if (name !== "") scripts.set(name, join(folder, "shim.ts"));
  }
  for (const name of UNIX_TOOLS)
    scripts.set(name, join(folder, "unix-tools.ts"));
  return scripts;
}

/** The environment the sandbox wrapper built for the command's process. */
export const environmentOf = (wrapped: {
  env: Record<string, string | undefined>;
}) => wrapped.env;
