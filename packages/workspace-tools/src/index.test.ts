import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  workspaceTools,
  type WorkspaceToolName,
  type WorkspaceToolOptions,
} from "./index.ts";

let root: string;
let workdir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "workspace-tools-"));
  workdir = join(root, "workspace");
  await mkdir(join(workdir, "src", "deep"), { recursive: true });
  await mkdir(join(workdir, ".git"), { recursive: true });
  await mkdir(join(workdir, "node_modules", "dep"), { recursive: true });
  await writeFile(
    join(workdir, "src", "app.ts"),
    "const a = 1;\nexport const needle = a;\n",
  );
  await writeFile(
    join(workdir, "src", "deep", "util.ts"),
    "export const needle = 2;\n",
  );
  await writeFile(join(workdir, "src", "style.css"), "body { color: red; }\n");
  await writeFile(join(workdir, "README.md"), "needle in the readme\n");
  await writeFile(join(workdir, ".git", "config"), "needle in git\n");
  await writeFile(
    join(workdir, "node_modules", "dep", "index.ts"),
    "needle in a dependency\n",
  );
  await writeFile(join(root, "secret.txt"), "outside\n");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function tools(options: Partial<WorkspaceToolOptions> = {}) {
  const built = workspaceTools({ workdir, ...options });
  return (name: WorkspaceToolName, args: Record<string, unknown>) =>
    built.run(name, args, new AbortController().signal);
}

describe("definitions", () => {
  test("offers the six tools under the names the model knows", () => {
    const names = workspaceTools({ workdir }).definitions.map((d) => d.name);
    expect(names).toEqual([
      "read_file",
      "write_file",
      "edit_file",
      "run_shell",
      "search_files",
      "grep",
    ]);
  });

  test("each definition carries an object schema", () => {
    for (const definition of workspaceTools({ workdir }).definitions) {
      expect(definition.inputSchema["type"]).toBe("object");
      expect(definition.description.length).toBeGreaterThan(0);
    }
  });
});

describe("file tools", () => {
  test("read_file returns numbered lines", async () => {
    const result = await tools()("read_file", { path: "src/app.ts" });
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain("     1\tconst a = 1;");
    expect(result.content).toContain("     2\texport const needle = a;");
  });

  test("write_file creates parent folders", async () => {
    const result = await tools()("write_file", {
      path: "new/dir/file.txt",
      content: "hello",
    });
    expect(result.content).toBe("wrote 5 bytes to new/dir/file.txt");
    expect(
      await readFile(join(workdir, "new", "dir", "file.txt"), "utf8"),
    ).toBe("hello");
  });

  test("edit_file replaces one exact occurrence", async () => {
    const result = await tools()("edit_file", {
      path: "src/app.ts",
      old_string: "const a = 1;",
      new_string: "const a = 3;",
    });
    expect(result.content).toBe("replaced 1 occurrence(s) in src/app.ts");
    expect(await readFile(join(workdir, "src", "app.ts"), "utf8")).toStartWith(
      "const a = 3;",
    );
  });

  test("a path outside the working directory is refused", async () => {
    const run = tools();
    for (const name of ["read_file", "write_file"] as const) {
      const result = await run(name, { path: "../secret.txt", content: "x" });
      expect(result.isError).toBe(true);
      expect(result.content).toBe(
        "path is outside the working directory: ../secret.txt",
      );
    }
    expect(await readFile(join(root, "secret.txt"), "utf8")).toBe("outside\n");
  });

  test("a symlink leading out of the working directory is refused", async () => {
    await symlink(join(root, "secret.txt"), join(workdir, "link.txt"));
    const result = await tools()("read_file", { path: "link.txt" });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("outside the working directory");
  });

  test("writing inside .git is refused", async () => {
    const run = tools();
    const write = await run("write_file", {
      path: ".git/hooks/pre-commit",
      content: "x",
    });
    expect(write.isError).toBe(true);
    expect(write.content).toBe(
      "refusing to write inside .git: .git/hooks/pre-commit",
    );
    const edit = await run("edit_file", {
      path: ".git/config",
      old_string: "needle",
      new_string: "x",
    });
    expect(edit.isError).toBe(true);
    expect(edit.content).toContain("refusing to write inside .git");
  });

  test("arguments that do not fit are an error result naming the field", async () => {
    const result = await tools()("read_file", {});
    expect(result.isError).toBe(true);
    expect(result.content).toContain("path");
  });
});

