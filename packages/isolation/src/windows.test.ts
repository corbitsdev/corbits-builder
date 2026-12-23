import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  commandLogger,
  parseCarriedNames,
  restoreCarriedVariables,
  VALUE_CARRIER,
  windowsRunnerEnvironment,
  withChainOperators,
  withHereDocuments,
  withSetupLock,
  withShimCommands,
  withWorkingRedirects,
} from "./windows.ts";

describe("withChainOperators", () => {
  test("leaves a command without && or || alone", () => {
    expect(withChainOperators("ls | Select-Object -First 3")).toBe(
      "ls | Select-Object -First 3",
    );
  });

  test("rewrites && so the right side runs only after success", () => {
    const out = withChainOperators("cd app && bun install");
    expect(out).toContain("cd app; $__ok=$?");
    expect(out).toContain("if ($__ok) { bun install; $__ok=$? }");
    expect(out).toContain("exit $LASTEXITCODE");
  });

  test("rewrites || so the right side runs only after failure", () => {
    expect(withChainOperators("test-a || echo failed")).toContain(
      "if (-not $__ok) { echo failed; $__ok=$? }",
    );
  });

  test("judges a mixed chain left to right", () => {
    const out = withChainOperators("a && b || c");
    expect(out.indexOf("if ($__ok) { b")).toBeLessThan(
      out.indexOf("if (-not $__ok) { c"),
    );
  });

  test("ignores operators inside quotes, brackets and subexpressions", () => {
    for (const command of [
      `bash -c "a && b"`,
      "echo 'a || b'",
      "if (($x -eq 1) -and ($y -eq 2)) { echo a && echo b }",
      "echo $(a && b)",
      "echo [a && b]",
    ])
      expect(withChainOperators(command)).toBe(command);
  });

  test("keeps an escaped quote inside a string", () => {
    const command = 'echo "say `"hi`" && bye"';
    expect(withChainOperators(command)).toBe(command);
  });
});

describe("withShimCommands", () => {
  const names = new Set(["builder", "head"]);
  const swap = (command: string) =>
    withShimCommands(command, names, (name) => `<<${name}>>`);

  test("replaces a supplied command where a command is expected, arguments untouched", () => {
    expect(swap("builder ping")).toBe("<<builder>> ping");
    expect(swap(`builder execute --input '{"a":"b&c|d"}'`)).toBe(
      `<<builder>> execute --input '{"a":"b&c|d"}'`,
    );
  });

  test("replaces it after pipes, chains, semicolons and newlines", () => {
    expect(swap("cat f | head -n 2")).toBe("cat f | <<head>> -n 2");
    expect(swap("ls && builder x || head y; builder z")).toBe(
      "ls && <<builder>> x || <<head>> y; <<builder>> z",
    );
    expect(swap("ls\nbuilder x")).toBe("ls\n<<builder>> x");
  });

  test("leaves the name alone when it is an argument, a file or a quoted word", () => {
    expect(swap("echo builder head")).toBe("echo builder head");
    expect(swap("bun run builder")).toBe("bun run builder");
    expect(swap("cat > builder")).toBe("cat > builder");
    expect(swap(`echo "builder | head"`)).toBe(`echo "builder | head"`);
    expect(swap("echo 'a; builder x'")).toBe("echo 'a; builder x'");
  });

  test("sees past variable assignments, keywords and command substitution", () => {
    expect(swap("X=1 builder x")).toBe("X=1 <<builder>> x");
    expect(swap("if true; then builder x; fi")).toBe(
      "if true; then <<builder>> x; fi",
    );
    expect(swap("echo $(builder x | head -1)")).toBe(
      "echo $(<<builder>> x | <<head>> -1)",
    );
  });

  test("does not mistake a redirection for the start of a command", () => {
    expect(swap("builder x 2>&1 | head -3")).toBe(
      "<<builder>> x 2>&1 | <<head>> -3",
    );
    expect(swap("ls > out.txt && builder x")).toBe(
      "ls > out.txt && <<builder>> x",
    );
    expect(swap("ls &> builder")).toBe("ls &> builder");
  });

  test("leaves a command alone when nothing is supplied", () => {
    expect(
      withShimCommands("builder x", new Set(), (name) => name.toUpperCase()),
    ).toBe("builder x");
  });
});

/** The message a promise fails with, or "" when it succeeds. */
async function failureOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }
  return "";
}

