import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyStories,
  classifyStory,
  componentCandidates,
  parseRenames,
  repositoryFacts,
} from "./screens.ts";

const story = "apps/web/src/pages/model-setup.stories.tsx";
const source = `import { ModelSetup } from "./model-setup";\nexport default { title: "Pages/Model setup" };`;
const component = "apps/web/src/pages/model-setup.tsx";
const set = (...paths: string[]) => new Set(paths);
const input = (
  overrides: Partial<Parameters<typeof classifyStory>[0]> = {},
) => ({
  storyPath: story,
  source,
  renames: new Map<string, string>(),
  baseFiles: set(story, component),
  headFiles: set(component),
  ...overrides,
});

test("a story whose component is still at the same path lost only its story", () => {
  expect(classifyStory(input())).toEqual({
    screen: "present",
    component,
    now: component,
    how: "same path",
  });
});

test("a moved component is present at its new path, found by git's rename detection", () => {
  const moved = "apps/web/src/screens/model-setup.tsx";
  expect(
    classifyStory(
      input({
        renames: new Map([[component, moved]]),
        headFiles: set(moved),
      }),
    ),
  ).toMatchObject({ screen: "present", now: moved, how: "moved" });
});

test("a component git did not see move is only a possible match by its file name", () => {
  const elsewhere = "apps/web/src/other/model-setup.tsx";
  expect(classifyStory(input({ headFiles: set(elsewhere) }))).toMatchObject({
    screen: "possible",
    now: elsewhere,
    how: "same file name",
  });
});

test("an index file name alone does not count as the component being present", () => {
  const indexStory = "apps/web/src/logo/logo.stories.tsx";
  const indexSource = `import { Logo } from "./logo";`;
  const component = "apps/web/src/logo/logo/index.tsx";
  expect(
    classifyStory({
      storyPath: indexStory,
      source: indexSource,
      renames: new Map(),
      baseFiles: set(component),
      headFiles: set("apps/web/src/unrelated/index.tsx"),
    }).screen,
  ).toBe("removed");
});

test("a component gone from the head is a removed screen", () => {
  expect(classifyStory(input({ headFiles: set() }))).toEqual({
    screen: "removed",
    component,
  });
});

test("a story file that is still in the head does not matter, only its component", () => {
  expect(classifyStory(input({ headFiles: set(story) })).screen).toBe(
    "removed",
  );
  expect(
    classifyStory(input({ headFiles: set(story, component) })).screen,
  ).toBe("present");
});

test("a story with no import tied to its own name is unknown, never guessed as removed", () => {
  expect(
    classifyStory(
      input({
        source: `import { shared } from "./config";`,
        headFiles: set(),
      }),
    ).screen,
  ).toBe("unknown");
  // The import points at a file the base never had, so nothing is known about it.
  expect(
    classifyStory(input({ baseFiles: set(story), headFiles: set() })).screen,
  ).toBe("unknown");
});

test("plugin alias imports and imports that carry an extension resolve", () => {
  expect(
    componentCandidates(
      "apps/web/src/x/plugin-ui.stories.tsx",
      `import { A } from "@plugins/ui/plugin-ui.tsx";`,
    ).paths,
  ).toContain("plugins/ui/plugin-ui.tsx");
  expect(
    componentCandidates(story, `import { A } from "./model-setup.tsx";`).paths,
  ).toContain(component);
  expect(
    componentCandidates(
      story,
      `import { a } from "./model-setup.fixtures"; import { b } from "react";`,
    ).paths,
  ).toEqual([]);
  // No import carries the story's name: the plugin views it imports stand in for the screen.
  const plugin = "plugins/publish/src/choose/view.tsx";
  const publishStory =
    "apps/web/src/pages/workspace/screens/publish-screens.stories.tsx";
  const publishSource = `import { Choose } from "@plugins/publish/src/choose/view.tsx"; import { x } from "./screen-story.tsx";`;
  expect(componentCandidates(publishStory, publishSource).paths).toContain(
    plugin,
  );
  expect(
    classifyStory({
      storyPath: publishStory,
      source: publishSource,
      renames: new Map(),
      baseFiles: set(plugin),
      headFiles: set(),
    }),
  ).toEqual({ screen: "removed", component: plugin });
  expect(
    classifyStory({
      storyPath: publishStory,
      source: publishSource,
      renames: new Map(),
      baseFiles: set(plugin),
      headFiles: set(plugin),
    }).screen,
  ).toBe("possible");
});

test("rename lines are read from name-status output", () => {
  const output = [
    "R072",
    "a/old name.tsx",
    "b/new name.tsx",
    "M",
    "c.ts",
    "C100",
    "e.ts",
    "f.ts",
    "D",
    "d.ts",
    "R100",
    "h/é.tsx",
    "i/é.tsx",
  ].join("\0");
  expect([...parseRenames(`${output}\0`)]).toEqual([
    ["a/old name.tsx", "b/new name.tsx"],
    ["h/é.tsx", "i/é.tsx"],
  ]);
});