describe("run_shell", () => {
  test("runs in the working directory with the given environment", async () => {
    const result = await tools({
      env: { GREETING: "hi", PATH: process.env["PATH"] ?? "" },
    })("run_shell", { command: "echo $GREETING; ls src" });
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain("hi");
    expect(result.content).toContain("app.ts");
  });

  test("a non-zero exit is named before the output", async () => {
    const result = await tools()("run_shell", {
      command: "echo broken; exit 3",
    });
    expect(result.content).toBe("exit code 3\nbroken\n");
  });

  test("a command over the timeout is stopped and says so", async () => {
    const result = await tools({ timeoutMs: 200 })("run_shell", {
      command: "sleep 5",
    });
    expect(result.isError).toBe(true);
    expect(result.content).toBe("command timed out after 200ms");
  });

  test("an argument error names run_shell", async () => {
    const result = await tools()("run_shell", {});
    expect(result.isError).toBe(true);
    expect(result.content).toStartWith("arguments for run_shell:");
  });

  test("long output is trimmed and written whole under the spill directory", async () => {
    const directory = join(root, "tool-output");
    const run = tools({ spill: { directory, maxResultChars: 2_000 } });
    const command =
      "for i in $(seq 1 600); do echo line $i; done; echo 'error: it broke' ; echo last";
    const result = await run("run_shell", { command });
    expect(result.isError).toBeUndefined();
    expect(result.content.length).toBeLessThanOrEqual(2_000);
    expect(result.content).toStartWith("line 1\n");
    expect(result.content).toContain("error: it broke");
    expect(result.content).toContain("last");
    const key = /read_file tool-output:\/\/\/(\S+) returns all/.exec(
      result.content,
    )?.[1];
    expect(key).toBeDefined();
    expect(await readdir(directory)).toEqual([key as string]);
    const whole = await readFile(join(directory, key as string), "utf8");
    expect(whole).toContain("line 300\n");
    expect(whole).toEndWith("last\n");

    const again = await run("run_shell", { command });
    expect(again.content).toBe(result.content);
  });

  test("output under the limit is answered whole and nothing is written", async () => {
    const directory = join(root, "tool-output");
    const result = await tools({ spill: { directory, maxResultChars: 2_000 } })(
      "run_shell",
      {
        command: "echo short",
      },
    );
    expect(result.content).toBe("short\n");
    expect(await readdir(root)).not.toContain("tool-output");
  });
});

describe("search_files", () => {
  test("a glob without / matches file names at any depth", async () => {
    const result = await tools()("search_files", { pattern: "*.ts" });
    expect(result.content.split("\n")).toEqual([
      "src/app.ts",
      "src/deep/util.ts",
    ]);
  });

  test("** and braces, read from the folder searched", async () => {
    const run = tools();
    const braces = await run("search_files", { pattern: "*.{css,md}" });
    expect(braces.content.split("\n").toSorted()).toEqual([
      "README.md",
      "src/style.css",
    ]);
    const nested = await run("search_files", {
      pattern: "deep/**",
      path: "src",
    });
    expect(nested.content).toBe("src/deep/util.ts");
  });

  test("limit cuts the list and says how many there were", async () => {
    const result = await tools()("search_files", { pattern: "**", limit: 2 });
    const lines = result.content.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe("[2 of 4 paths shown]");
  });

  test("skips .git and node_modules", async () => {
    const result = await tools()("search_files", { pattern: "**" });
    expect(result.content).not.toContain(".git");
    expect(result.content).not.toContain("node_modules");
  });

  test("**/ matches no directory or any, and a run of * against a long name answers at once", async () => {
    await writeFile(join(workdir, "a".repeat(60)), "");
    const run = tools();
    const nested = await run("search_files", { pattern: "**/util.ts" });
    expect(nested.content).toBe("src/deep/util.ts");
    const top = await run("search_files", { pattern: "**/README.md" });
    expect(top.content).toBe("README.md");
    const started = performance.now();
    const stars = await run("search_files", {
      pattern: `${"*a".repeat(10)}*b`,
    });
    expect(stars.content).toBe(`no files match ${"*a".repeat(10)}*b`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("no match says so", async () => {
    const result = await tools()("search_files", { pattern: "*.go" });
    expect(result.content).toBe("no files match *.go");
  });

  test("a folder outside the working directory is refused", async () => {
    const result = await tools()("search_files", { pattern: "*", path: ".." });
    expect(result.isError).toBe(true);
    expect(result.content).toBe("path is outside the working directory: ..");
  });
});

describe("grep", () => {
  test("prints path:line:text for each match and skips .git and node_modules", async () => {
    const result = await tools()("grep", { pattern: "needle" });
    expect(result.content.split("\n")).toEqual([
      "README.md:1:needle in the readme",
      "src/app.ts:2:export const needle = a;",
      "src/deep/util.ts:1:export const needle = 2;",
    ]);
  });

  test("glob, path and context narrow and widen the result", async () => {
    const run = tools();
    const scoped = await run("grep", {
      pattern: "needle",
      path: "src",
      glob: "util.ts",
    });
    expect(scoped.content).toBe("src/deep/util.ts:1:export const needle = 2;");
    const context = await run("grep", {
      pattern: "needle",
      glob: "app.ts",
      context: 1,
    });
    expect(context.content).toBe(
      "src/app.ts-1-const a = 1;\nsrc/app.ts:2:export const needle = a;\nsrc/app.ts-3-",
    );
  });

  test("limit cuts the matches and says how many there were", async () => {
    const result = await tools()("grep", { pattern: "needle", limit: 1 });
    expect(result.content).toBe(
      "README.md:1:needle in the readme\n[1 of 3 matching lines shown]",
    );
  });

  test("an invalid regular expression is an error result", async () => {
    const result = await tools()("grep", { pattern: "(" });
    expect(result.isError).toBe(true);
    expect(result.content).toStartWith("invalid regular expression:");
  });

  test("no match says so", async () => {
    const result = await tools()("grep", { pattern: "haystack" });
    expect(result.content).toBe("no matches for /haystack/");
  });

  test("a path outside the working directory is refused", async () => {
    const result = await tools()("grep", {
      pattern: "outside",
      path: "../secret.txt",
    });
    expect(result.isError).toBe(true);
    expect(result.content).toBe(
      "path is outside the working directory: ../secret.txt",
    );
  });
});
