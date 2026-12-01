import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("check-stack passes only when every command in CHECKS.txt and BUILDER-CHECKS.txt succeeds", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "check-stack-"));
  const script = join(import.meta.dir, "check-stack.ts");
  const run = async (checks: string, builderChecks = "") => {
    await writeFile(join(workspace, "CHECKS.txt"), checks);
    await writeFile(join(workspace, "BUILDER-CHECKS.txt"), builderChecks);
    const child = Bun.spawn(["bun", script], {
      cwd: workspace,
      stdout: "pipe",
    });
    const content = await new Response(child.stdout).text();
    const code = await child.exited;
    return { code, content };
  };
  try {
    expect(await run("echo one\n\necho two\n")).toEqual({
      code: 0,
      content: expect.stringContaining("check passed:"),
    });
    expect(await run("echo one\nfalse\necho three\n")).toEqual({
      code: 1,
      content: expect.stringContaining("check failed:"),
    });
    expect(await run("echo one\n", "false\n")).toEqual({
      code: 1,
      content: expect.stringContaining("check failed:"),
    });
    expect(await run("", "echo two\n")).toEqual({
      code: 1,
      content: expect.stringContaining("check failed:"),
    });
    // When CHECKS.txt actually runs a build command (directly or in an && chain), BUILDER-CHECKS.txt
    // receives CHECK_APP_SKIP_BUILD=1; CHECKS.txt itself never gets it, and lines that merely echo
    // a build or mask exit status (||, ;, |) must not set it.
    await writeFile(
      join(workspace, "package.json"),
      JSON.stringify({ name: "fixture", scripts: { build: "true" } }),
    );
    expect(
      await run(
        'test -z "$CHECK_APP_SKIP_BUILD"\nbun run build\n',
        'test "$CHECK_APP_SKIP_BUILD" = "1"\n',
      ),
    ).toEqual({
      code: 0,
      content: expect.stringContaining("check passed:"),
    });
    expect(
      await run(
        "echo ok && bun run build\n",
        'test "$CHECK_APP_SKIP_BUILD" = "1"\n',
      ),
    ).toEqual({
      code: 0,
      content: expect.stringContaining("check passed:"),
    });
    for (const nonBuild of [
      "echo test\n",
      "echo bun run build\n",
      "bun run build || true\n",
      "bun run build; true\n",
      "bun run build | cat\n",
      "cd . && bun run build\n",
      "# bun run build\necho ok\n",
    ]) {
      expect(await run(nonBuild, 'test -z "$CHECK_APP_SKIP_BUILD"\n')).toEqual({
        code: 0,
        content: expect.stringContaining("check passed:"),
      });
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
