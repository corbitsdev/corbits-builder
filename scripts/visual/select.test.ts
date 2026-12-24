import { expect, test } from "bun:test";
import type { Index } from "./capture.ts";
import type { Graph } from "./graph.ts";
import {
  parseChangedFiles,
  reach,
  select,
  UNFOLLOWED_LIMIT,
  unfollowed,
} from "./select.ts";

// A graph from "importer: [imported...]" lines.
function graphOf(edges: Record<string, string[]>): Graph {
  const files = new Set<string>();
  const importers = new Map<string, Set<string>>();
  for (const [from, tos] of Object.entries(edges)) {
    files.add(from);
    for (const to of tos) {
      files.add(to);
      importers.set(to, (importers.get(to) ?? new Set()).add(from));
    }
  }
  return { files, importers };
}

// Story files live under apps/web; Storybook writes their paths relative to it.
function indexOf(
  stories: Record<string, string>,
  interactive: string[] = [],
): Index {
  return {
    v: 5,
    entries: Object.fromEntries(
      Object.entries(stories).map(([id, file]) => [
        id,
        {
          id,
          type: "story",
          importPath: `./${file.replace(/^apps\/web\//, "")}`,
          ...(interactive.includes(id) ? { tags: ["play-fn"] } : {}),
        },
      ]),
    ),
  };
}

const src = (name: string) => `apps/web/src/${name}`;

test("a story is reached through any chain of imports", () => {
  const graph = graphOf({
    [src("card.stories.tsx")]: [src("card.tsx")],
    [src("list.tsx")]: [src("card.tsx")],
    [src("list.stories.tsx")]: [src("list.tsx")],
    [src("grid.tsx")]: [src("list.tsx")],
    [src("grid.stories.tsx")]: [src("grid.tsx")],
  });
  const index = indexOf({
    "card--one": src("card.stories.tsx"),
    "list--one": src("list.stories.tsx"),
    "grid--one": src("grid.stories.tsx"),
  });
  const { reached } = reach(graph, index, [src("card.tsx")]);
  expect([...reached]).toEqual(["card--one", "list--one", "grid--one"]);
});

test("a changed story file reaches its own stories, and a story reaches itself only once", () => {
  const graph = graphOf({ [src("a.stories.tsx")]: [src("a.tsx")] });
  const index = indexOf({
    "a--one": src("a.stories.tsx"),
    "a--two": src("a.stories.tsx"),
  });
  const { reached } = reach(graph, index, [src("a.stories.tsx"), src("a.tsx")]);
  expect([...reached]).toEqual(["a--one", "a--two"]);
});

test("stories with a play function are left out and counted", () => {
  const graph = graphOf({
    [src("card.stories.tsx")]: [src("card.tsx")],
    [src("home.tsx")]: [src("card.tsx")],
    [src("home.stories.tsx")]: [src("home.tsx")],
  });
  const index = indexOf(
    {
      "card--static": src("card.stories.tsx"),
      "card--plays": src("card.stories.tsx"),
      "home--plays": src("home.stories.tsx"),
    },
    ["card--plays", "home--plays"],
  );
  const found = reach(graph, index, [src("card.tsx")]);
  expect([...found.reached]).toEqual(["card--static"]);
  expect([...found.omitted].sort()).toEqual(["card--plays", "home--plays"]);
});

test("a file nothing imports reaches nothing", () => {
  const graph = graphOf({ [src("a.stories.tsx")]: [src("a.tsx")] });
  const index = indexOf({ "a--one": src("a.stories.tsx") });
  expect(reach(graph, index, [src("lonely.ts")]).reached.size).toBe(0);
});

test("a deleted file reaches the stories of the revision that had it", () => {
  const before = graphOf({ [src("gone.stories.tsx")]: [src("gone.tsx")] });
  const after = graphOf({});
  const picked = select(
    [before, after],
    [indexOf({ "gone--one": src("gone.stories.tsx") }), { v: 5, entries: {} }],
    [src("gone.tsx")],
  );
  expect(picked.ids).toEqual(["gone--one"]);
});

test("the changed list keeps names with quotes and non-ASCII", () => {
  expect(parseChangedFiles('a.png\0caf\u00e9 "x".png\0')).toEqual([
    "a.png",
    'caf\u00e9 "x".png',
  ]);
});