describe("withSetupLock", () => {
  const temp = async () =>
    join(await mkdtemp(join(tmpdir(), "builder-lock-")), "setup.lock");
  const clean = (lock: string) =>
    rm(join(lock, ".."), { recursive: true, force: true });

  test("runs the work, returns its result and frees the lock", async () => {
    const lock = await temp();
    try {
      expect(await withSetupLock(lock, () => Promise.resolve("done"))).toBe(
        "done",
      );
      await mkdir(lock); // it can be taken again
    } finally {
      await clean(lock);
    }
  });

  test("lets only one of several callers work at a time", async () => {
    const lock = await temp();
    let active = 0;
    let most = 0;
    const work = async () => {
      active += 1;
      most = Math.max(most, active);
      await Bun.sleep(40);
      active -= 1;
    };
    try {
      await Promise.all(
        [1, 2, 3, 4].map(() => withSetupLock(lock, work, { pollMs: 10 })),
      );
      expect(most).toBe(1);
    } finally {
      await clean(lock);
    }
  });

  test("frees the lock when the work fails", async () => {
    const lock = await temp();
    try {
      expect(
        await failureOf(
          withSetupLock(lock, () => Promise.reject(new Error("no"))),
        ),
      ).toBe("no");
      expect(await withSetupLock(lock, () => Promise.resolve(1))).toBe(1);
    } finally {
      await clean(lock);
    }
  });

  test("takes over a lock whose owner has gone", async () => {
    const lock = await temp();
    try {
      await mkdir(lock, { recursive: true });
      await writeFile(join(lock, "owner"), `2147483646 ${String(Date.now())}`);
      expect(
        await withSetupLock(lock, () => Promise.resolve("ok"), { pollMs: 10 }),
      ).toBe("ok");
    } finally {
      await clean(lock);
    }
  });

  test("gives up, with a message, when a live process keeps the lock", async () => {
    const lock = await temp();
    try {
      await mkdir(lock, { recursive: true });
      await writeFile(
        join(lock, "owner"),
        `${String(process.pid)} ${String(Date.now())}`,
      );
      expect(
        await failureOf(
          withSetupLock(lock, () => Promise.resolve(1), {
            waitMs: 150,
            pollMs: 20,
          }),
        ),
      ).toContain("still setting up");
    } finally {
      await clean(lock);
    }
  });
});

describe("withWorkingRedirects", () => {
  const old = "1.4.5";
  const fix = (command: string, version = old) =>
    withWorkingRedirects(command, version);

  test("leaves a command without these redirects alone", () => {
    for (const command of [
      "git status",
      "cat a.txt | head -5",
      "echo hi > out.txt",
      "bun x.ts 2> err.txt",
      "bun x.ts &> both.txt",
      "ls && echo done",
    ])
      expect(fix(command)).toBe(command);
  });

  test("drops a bare 2>&1, with or without a pipe after it", () => {
    expect(fix("git --version 2>&1")).toBe("git --version ");
    expect(fix("builder discover 2>&1 | head -5")).toBe(
      "builder discover  | head -5",
    );
    expect(fix("a 2>&1; b 2>&1")).toBe("a ; b ");
  });

  test("turns > file 2>&1 into &> file, and >> file 2>&1 into &>> file", () => {
    expect(fix("bun x.ts > out.txt 2>&1")).toBe("bun x.ts &> out.txt ");
    expect(fix("bun x.ts >> out.txt 2>&1")).toBe("bun x.ts &>> out.txt ");
    expect(fix("bun x.ts 1> out.txt 2>&1")).toBe("bun x.ts &> out.txt ");
    expect(fix("a > one.txt; b 2>&1")).toBe("a > one.txt; b ");
  });

  test("drops 2>&1 written before a file redirect, which sends stderr on as it was", () => {
    expect(fix("bun x.ts 2>&1 > out.txt")).toBe("bun x.ts  > out.txt");
  });

  test("drops >&2 and 1>&2", () => {
    expect(fix("echo oops >&2")).toBe("echo oops ");
    expect(fix("echo oops 1>&2")).toBe("echo oops ");
  });

  test("leaves quoted text, $( ) and backticks alone", () => {
    for (const command of [
      "echo '2>&1'",
      'echo "x 2>&1 y"',
      'echo "a \\" 2>&1"',
      'out=$(git --version 2>&1); echo "$out"',
      "out=`git --version 2>&1`",
      "echo $(echo $(a 2>&1))",
      "echo a\\ 2>&1b",
    ])
      expect(fix(command)).toBe(command);
  });

  test("does not touch 2>&1 glued to another word", () => {
    expect(fix("echo x2>&1")).toBe("echo x2>&1");
    expect(fix("echo 2>&1x")).toBe("echo 2>&1x");
  });

  test("from Bun 1.5.0 a bare 2>&1 stays, but the shapes still broken are rewritten", () => {
    expect(fix("git --version 2>&1", "1.5.0")).toBe("git --version 2>&1");
    expect(fix("git --version 2>&1", "1.5.0-canary.7")).toBe(
      "git --version 2>&1",
    );
    expect(fix("git --version 2>&1", "1.4.9")).toBe("git --version ");
    expect(fix("bun x.ts > o.txt 2>&1", "1.5.0")).toBe("bun x.ts &> o.txt ");
    expect(fix("echo oops >&2", "1.5.0")).toBe("echo oops ");
  });
});

