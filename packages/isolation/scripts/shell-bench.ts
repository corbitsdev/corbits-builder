// Compares the shells that could run an agent's commands on Windows, each with and without our shims.
//
//   bun packages/isolation/scripts/shell-bench.ts [--only=bun,busybox] [--out=<folder>]
//
// It runs unsandboxed, so it needs no administrator approval and finishes in a few minutes. It
// measures what a shell does with the POSIX-style commands a model writes; behaviour inside the
// sandbox (shell path, file grants) is checked separately by windows-sandbox-smoke.ts.
//
// The environment is controlled: PATH holds the Windows system folders, Bun, Node and Git's `cmd`
// folder only, as in Builder's sandbox. Git's own `usr\bin` is left out on purpose, since it would
// supply sed, grep and the rest and hide what each shell lacks.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createTarget, type Target } from "../src/target.ts";
import {
  windowsShimScripts,
  withChainOperators,
  withHereDocuments,
  withShimCommands,
  withWorkingRedirects,
} from "../src/windows.ts";

type Shell = {
  id: string;
  label: string;
  exe: string;
  args: (script: string) => string[];
  /** How our shims apply to this shell; absent when it already has the tools and syntax. */
  shim?: (script: string) => string;
};

// In the sandbox the shims must sit where the sandbox user can read them, as they do in the app's
// resources folder; the worktree is under the user's profile, which it cannot.
let sourceFolder = join(import.meta.dir, "..", "src");
if (process.argv.includes("--sandbox")) {
  const shared = "C:\\Users\\Public\\corbits-shim-bench";
  mkdirSync(shared, { recursive: true });
  for (const name of ["unix-tools.ts", "unix-grep.ts", "unix-printf.ts"])
    copyFileSync(join(sourceFolder, name), join(shared, name));
  sourceFolder = shared;
}
const shimScripts = windowsShimScripts(sourceFolder);
const bunExe = process.execPath;
const asShim = (script: string) =>
  withShimCommands(script, shimScripts, (name) => {
    const path = shimScripts.get(name) ?? "";
    return `bun --no-env-file '${path}' ${name}`;
  });

const toolsFolder = process.env.SHELL_BENCH_TOOLS ?? "";
const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
const SHELLS: Shell[] = [
  {
    id: "ps51",
    label: "PowerShell 5.1",
    exe: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    args: (s) => ["-NoProfile", "-NonInteractive", "-Command", s],
    shim: (s) => asShim(withChainOperators(s)),
  },
  {
    id: "ps7",
    label: "PowerShell 7",
    exe: join(
      homedir(),
      "AppData\\Local\\Microsoft\\WindowsApps\\Microsoft.PowerShell_8wekyb3d8bbwe\\pwsh.exe",
    ),
    args: (s) => ["-NoProfile", "-NonInteractive", "-Command", s],
    shim: asShim,
  },
  {
    id: "ps7msi",
    label: "PowerShell 7 (MSI install)",
    exe: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    args: (s) => ["-NoProfile", "-NonInteractive", "-Command", s],
    shim: asShim,
  },
  {
    id: "bun",
    label: "Bun shell",
    exe: bunExe,
    args: (s) => ["exec", s],
    shim: (s) => asShim(withWorkingRedirects(withHereDocuments(s))),
  },
  {
    id: "gitbash",
    label: "Git Bash",
    exe: gitBash,
    args: (s) => ["-c", s],
  },
  ...(toolsFolder
    ? [
        {
          id: "busybox",
          label: "BusyBox (busybox-w32)",
          // In the sandbox the file must sit where the sandbox user can read it.
          exe: (() => {
            const original = join(toolsFolder, "busybox", "busybox64.exe");
            if (!process.argv.includes("--sandbox")) return original;
            const copy = join(sourceFolder, "busybox64.exe");
            copyFileSync(original, copy);
            return copy;
          })(),
          args: (s: string) => ["sh", "-c", s],
        },
      ]
    : []),
];

type Case = {
  id: string;
  group: string;
  script: string;
  /** Receives stdout with CRLF kept, stderr and the exit code. */
  ok: (out: string, err: string, code: number | null) => boolean;
  /** Seconds; the default is 15. */
  timeout?: number;
};

const lines = (out: string) => out.replace(/\r/g, "").trim().split("\n");
const is = (want: string) => (out: string) =>
  lines(out).join("\n") === want.trim();