test("the pinned rename settings find a move git's default threshold misses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-git-"));
  const run = async (...args: string[]) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
    );
    const child = Bun.spawn(["git", "-C", directory, ...args], {
      env: {
        ...env,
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
  try {
    await run("init", "-q");
    await mkdir(join(directory, "a"));
    const lines = Array.from(
      { length: 10 },
      (_, i) => `line number ${i} keeps this`,
    );
    await Bun.write(join(directory, "a/old.tsx"), lines.join("\n"));
    await run("add", ".");
    await run("commit", "-q", "-m", "base");
    const base = await run("rev-parse", "HEAD");
    await run("mv", "a/old.tsx", "a/new.tsx");
    const edited = lines.map((line, i) =>
      i < 4 ? line : `rewritten ${i} entirely`,
    );
    await Bun.write(join(directory, "a/new.tsx"), edited.join("\n"));
    await run("add", ".");
    await run("commit", "-q", "-m", "head");
    const head = await run("rev-parse", "HEAD");
    const facts = await repositoryFacts(directory, base, head);
    expect(facts.renames.get("a/old.tsx")).toBe("a/new.tsx");
    expect(facts.baseFiles.has("a/old.tsx")).toBe(true);
    expect(facts.headFiles.has("a/new.tsx")).toBe(true);
    expect(await facts.readBase("a/old.tsx")).toContain("line number 0");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("each story ID gets a verdict, and a story file that cannot be read is unknown", async () => {
  const facts = {
    renames: new Map<string, string>(),
    baseFiles: set(story, component),
    headFiles: set(component),
    readBase: async (path: string) => {
      if (path !== story) throw new Error("not in base");
      return source;
    },
  };
  const files: Record<string, string> = {
    "pages-model-setup--default": story,
    "gone--default": "apps/web/src/gone.stories.tsx",
  };
  const verdicts = await classifyStories(
    [
      "pages-model-setup--default",
      "pages-model-setup--default",
      "gone--default",
      "no-file--default",
    ],
    (id) => files[id],
    facts,
  );
  expect(verdicts.size).toBe(3);
  expect(verdicts.get("pages-model-setup--default")?.screen).toBe("present");
  expect(verdicts.get("gone--default")?.screen).toBe("unknown");
  expect(verdicts.get("no-file--default")?.screen).toBe("unknown");
});

test("a same-named file elsewhere only counts when it is new, unique and not an index file", () => {
  const other = "apps/web/src/z/model-setup.tsx";
  // The same name already existed in the base, so it is another component.
  expect(
    classifyStory(
      input({ baseFiles: set(story, component, other), headFiles: set(other) }),
    ).screen,
  ).toBe("removed");
  // Two new files share the name, so neither can be taken as the moved one.
  expect(
    classifyStory(
      input({ headFiles: set(other, "apps/web/src/y/model-setup.tsx") }),
    ).screen,
  ).toBe("removed");
});

test("another import that starts with the story's name does not keep the screen alive", () => {
  const helpers = "apps/web/src/pages/model-setup-helpers.tsx";
  const both = `import { A } from "./model-setup"; import { B } from "./model-setup-helpers";`;
  expect(
    classifyStory(
      input({
        source: both,
        baseFiles: set(story, component, helpers),
        headFiles: set(helpers),
      }),
    ).screen,
  ).toBe("removed");
});

test("plugin views must agree: one gone and one kept is unknown, all kept is only possible", () => {
  const publishStory =
    "apps/web/src/pages/workspace/screens/publish-screens.stories.tsx";
  const gone = "plugins/p/view.tsx";
  const kept = "plugins/common/panel.tsx";
  const source = `import { A } from "@plugins/p/view.tsx"; import { B } from "@plugins/common/panel.tsx";`;
  const verdict = (headFiles: Set<string>) =>
    classifyStory({
      storyPath: publishStory,
      source,
      renames: new Map(),
      baseFiles: set(gone, kept),
      headFiles,
    }).screen;
  expect(verdict(set(kept))).toBe("unknown");
  expect(verdict(set(gone, kept))).toBe("possible");
  expect(verdict(set())).toBe("removed");
});

test("only scaffolding imports are skipped, not names that merely contain test or story", () => {
  const latest = "apps/web/src/pages/Latest.stories.tsx";
  expect(
    componentCandidates(latest, `import { A } from "./Latest";`).paths,
  ).toContain("apps/web/src/pages/Latest.tsx");
  expect(
    componentCandidates(
      "apps/web/src/a/foo.stories.tsx",
      `import { A } from "../contest/foo";`,
    ).paths,
  ).toContain("apps/web/src/contest/foo.tsx");
  expect(
    componentCandidates(
      "apps/web/src/a/foo.stories.tsx",
      `import { A } from "./foo.test";`,
    ).paths,
  ).toEqual([]);
});
