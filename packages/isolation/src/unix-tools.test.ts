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