const CASES: Case[] = [
  // Chaining and exit codes
  { id: "and", group: "chaining", script: "echo a && echo b", ok: is("a\nb") },
  { id: "or", group: "chaining", script: "false || echo ok", ok: is("ok") },
  {
    id: "semicolon",
    group: "chaining",
    script: "echo a; echo b",
    ok: is("a\nb"),
  },
  {
    id: "exit-code",
    group: "chaining",
    script: "exit 3",
    ok: (_o, _e, code) => code === 3,
  },
  {
    id: "dollar-question",
    group: "chaining",
    script: "false; echo $?",
    ok: is("1"),
  },
  {
    id: "subshell-group",
    group: "chaining",
    script: "(cd sub && pwd) | head -n 1 | grep -c sub",
    ok: is("1"),
  },
  // Redirection
  {
    id: "redirect-write",
    group: "redirects",
    script: "echo hi > o.txt && cat o.txt",
    ok: is("hi"),
  },
  {
    id: "redirect-append",
    group: "redirects",
    script: "echo a >> p.txt; echo b >> p.txt; cat p.txt",
    ok: is("a\nb"),
  },
  {
    id: "devnull-stderr",
    group: "redirects",
    script: "ls nonexistent 2>/dev/null; echo done",
    ok: is("done"),
  },
  {
    id: "stderr-to-stdout-program",
    group: "redirects",
    script: `bun -e "console.error('E'); console.log('O')" 2>&1`,
    ok: (out) => /E/.test(out) && /O/.test(out),
  },
  {
    id: "stderr-to-stdout-builtin",
    group: "redirects",
    script: "ls nonexistent 2>&1 | head -n 1",
    ok: (out) => out.trim().length > 0,
  },
  // Heredocs, loops, conditions, substitution
  {
    id: "heredoc",
    group: "syntax",
    script: "cat > h.txt << 'EOF'\nline1\nline2\nEOF\ncat h.txt",
    ok: is("line1\nline2"),
  },
  {
    id: "heredoc-expand",
    group: "syntax",
    script: "X=7\ncat << EOF\nvalue $X\nEOF",
    ok: is("value 7"),
  },
  {
    id: "for-loop",
    group: "syntax",
    script: "for i in 1 2 3; do echo $i; done",
    ok: is("1\n2\n3"),
  },
  {
    id: "while-read",
    group: "syntax",
    script: 'cat a.txt | while read l; do echo "> $l"; done | head -n 1',
    ok: is("> alpha"),
  },
  {
    id: "if-test",
    group: "syntax",
    script: "if [ -f a.txt ]; then echo yes; else echo no; fi",
    ok: is("yes"),
  },
  {
    id: "test-dir",
    group: "syntax",
    script: "test -d sub && echo yes",
    ok: is("yes"),
  },
  {
    id: "command-substitution",
    group: "syntax",
    script: "echo $(echo hi)",
    ok: is("hi"),
  },
  {
    id: "backticks",
    group: "syntax",
    script: "echo `echo hi`",
    ok: is("hi"),
  },
  {
    id: "glob",
    group: "syntax",
    script: "ls *.txt | head -n 1",
    ok: is("a.txt"),
  },
  // Environment
  {
    id: "export",
    group: "environment",
    script: "export X=1 && echo $X",
    ok: is("1"),
  },
  {
    id: "inline-variable",
    group: "environment",
    script: `X=2 bun -e "console.log(process.env.X)"`,
    ok: is("2"),
  },
  {
    id: "home-set",
    group: "environment",
    script: "echo $HOME",
    ok: (out) => out.trim().length > 1,
  },
  {
    id: "output-lf",
    group: "environment",
    script: "echo a",
    ok: (out) => out === "a\n",
  },
  {
    id: "unicode",
    group: "environment",
    script: 'echo "héllo ✓"',
    ok: is("héllo ✓"),
  },
  // Arguments
  {
    id: "args-special",
    group: "arguments",
    script: `bun args.js 'a&b' 'c|d' '50%' 'q"x' '<>' '^'`,
    ok: is(`a&b|c|d|50%|q"x|<>|^`),
  },
  {
    id: "args-json",
    group: "arguments",
    script: `bun args.js '{"a":1,"b":[1,2]}'`,
    ok: is(`{"a":1,"b":[1,2]}`),
  },
  {
    id: "cmd-file-plain",
    group: "arguments",
    script: "./t.cmd 'a b'",
    ok: is("[a b]"),
  },
  {
    id: "cmd-file-special",
    group: "arguments",
    script: "./t.cmd 'a&b'",
    ok: is("[a&b]"),
  },
  {
    id: "npm-version",
    group: "arguments",
    script: "npm --version",
    ok: (out) => /^\d+\.\d+\.\d+/.test(out.trim()),
  },
  {
    id: "git-version",
    group: "arguments",
    script: "git --version",
    ok: (out) => out.trim().startsWith("git version"),
  },
  // Commands an agent expects
  {
    id: "cat",
    group: "tools",
    script: "cat a.txt",
    ok: is("alpha\nbeta\ngamma"),
  },
  { id: "head", group: "tools", script: "head -n 1 a.txt", ok: is("alpha") },
  { id: "tail", group: "tools", script: "tail -n 1 a.txt", ok: is("gamma") },
  {
    id: "tail-from",
    group: "tools",
    script: "tail -n +2 a.txt | head -n 1",
    ok: is("beta"),
  },
  {
    id: "head-bytes",
    group: "tools",
    script: "head -c 3 a.txt",
    ok: is("alp"),
  },
  {
    id: "wc-lines",
    group: "tools",
    script: "cat a.txt | wc -l",
    ok: (out) => out.trim() === "3",
  },
  {
    id: "head-endless",
    group: "tools",
    script: "yes | head -n 2",
    ok: is("y\ny"),
    timeout: 10,
  },
  { id: "grep-count", group: "tools", script: "grep -c a a.txt", ok: is("3") },
  {
    id: "grep-number",
    group: "tools",
    script: "grep -n beta a.txt",
    ok: is("2:beta"),
  },
  {
    id: "grep-invert-pipe",
    group: "tools",
    script: "cat a.txt | grep -v alpha | wc -l",
    ok: (out) => out.trim() === "2",
  },
  {
    id: "grep-recursive",
    group: "tools",
    script: "grep -rl gamma . | head -n 1",
    ok: (out) => /a\.txt/.test(out),
  },
  {
    id: "grep-extended",
    group: "tools",
    script: "grep -E '^(al|be)' a.txt | wc -l",
    ok: (out) => out.trim() === "2",
  },
  {
    id: "sed",
    group: "tools",
    script: "sed 's/a/A/' a.txt | head -n 1",
    ok: is("Alpha"),
  },
  {
    id: "awk",
    group: "tools",
    script: "echo 1 2 | awk '{print $2}'",
    ok: is("2"),
  },
  {
    id: "cut",
    group: "tools",
    script: "echo 'x y' | cut -d' ' -f2",
    ok: is("y"),
  },
  {
    id: "sort-uniq",
    group: "tools",
    script: "printf 'b\\na\\na\\n' | sort | uniq -c",
    ok: (out) => /2\s+a/.test(out) && /1\s+b/.test(out),
  },
  { id: "tr", group: "tools", script: "echo abc | tr a-z A-Z", ok: is("ABC") },
  {
    id: "find",
    group: "tools",
    script: "find . -name '*.txt' -not -path './x/*' | sort | head -n 1",
    ok: (out) => /a\.txt/.test(out),
  },
  { id: "tee", group: "tools", script: "echo hi | tee t.txt", ok: is("hi") },
  {
    id: "xargs",
    group: "tools",
    script: "echo a b | xargs -n1 echo",
    ok: is("a\nb"),
  },
  {
    id: "printf-format",
    group: "tools",
    script: "printf '%s-%03d\\n' x 7",
    ok: is("x-007"),
  },
  {
    id: "echo-e",
    group: "tools",
    script: "echo -e 'a\\tb'",
    ok: (out) => out.trim() === "a\tb",
  },
  {
    id: "date",
    group: "tools",
    script: "date +%Y",
    ok: (out) => /^20\d\d$/.test(out.trim()),
  },
  {
    id: "basename",
    group: "tools",
    script: "basename /x/y/b.txt",
    ok: is("b.txt"),
  },
  {
    id: "mkdir-rm",
    group: "tools",
    script: "mkdir -p x/y/z && ls x/y && rm -rf x && ls | grep -c '^x$'",
    ok: is("z\n0"),
  },
  {
    id: "cp-mv",
    group: "tools",
    script: "cp a.txt b.txt && mv b.txt c.txt && head -n 1 c.txt",
    ok: is("alpha"),
  },
  {
    id: "touch-chmod",
    group: "tools",
    script: "touch f && chmod +x f && echo ok",
    ok: is("ok"),
  },
  {
    id: "which",
    group: "tools",
    script: "command -v bun >/dev/null && echo found",
    ok: is("found"),
  },
  {
    id: "env-listing",
    group: "tools",
    script: "env | head -n 1",
    ok: (out) => out.trim().length > 0,
  },
];

