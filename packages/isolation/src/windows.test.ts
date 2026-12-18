import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  withChainOperators,
  withSetupLock,
  withShimCommands,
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
