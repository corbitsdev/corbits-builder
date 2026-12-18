import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const TOOLS = join(import.meta.dir, "unix-tools.ts");

async function run(args: string[], stdin = "") {
  const child = Bun.spawn([process.execPath, TOOLS, ...args], {
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

const five = "a\nb\nc\nd\ne\n";

describe("head", () => {
  test("defaults to ten lines and takes -n, -N and --lines", async () => {
    expect((await run(["head"], five)).stdout).toBe(five);
    expect((await run(["head", "-n", "2"], five)).stdout).toBe("a\nb\n");
    expect((await run(["head", "-n2"], five)).stdout).toBe("a\nb\n");
    expect((await run(["head", "-3"], five)).stdout).toBe("a\nb\nc\n");
    expect((await run(["head", "--lines=1"], five)).stdout).toBe("a\n");
  });
  test("-c counts bytes and a last line without a newline survives", async () => {
    expect((await run(["head", "-c", "3"], five)).stdout).toBe("a\nb");
    expect((await run(["head", "-n", "9"], "x\ny")).stdout).toBe("x\ny");
  });
  test("names files, and says when one is missing", async () => {
    const two = await run(["head", "-n", "1", import.meta.path, TOOLS]);
    expect(two.stdout).toContain("==> ");
    const missing = await run(["head", "nope.txt"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("No such file");
  });
});

describe("head on a producer that never ends", () => {
  test("prints what it was asked for and exits, which stops the producer", async () => {
    const producer = Bun.spawn(
      [
        process.execPath,
        "-e",
        "setInterval(() => process.stdout.write('x\\n'), 5)",
      ],
      { stdout: "pipe", stderr: "ignore" },
    );
    const head = Bun.spawn([process.execPath, TOOLS, "head", "-n", "3"], {
      stdin: producer.stdout,
      stdout: "pipe",
    });
    const timeout = (async () => {
      await Bun.sleep(15_000);
      return "timed out";
    })();
    const result = await Promise.race([
      new Response(head.stdout).text(),
      timeout,
    ]);
    producer.kill();
    head.kill();
    expect(result).toBe("x\nx\nx\n");
  });
});

describe("tail", () => {
  test("keeps only the end of a long input", async () => {
    const long = Array.from(
      { length: 5000 },
      (_, i) => `line ${String(i)}\n`,
    ).join("");
    expect((await run(["tail", "-n", "2"], long)).stdout).toBe(
      "line 4998\nline 4999\n",
    );
    expect((await run(["tail", "-n", "+4999"], long)).stdout).toBe(
      "line 4998\nline 4999\n",
    );
  });
  test("takes the last lines, and +N starts at line N", async () => {
    expect((await run(["tail", "-n", "2"], five)).stdout).toBe("d\ne\n");
    expect((await run(["tail", "-1"], five)).stdout).toBe("e\n");
    expect((await run(["tail", "-n", "+4"], five)).stdout).toBe("d\ne\n");
    expect((await run(["tail", "-n", "0"], five)).stdout).toBe("");
    expect((await run(["tail", "-c", "2"], five)).stdout).toBe("e\n");
  });
});

describe("wc", () => {
  test("counts lines, words and bytes, or only the ones asked for", async () => {
    expect((await run(["wc", "-l"], five)).stdout.trim()).toBe("5");
    expect((await run(["wc", "-w"], "one two  three\n")).stdout.trim()).toBe(
      "3",
    );
    expect((await run(["wc", "-c"], five)).stdout.trim()).toBe("10");
    expect((await run(["wc"], five)).stdout.trim().split(/\s+/)).toEqual([
      "5",
      "5",
      "10",
    ]);
  });
  test("adds a total for several files", async () => {
    const out = await run(["wc", "-l", import.meta.path, TOOLS]);
    expect(out.stdout.trim().split("\n").at(-1)).toContain("total");
  });
});

describe("grep", () => {
  const text = "foo\nBar\nbaz foo\n";
  test("matches lines, with -i -n -c -v -w -x -o", async () => {
    expect((await run(["grep", "foo"], text)).stdout).toBe("foo\nbaz foo\n");
    expect((await run(["grep", "-in", "bar"], text)).stdout).toBe("2:Bar\n");
    expect((await run(["grep", "-c", "foo"], text)).stdout).toBe("2\n");
    expect((await run(["grep", "-v", "foo"], text)).stdout).toBe("Bar\n");
    expect((await run(["grep", "-w", "ba"], text)).code).toBe(1);
    expect((await run(["grep", "-x", "foo"], text)).stdout).toBe("foo\n");
    expect((await run(["grep", "-o", "[[:alpha:]]*o"], text)).stdout).toBe(
      "foo\nfoo\n",
    );
  });
  test("exits 1 for no match and 2 for an error", async () => {
    expect((await run(["grep", "zzz"], text)).code).toBe(1);
    const missing = await run(["grep", "x", "nope.txt"]);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("No such file");
    expect((await run(["grep", "-E", "("], text)).code).toBe(2);
  });
  test("basic patterns take | and ( ) as text and \\| as alternation; -E and -F differ", async () => {
    const lines = "a|b\nab\n";
    expect((await run(["grep", "a|b"], lines)).stdout).toBe("a|b\n");
    expect((await run(["grep", "b\\|zz"], lines)).stdout).toBe("a|b\nab\n");
    expect((await run(["grep", "-E", "a|zz"], lines)).stdout).toBe("a|b\nab\n");
    expect((await run(["grep", "-F", "a|b"], lines)).stdout).toBe("a|b\n");
    expect((await run(["grep", "-o", "[0-9]\\+"], "ab12cd345\n")).stdout).toBe(
      "12\n345\n",
    );
  });
  test("-e takes several patterns and context lines are marked", async () => {
    expect((await run(["grep", "-e", "foo", "-e", "Bar"], text)).stdout).toBe(
      text,
    );
    expect(
      (await run(["grep", "-n", "-A1", "-B1", "c"], "a\nb\nc\nd\ne\n")).stdout,
    ).toBe("2-b\n3:c\n4-d\n");
    expect((await run(["grep", "-m1", "foo"], text)).stdout).toBe("foo\n");
  });
  test("names files when there are several, and -r walks folders with --include", async () => {
    const two = await run(["grep", "-c", "describe", import.meta.path, TOOLS]);
    expect(two.stdout).toContain(`${TOOLS}:0`);
    const walked = await run([
      "grep",
      "-rlE",
      "--include=*.test.ts",
      'describe\\("grep"',
      import.meta.dir,
    ]);
    expect(walked.stdout).toContain("unix-tools.test.ts");
    expect(walked.stdout).not.toContain("unix-tools.ts\n");
  });
});

describe("grep on a producer that never ends", () => {
  test("-m1 stops reading", async () => {
    const producer = Bun.spawn(
      [
        process.execPath,
        "-e",
        "setInterval(() => process.stdout.write('x\\n'), 5)",
      ],
      { stdout: "pipe", stderr: "ignore" },
    );
    const child = Bun.spawn([process.execPath, TOOLS, "grep", "-m1", "x"], {
      stdin: producer.stdout,
      stdout: "pipe",
    });
    const timeout = (async () => {
      await Bun.sleep(15_000);
      return "timed out";
    })();
    const result = await Promise.race([
      new Response(child.stdout).text(),
      timeout,
    ]);
    producer.kill();
    child.kill();
    expect(result).toBe("x\n");
  });
});

describe("printf", () => {
  test("formats strings, numbers and escapes", async () => {
    expect((await run(["printf", "%s-%d\\n", "a", "1"])).stdout).toBe("a-1\n");
    expect(
      (
        await run([
          "printf",
          "%5.2f|%-4s|%x|%05d|%+d\\n",
          "3.14159",
          "ab",
          "255",
          "42",
          "7",
        ])
      ).stdout,
    ).toBe(" 3.14|ab  |ff|00042|+7\n");
    expect((await run(["printf", "a\\tb\\\\n"])).stdout).toBe("a\tb\\n");
    expect((await run(["printf", "%b", "x\\ny\\n"])).stdout).toBe("x\ny\n");
    expect((await run(["printf", "100%%\\n"])).stdout).toBe("100%\n");
    expect((await run(["printf", "%g %e\\n", "0.0001", "1500"])).stdout).toBe(
      "0.0001 1.500000e+03\n",
    );
  });
  test("reuses the format for extra arguments and fills missing ones", async () => {
    expect((await run(["printf", "%s\\n", "a", "b", "c"])).stdout).toBe(
      "a\nb\nc\n",
    );
    expect((await run(["printf", "%s=%s\\n", "k"])).stdout).toBe("k=\n");
    expect((await run(["printf", "%d\\n"])).stdout).toBe("0\n");
    expect((await run(["printf", "--", "%s", "-x"])).stdout).toBe("-x");
  });
  test("reports a bad number and a bad format", async () => {
    const bad = await run(["printf", "%d\\n", "abc"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("invalid number");
    expect((await run(["printf"])).code).toBe(2);
  });
});