const FIXTURE: Record<string, string> = {
  "a.txt": "alpha\nbeta\ngamma\n",
  "args.js": "console.log(process.argv.slice(2).join('|'))\n",
  "t.cmd": "@echo off\r\necho [%~1]\r\n",
};

function benchPath(): string {
  const system = process.env.SystemRoot ?? "C:\\Windows";
  return [
    `${system}\\System32`,
    system,
    `${system}\\System32\\WindowsPowerShell\\v1.0`,
    dirname(bunExe),
    "C:\\Program Files\\nodejs",
    "C:\\Program Files\\PowerShell\\7",
    "C:\\Program Files\\Git\\cmd",
  ].join(";");
}

type Result = {
  pass: boolean;
  ms: number;
  code: number | null;
  timedOut: boolean;
  out: string;
  err: string;
};

async function runCase(
  shell: Shell,
  script: string,
  timeoutSeconds: number,
  home: string,
): Promise<Result> {
  const work = mkdtempSync(join(tmpdir(), "shell-bench-"));
  try {
    mkdirSync(join(work, "sub"));
    for (const [name, content] of Object.entries(FIXTURE))
      writeFileSync(join(work, name), content);
    const started = performance.now();
    const child = Bun.spawn([shell.exe, ...shell.args(script)], {
      cwd: work,
      env: {
        PATH: benchPath(),
        SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
        USERPROFILE: home,
        HOME: home,
        TEMP: work,
        TMP: work,
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      Bun.spawnSync(["taskkill", "/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
      });
    }, timeoutSeconds * 1000);
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    clearTimeout(timer);
    return {
      pass: false,
      ms: Math.round(performance.now() - started),
      code,
      timedOut,
      out,
      err,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const sandboxMode = process.argv.includes("--sandbox");

const sandboxBase = join(
  process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData", "Local"),
  "corbits",
  "smoke",
);

async function openSandbox(): Promise<{ target: Target; workspace: string }> {
  mkdirSync(sandboxBase, { recursive: true });
  const folder = mkdtempSync(join(sandboxBase, "bench-"));
  const target = await createTarget({
    paths: {
      workspace: join(folder, "workspace"),
      home: join(folder, "home"),
      bin: join(folder, "bin"),
      state: join(folder, "state"),
      socket: join(folder, "sock", "s.sock"),
    },
    commands: [],
    token: "bench",
    denyRead: [homedir()],
  });
  // The sandbox's own folder holds .cmd wrappers for head, tail, wc, grep and printf, so a column
  // without our shims would still have them. --no-wrappers takes them away for a true baseline.
  if (process.argv.includes("--no-wrappers"))
    for (const entry of readdirSync(join(folder, "bin")))
      if (entry.endsWith(".cmd")) rmSync(join(folder, "bin", entry));
  return { target, workspace: join(folder, "workspace") };
}

async function runInSandbox(
  shell: Shell,
  box: { target: Target; workspace: string },
  script: string,
  timeoutSeconds: number,
): Promise<Result> {
  // Empty the folder without replacing it: a new folder would not carry the sandbox user's grant.
  mkdirSync(box.workspace, { recursive: true });
  for (const entry of readdirSync(box.workspace))
    rmSync(join(box.workspace, entry), { recursive: true, force: true });
  mkdirSync(join(box.workspace, "sub"), { recursive: true });
  for (const [name, content] of Object.entries(FIXTURE))
    writeFileSync(join(box.workspace, name), content);
  const started = performance.now();
  // PowerShell starts in the system drive's root under the sandbox logon; the app's own PowerShell
  // path begins by mapping a drive at the workspace and changing to it (a plain Set-Location is denied),
  // so the bench does too.
  const start = shell.id.startsWith("ps")
    ? `New-PSDrive -Name ws -PSProvider FileSystem -Root '${box.workspace}' -Scope Global | Out-Null; Set-Location -LiteralPath ws:\\; ${script}`
    : script;
  const outcome = await box.target.exec(start, {
    timeoutMs: timeoutSeconds * 1000,
    env: {
      BUILDER_SHELL_EXE: shell.exe,
      BUILDER_SHELL_ARGS: JSON.stringify(shell.args("").slice(0, -1)),
    },
  });
  return {
    pass: false,
    ms: Math.round(performance.now() - started),
    code: outcome.code,
    timedOut: outcome.timedOut,
    out: outcome.output,
    err: "",
  };
}

const only = (process.argv.find((a) => a.startsWith("--only=")) ?? "")
  .slice("--only=".length)
  .split(",")
  .filter(Boolean);
const outFolder =
  (process.argv.find((a) => a.startsWith("--out=")) ?? "").slice(6) ||
  join(tmpdir(), "shell-bench-results");
mkdirSync(outFolder, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "shell-bench-home-"));

type Column = { key: string; shell: Shell; shimmed: boolean };
const columns: Column[] = [];
for (const shell of SHELLS) {
  if (only.length > 0 && !only.includes(shell.id)) continue;
  columns.push({ key: shell.id, shell, shimmed: false });
  if (shell.shim)
    columns.push({ key: `${shell.id}+shims`, shell, shimmed: true });
}

const table: Record<string, Record<string, Result>> = {};
const aborted = new Set<string>();
for (const column of columns) {
  const row: Record<string, Result> = {};
  table[column.key] = row;
  const box = sandboxMode ? await openSandbox() : undefined;
  process.stdout.write(column.key.padEnd(16));
  for (const test of CASES) {
    const script =
      column.shimmed && column.shell.shim
        ? column.shell.shim(test.script)
        : test.script;
    const result = box
      ? await runInSandbox(column.shell, box, script, test.timeout ?? 30)
      : await runCase(column.shell, script, test.timeout ?? 15, home);
    result.pass =
      !result.timedOut && test.ok(result.out, result.err, result.code);
    row[test.id] = result;
    process.stdout.write(result.pass ? "." : "x");
    // Stop early when the first cases all fail the same way: the shell is not starting, and 60
    // identical errors tell nothing more than six.
    const done = Object.values(row);
    if (done.length === 6 && done.every((r) => !r.pass)) {
      const signature = (r: Result) =>
        (r.out || String(r.code)).replace(/\s+/g, " ").trim().slice(0, 80);
      if (new Set(done.map(signature)).size === 1) {
        console.log(
          `\n${column.key}: first 6 cases all failed the same way, stopping this column: ${signature(done[0] as Result)}`,
        );
        aborted.add(column.key);
        break;
      }
    }
  }
  console.log();
}
rmSync(home, { recursive: true, force: true });

writeFileSync(join(outFolder, "results.json"), JSON.stringify(table, null, 2));
const groups = [...new Set(CASES.map((c) => c.group))];
const rows: string[] = [];
rows.push(
  `| | ${columns.map((c) => c.key).join(" | ")} |`,
  `|---|${columns.map(() => "---").join("|")}|`,
);
for (const group of groups) {
  const members = CASES.filter((c) => c.group === group);
  rows.push(
    `| **${group}** (${members.length}) | ${columns
      .map(
        (c) =>
          `${members.filter((m) => table[c.key]?.[m.id]?.pass).length}/${members.length}`,
      )
      .join(" | ")} |`,
  );
}
rows.push(
  `| **total** (${CASES.length}) | ${columns
    .map(
      (c) =>
        `${CASES.filter((m) => table[c.key]?.[m.id]?.pass).length}/${CASES.length}`,
    )
    .join(" | ")} |`,
);
rows.push(
  "",
  "Note: the shim columns measure work in progress, not a finished product. Our shims (head, tail, wc,",
  "grep, printf and the Bun-shell workarounds) are not dev complete, and we are assessing a different",
  "direction so as not to spend effort reinventing tools that already exist.",
);
rows.push("", "Failures:");
for (const test of CASES) {
  const failing = columns.filter((c) => !table[c.key]?.[test.id]?.pass);
  if (failing.length > 0)
    rows.push(`- ${test.id}: ${failing.map((c) => c.key).join(", ")}`);
}
writeFileSync(join(outFolder, "summary.md"), rows.join("\n"));
console.log(`\n${rows.join("\n")}\n\nResults in ${outFolder}`);
