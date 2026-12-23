import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { availableSkills, discoverSkills, skillsCommand } from "./skills.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("skillsCommand containment", () => {
  test("creates .skills and installs a bundled skill into a fresh workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "skills-fresh-"));
    tempDirs.push(workspace);
    const tool = skillsCommand(workspace, () => availableSkills({}));
    const result = await tool.run(
      { operation: "get", name: "rust" },
      { cwd: workspace },
    );
    const normalized =
      typeof result === "string" ? { content: result } : result;
    expect(normalized.isError).toBeUndefined();
    const info = await stat(join(workspace, ".skills", "rust"));
    expect(info.isDirectory()).toBe(true);
  });

  test("refuses installation when .skills is a symlink outside the workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "skills-symlink-"));
    const outside = await mkdtemp(join(tmpdir(), "skills-outside-"));
    tempDirs.push(workspace, outside);
    await symlink(outside, join(workspace, ".skills"));

    const tool = skillsCommand(workspace, () => availableSkills({}));
    const result = await tool.run(
      { operation: "get", name: "rust" },
      { cwd: workspace },
    );
    const normalized =
      typeof result === "string" ? { content: result } : result;
    expect(normalized.isError).toBe(true);
  });
});

describe("a plugin's off switch", () => {
  test("hides its skills from discover and get, and brings them back", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "skills-off-"));
    tempDirs.push(workspace);
    let enabled = false;
    const available = () =>
      availableSkills({ search: { enabled, values: {} } });
    const discover = async () =>
      JSON.stringify(
        await discoverSkills(available).run(
          { query: "web search" },
          { cwd: workspace },
        ),
      );
    const get = async () => {
      const result = await skillsCommand(workspace, available).run(
        { operation: "get", name: "web-search" },
        { cwd: workspace },
      );
      return typeof result === "string" ? undefined : result.isError;
    };

    expect(await discover()).not.toContain("web-search");
    expect(await get()).toBe(true);

    enabled = true;
    expect(await discover()).toContain("web-search");
    expect(await get()).toBeUndefined();
  });
});
