import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyStory, repositoryFacts } from "./screens.ts";
import { changedFileList, isDirty } from "./worktree.ts";

const story = "apps/web/src/pages/model-setup.stories.tsx";
const component = "apps/web/src/pages/model-setup.tsx";
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i} of the file`).join("\n");

async function repository() {
  const directory = await mkdtemp(join(tmpdir(), "visual-tree-"));
  const run = async (...args: string[]) => {
    const child = Bun.spawn(["git", "-C", directory, ...args], {
      env: {
        PATH: Bun.env.PATH ?? "",
        HOME: directory,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const text = await new Response(child.stdout).text();
    if ((await child.exited) !== 0) throw new Error(`git ${args.join(" ")}`);
    return text.trim();
  };
  const write = (path: string, text: string) =>
    Bun.write(join(directory, path), text);
  await run("init", "-q");
  await mkdir(join(directory, "apps/web/src/pages"), { recursive: true });
  await write(
    story,
    `import { ModelSetup } from "./model-setup";\nexport default {};`,
  );
  await write(component, lines(20));
  await write("apps/web/src/pages/other.stories.tsx", "export default {};");
  await run("add", ".");
  await run("commit", "-q", "-m", "base");
  return { directory, run, write, base: await run("rev-parse", "HEAD") };
}

test("a local run on a dirty tree sees staged, unstaged and untracked changes; a commit run does not", async () => {
  const { directory, run, write, base } = await repository();
  try {
    expect(await isDirty(directory)).toBe(false);
    await write(
      "apps/web/src/pages/other.stories.tsx",
      "export default { a: 1 };",
    );
    await write("apps/web/src/pages/new.stories.tsx", "export default {};");
    await write("apps/web/src/pages/staged.stories.tsx", "export default {};");
    await run("add", "apps/web/src/pages/staged.stories.tsx");
    expect(await isDirty(directory)).toBe(true);
    expect(await changedFileList(directory, base, true)).toEqual([
      "apps/web/src/pages/new.stories.tsx",
      "apps/web/src/pages/other.stories.tsx",
      "apps/web/src/pages/staged.stories.tsx",
    ]);
    expect(await changedFileList(directory, base, false)).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an uncommitted component move keeps its removed story present, and a commit run cannot see it", async () => {
  const { directory, run, write, base } = await repository();
  try {
    await run("rm", "-q", story);
    await run("mv", component, "apps/web/src/pages/model-setup-moved.tsx");
    await write(
      "apps/web/src/pages/model-setup-moved.tsx",
      `${lines(20)}\nchanged`,
    );
    const input = async (workingTree: boolean) => {
      const facts = await repositoryFacts(directory, base, "HEAD", {
        workingTree,
      });
      return classifyStory({
        storyPath: story,
        source: await facts.readBase(story),
        renames: facts.renames,
        baseFiles: facts.baseFiles,
        headFiles: facts.headFiles,
      });
    };
    expect(await input(true)).toMatchObject({
      screen: "present",
      now: "apps/web/src/pages/model-setup-moved.tsx",
      how: "moved",
    });
    expect((await input(false)).screen).toBe("present");
    expect((await input(false)).how).toBe("same path");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an uncommitted deletion and an untracked new file are read from disk", async () => {
  const { directory, write, base } = await repository();
  try {
    await rm(join(directory, component));
    await write("apps/web/src/pages/fresh.tsx", "export {};");
    const facts = await repositoryFacts(directory, base, "HEAD", {
      workingTree: true,
    });
    expect(facts.headFiles.has(component)).toBe(false);
    expect(facts.headFiles.has("apps/web/src/pages/fresh.tsx")).toBe(true);
    expect(
      classifyStory({
        storyPath: story,
        source: await facts.readBase(story),
        renames: facts.renames,
        baseFiles: facts.baseFiles,
        headFiles: facts.headFiles,
      }).screen,
    ).toBe("removed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