test("changed images and fonts that no import leads to are listed, up to a limit", () => {
  const known = graphOf({ [src("a.tsx")]: [src("seen.png")] });
  expect(
    unfollowed(
      [
        src("seen.png"),
        "apps/web/public/logo.svg",
        "plugins/x/assets/font.woff2",
        "docs/pic.png",
        src("a.tsx"),
      ],
      [known],
    ),
  ).toEqual({
    files: ["apps/web/public/logo.svg", "plugins/x/assets/font.woff2"],
    total: 2,
  });
  const lots = unfollowed(
    Array.from({ length: 120 }, (_, i) => `apps/web/public/${i}.png`),
    [known],
  );
  expect(lots.files).toHaveLength(UNFOLLOWED_LIMIT);
  expect(lots.total).toBe(120);
});

test("a change the preview loads reaches every story that can be captured", () => {
  const graph = graphOf({
    "apps/web/.storybook/preview.tsx": [src("styles.css")],
    [src("a.stories.tsx")]: [src("a.tsx")],
  });
  const index = indexOf(
    {
      "a--one": src("a.stories.tsx"),
      "b--two": src("b.stories.tsx"),
      "b--plays": src("b.stories.tsx"),
    },
    ["b--plays"],
  );
  const found = reach(graph, index, [src("styles.css")]);
  expect([...found.reached].sort()).toEqual(["a--one", "b--two"]);
  expect([...found.omitted]).toEqual(["b--plays"]);
});

test("a story with a play function in either revision is captured in neither", () => {
  const graph = graphOf({ [src("a.stories.tsx")]: [src("a.tsx")] });
  const picked = select(
    [graph, graph],
    [
      indexOf({ "a--one": src("a.stories.tsx") }),
      indexOf({ "a--one": src("a.stories.tsx") }, ["a--one"]),
    ],
    [src("a.tsx")],
  );
  expect(picked).toEqual({ ids: [], playOmitted: 1, leftOut: [] });
});

test("the Vite config, what it imports, and build inputs reach every story", () => {
  const graph = graphOf({
    "apps/web/vite.config.ts": ["apps/web/environment.ts"],
    [src("a.stories.tsx")]: [src("a.tsx")],
  });
  const index = indexOf({ "a--one": src("a.stories.tsx") });
  for (const file of [
    "apps/web/vite.config.ts",
    "apps/web/environment.ts",
    "bun.lock",
    "plugins/x/package.json",
    "tsconfig.base.json",
    "patches/some-fix.patch",
  ])
    expect([...reach(graph, index, [file]).reached]).toEqual(["a--one"]);
  expect(reach(graph, index, ["README.md"]).reached.size).toBe(0);
});

test("a play function in the revision that does not reach the story still leaves it out", () => {
  const nothing = graphOf({});
  const head = graphOf({ [src("x.stories.tsx")]: [src("x.ts")] });
  const stories = { "x--one": src("x.stories.tsx") };
  const chosen = select(
    [nothing, head],
    [indexOf(stories, ["x--one"]), indexOf(stories)],
    [src("x.ts")],
  );
  expect(chosen).toEqual({ ids: [], playOmitted: 1, leftOut: [] });
});

test("what the preview globs from a plugin reaches every story, and a plugin view does not", () => {
  const graph = graphOf({
    "plugins/a/src/s/definition.ts": ["plugins/a/src/s/schema.ts"],
  });
  const index = indexOf({ "other--one": src("other.stories.tsx") });
  const reachedBy = (file: string) => [...reach(graph, index, [file]).reached];
  expect(reachedBy("plugins/a/plugin.ts")).toEqual(["other--one"]);
  expect(reachedBy("plugins/a/src/s/schema.ts")).toEqual(["other--one"]);
  expect(reachedBy("plugins/a/src/s/view.tsx")).toEqual([]);
});

// A new glob is a path the import graph cannot see: decide here whether selection must cover it.
test("the app globs only the plugin files that selection knows about", async () => {
  const root = `${import.meta.dir}/../..`;
  const sources = (
    await Promise.all(
      ["apps/web/src", "apps/web/.storybook", "plugins", "packages"].map(
        async (folder) =>
          (
            await Array.fromAsync(
              new Bun.Glob("**/*.{ts,tsx}").scan(`${root}/${folder}`),
            )
          ).map((file) => `${folder}/${file}`),
      ),
    )
  ).flat();
  const globbing: Record<string, (string | undefined)[]> = {};
  for (const file of sources) {
    if (/node_modules|\/dist\/|\.test\./.test(file)) continue;
    const source = await Bun.file(`${root}/${file}`).text();
    if (source.includes("import.meta.glob"))
      globbing[file] = [...source.matchAll(/"(@plugins\/[^"]+)"/g)].map(
        (match) => match[1],
      );
  }
  expect(globbing).toEqual({
    "apps/web/src/pages/workspace/screens/screen-files.ts": [
      "@plugins/*/plugin.ts",
      "@plugins/*/src/*/definition.ts",
      "@plugins/*/src/*/view.tsx",
    ],
  });
});