// The real Bun shell, as the sandbox runs commands (`bun exec`). It checks that the rewritten
// commands print what they should, and that the bug the rewrite works around is still there.
// When a tripwire test below fails, Bun has fixed that case: delete withWorkingRedirects.
describe("withWorkingRedirects in Bun's shell", () => {
  const program = `bun -e 'console.log("OUT");console.error("ERR")'`;
  async function shell(command: string) {
    const folder = await mkdtemp(join(tmpdir(), "builder-redirect-"));
    try {
      const run = Bun.spawnSync([process.execPath, "exec", command], {
        cwd: folder,
        stdout: "pipe",
        stderr: "pipe",
      });
      return {
        code: run.exitCode,
        stdout: run.stdout.toString().replace(/\r/g, ""),
        stderr: run.stderr.toString().replace(/\r/g, ""),
      };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
  const both = (r: { stdout: string; stderr: string }) =>
    `${r.stdout}${r.stderr}`;

  test("a program's output and errors both arrive after 2>&1", async () => {
    const r = await shell(withWorkingRedirects(`${program} 2>&1`));
    expect(both(r)).toContain("OUT");
    expect(both(r)).toContain("ERR");
  });

  test("they arrive through a pipe too", async () => {
    const r = await shell(withWorkingRedirects(`${program} 2>&1 | cat`));
    expect(both(r)).toContain("OUT");
    expect(both(r)).toContain("ERR");
  });

  test("a file gets both after > file 2>&1", async () => {
    const r = await shell(
      withWorkingRedirects(`${program} > f.txt 2>&1; cat f.txt`),
    );
    expect(r.stdout).toContain("OUT");
    expect(r.stdout).toContain("ERR");
  });

  test("a program's output survives >&2", async () => {
    const r = await shell(withWorkingRedirects(`${program} >&2`));
    expect(both(r)).toContain("OUT");
  });

  test("the exit code still arrives", async () => {
    const r = await shell(
      withWorkingRedirects(`bun -e 'process.exit(3)' 2>&1`),
    );
    expect(r.code).toBe(3);
  });

  const onWindows = process.platform === "win32";

  test("tripwire: Bun's shell still loses everything after a bare 2>&1", async () => {
    // Only Bun versions older than the fix drop a bare 2>&1, and only Windows has the bug.
    if (!onWindows || !bunOlderThanFix()) return;
    const r = await shell(`${program} 2>&1`);
    expect(
      both(r),
      "Bun fixed a bare 2>&1: stop dropping it in withWorkingRedirects",
    ).toBe("");
  });

  test("tripwire: Bun's shell still fails > file 2>&1", async () => {
    if (!onWindows) return;
    const r = await shell(`${program} > f.txt 2>&1`);
    expect(
      r.code,
      "Bun fixed > file 2>&1: delete withWorkingRedirects and its call in sandbox-run.ts",
    ).not.toBe(0);
  });

  test("tripwire: Bun's shell still fails >&2", async () => {
    if (!onWindows) return;
    const r = await shell(`${program} >&2`);
    expect(
      both(r) === "" || r.code !== 0,
      "Bun fixed >&2: delete withWorkingRedirects and its call in sandbox-run.ts",
    ).toBe(true);
  });
});

function bunOlderThanFix(): boolean {
  return withWorkingRedirects("a 2>&1", Bun.version) !== "a 2>&1";
}

describe("withHereDocuments", () => {
  test("leaves a command without a heredoc alone", () => {
    for (const command of [
      "cat a.txt",
      "echo '<<EOF'",
      'echo "x <<EOF y"',
      "echo $((1<<2))",
      "cat <<< 'a here-string'",
      "out=$(cat <<EOF\nx\nEOF\n)",
    ])
      expect(withHereDocuments(command)).toBe(command);
  });

  test("turns a quoted heredoc into a pipe with the body in single quotes", () => {
    expect(withHereDocuments("cat > f.txt <<'EOF'\nhello\nEOF")).toBe(
      "echo -n 'hello\n' | cat > f.txt ",
    );
    expect(withHereDocuments('cat <<"END"\na $b\nEND')).toBe(
      "echo -n 'a $b\n' | cat ",
    );
    expect(withHereDocuments("cat <<\\EOF\na $b\nEOF")).toBe(
      "echo -n 'a $b\n' | cat ",
    );
  });

  test("quotes a single quote inside the body", () => {
    expect(withHereDocuments("cat <<'EOF'\nit's\nEOF")).toBe(
      "echo -n 'it'\\''s\n' | cat ",
    );
  });

  test("keeps expansions live when the delimiter is not quoted", () => {
    expect(withHereDocuments("cat <<EOF\nhi $X $(echo sub)\nEOF")).toBe(
      'echo -n "hi $X $(echo sub)\n" | cat ',
    );
    expect(withHereDocuments('cat <<EOF\nsay "hi" \\"there\\"\nEOF')).toBe(
      'echo -n "say \\"hi\\" \\\\\\"there\\\\\\"\n" | cat ',
    );
  });

  test("keeps what follows the operator and the lines after the body", () => {
    expect(withHereDocuments("cat <<EOF > f\nhi\nEOF\necho done")).toBe(
      'echo -n "hi\n" | cat  > f\necho done',
    );
    expect(withHereDocuments("cat <<'EOF' | grep h\nhi\nEOF")).toBe(
      "echo -n 'hi\n' | cat  | grep h",
    );
  });

  test("puts the pipe before the command, after && or ;", () => {
    expect(withHereDocuments("cd d && cat > f <<'EOF'\nx\nEOF")).toBe(
      "cd d && echo -n 'x\n' | cat > f ",
    );
    expect(withHereDocuments("echo a; cat <<'EOF'\nx\nEOF")).toBe(
      "echo a; echo -n 'x\n' | cat ",
    );
  });

  test("strips leading tabs for <<-", () => {
    expect(withHereDocuments("cat <<-EOF\n\tone\n\t\ttwo\n\tEOF")).toBe(
      'echo -n "one\ntwo\n" | cat ',
    );
  });

  test("handles an empty body, a missing terminator and two heredocs in a row", () => {
    expect(withHereDocuments("cat > e.txt <<'EOF'\nEOF")).toBe(
      "echo -n '' | cat > e.txt ",
    );
    expect(withHereDocuments("cat <<'EOF'\nno end")).toBe(
      "echo -n 'no end\n' | cat ",
    );
    expect(withHereDocuments("cat > a <<'A'\n1\nA\ncat > b <<'B'\n2\nB")).toBe(
      "echo -n '1\n' | cat > a \necho -n '2\n' | cat > b ",
    );
  });
});

describe("withHereDocuments in Bun's shell", () => {
  async function run(command: string, files: string[] = []) {
    const folder = await mkdtemp(join(tmpdir(), "builder-heredoc-"));
    try {
      const done = Bun.spawnSync(
        [process.execPath, "exec", withHereDocuments(command)],
        {
          cwd: folder,
          env: { ...process.env, X: "5" },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const written: Record<string, string> = {};
      for (const name of files)
        written[name] = await Bun.file(join(folder, name)).text();
      return {
        code: done.exitCode,
        stdout: done.stdout.toString().replace(/\r/g, ""),
        stderr: done.stderr.toString(),
        written,
      };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  test("writes a file exactly, quotes, dollar signs and backslashes included", async () => {
    const body =
      'line one\nit\'s "quoted" $HOME `ls` \\n back\\slash \\\\ 100% \u00e9\u65e5\n\n  indented\n';
    const r = await run(`cat > f.txt <<'EOF'\n${body}EOF`, ["f.txt"]);
    expect(r.code).toBe(0);
    expect(r.written["f.txt"]).toBe(body);
  });

  test("expands variables and substitutions when the delimiter is not quoted", async () => {
    const r = await run("cat <<EOF\nvalue $X and $(echo sub) and \\$X\nEOF");
    expect(r.stdout).toBe("value 5 and sub and $X\n");
  });

  test("keeps going after the heredoc, and with a pipe", async () => {
    const r = await run("cat <<'EOF' | cat\nfirst\nEOF\necho second");
    expect(r.stdout).toBe("first\nsecond\n");
  });

  test("an empty heredoc writes an empty file", async () => {
    const r = await run("cat > e.txt <<'EOF'\nEOF", ["e.txt"]);
    expect(r.written["e.txt"]).toBe("");
  });

  test("tripwire: Bun's shell still rejects a heredoc", () => {
    if (process.platform !== "win32") return;
    const done = Bun.spawnSync(
      [process.execPath, "exec", "cat <<'EOF'\nhello\nEOF"],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(
      done.exitCode,
      "Bun supports heredocs now: delete withHereDocuments, its tests and its call in sandbox-run.ts",
    ).not.toBe(0);
  });
});

describe("carried variables", () => {
  const touched = [
    "CARRY_A",
    "CARRY_B",
    `${VALUE_CARRIER}0`,
    `${VALUE_CARRIER}1`,
  ];
  const saved = Object.fromEntries(touched.map((n) => [n, process.env[n]]));
  const reset = () => {
    for (const n of touched) Reflect.deleteProperty(process.env, n);
    for (const n of Object.keys(process.env))
      if (n.startsWith(VALUE_CARRIER)) Reflect.deleteProperty(process.env, n);
  };
  const restoreEnvironment = () => {
    reset();
    for (const [n, v] of Object.entries(saved))
      if (v !== undefined) process.env[n] = v;
  };

  test("gives each value its own name and removes every carrier", () => {
    reset();
    process.env[`${VALUE_CARRIER}0`] = "one";
    process.env[`${VALUE_CARRIER}1`] = "two";
    restoreCarriedVariables(["CARRY_A", "CARRY_B"]);
    expect(process.env["CARRY_A"]).toBe("one");
    expect(process.env["CARRY_B"]).toBe("two");
    expect(
      Object.keys(process.env).filter((n) => n.startsWith(VALUE_CARRIER)),
    ).toEqual([]);
    restoreEnvironment();
  });

  test("removes a carrier that no name claims, and skips a blank or malformed name", () => {
    reset();
    process.env[`${VALUE_CARRIER}0`] = "kept";
    process.env[`${VALUE_CARRIER}1`] = "unclaimed";
    restoreCarriedVariables(["", "BAD=NAME"]);
    expect(process.env["CARRY_A"]).toBeUndefined();
    expect(process.env["BAD"]).toBeUndefined();
    expect(
      Object.keys(process.env).filter((n) => n.startsWith(VALUE_CARRIER)),
    ).toEqual([]);
    restoreEnvironment();
  });

  test("a name that is not text keeps its place so the others still find their values", () => {
    expect(parseCarriedNames('["A",7,"C"]')).toEqual(["A", "", "C"]);
    expect(parseCarriedNames('{"not":"a list"}')).toEqual([]);
  });

  test("the runner's own environment holds none of the caller's variables", () => {
    process.env["CARRY_A"] = "leak";
    const environment = windowsRunnerEnvironment("C:\\bun", "C:\\runner-tmp");
    expect(environment["CARRY_A"]).toBeUndefined();
    expect(environment.PATH.startsWith("C:\\bun;")).toBe(true);
    expect(environment["TEMP"]).toBe("C:\\runner-tmp");
    expect(environment["TMP"]).toBe("C:\\runner-tmp");
    restoreEnvironment();
  });
});

describe("commandLogger", () => {
  const original = process.env["BUILDER_COMMAND_LOG"];
  afterEach(() => {
    if (original === undefined) delete process.env["BUILDER_COMMAND_LOG"];
    else process.env["BUILDER_COMMAND_LOG"] = original;
  });

  test("is off unless BUILDER_COMMAND_LOG names a file", () => {
    delete process.env["BUILDER_COMMAND_LOG"];
    expect(commandLogger()).toBeUndefined();
  });

  test("appends one stamped JSON line per event and cuts long text", async () => {
    const file = join(tmpdir(), `command-log-${crypto.randomUUID()}.jsonl`);
    process.env["BUILDER_COMMAND_LOG"] = file;
    const record = commandLogger();
    record?.({ event: "start", command: "x".repeat(5000) });
    record?.({ event: "end", exit: 0 });
    const lines = (await Bun.file(file).text()).trim().split("\n");
    await rm(file, { force: true });
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0] ?? "") as Record<string, string>;
    expect(first["event"]).toBe("start");
    expect(first["command"]).toContain("(5000 characters)");
    expect(first["time"]).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
});
