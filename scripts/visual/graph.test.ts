import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { cruise } from "./graph.ts";
import { GLOBAL, reach } from "./select.ts";

// The fixture lives under the repository's own .tmp so dependency-cruiser finds the repo's
// swc, the same way it does for the real source.
const tmp = join(import.meta.dir, "../../.tmp");

export async function fixture() {
  await mkdir(tmp, { recursive: true });
  const root = await mkdtemp(join(tmp, "graph-"));
  const files: Record<string, string | Uint8Array> = {
    ".dependency-cruiser.cjs":
      'module.exports = { options: { parser: "swc" } };',
    "apps/web/src/ridgeline-light.png": new Uint8Array([137, 80, 78, 71]),
    "apps/web/src/ridgeline.tsx":
      'import png from "./ridgeline-light.png";\nexport const Ridgeline = png;\n',
    "apps/web/src/App.view.tsx":
      'import { Ridgeline } from "./ridgeline";\nexport const View = Ridgeline;\n',
    "apps/web/src/App.stories.tsx":
      'import { View } from "./App.view";\nexport const Starting = View;\n',
  };
  for (const [path, content] of Object.entries(files))
    await Bun.write(join(root, path), content);
  return root;
}

test("dependency-cruiser's graph carries a PNG up to the story that shows it", async () => {
  const root = await fixture();
  try {
    const graph = await cruise(root);
    expect(graph.importers.get("apps/web/src/ridgeline-light.png")).toEqual(
      new Set(["apps/web/src/ridgeline.tsx"]),
    );
    const { reached } = reach(
      graph,
      {
        v: 5,
        entries: {
          "shell--starting": {
            id: "shell--starting",
            type: "story",
            importPath: "./src/App.stories.tsx",
          },
        },
      },
      ["apps/web/src/ridgeline-light.png"],
    );
    expect([...reached]).toEqual(["shell--starting"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60000);

test("a missing config gives an error, not an empty graph", async () => {
  const root = await fixture();
  try {
    await rm(join(root, ".dependency-cruiser.cjs"));
    await expect(cruise(root)).rejects.toThrow(
      "dependency-cruiser gave no graph",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60000);

// Selection finds nothing, silently, if the repo's dependency-cruiser settings stop reading
// story files. This fails first.
test("the repo's own graph includes every story file", async () => {
  const root = join(import.meta.dir, "../..");
  const graph = await cruise(root);
  const stories = [
    ...new Bun.Glob("{apps,packages,plugins}/**/*.stories.{ts,tsx}").scanSync({
      cwd: root,
    }),
  ].filter((file) => !file.includes("node_modules"));
  expect(stories.length).toBeGreaterThan(0);
  expect(stories.filter((file) => !graph.files.has(file))).toEqual([]);
}, 120000);

test("a change to the global stylesheet reaches a story through the preview", async () => {
  const graph = await cruise(join(import.meta.dir, "../.."));
  const { reached } = reach(
    graph,
    {
      v: 5,
      entries: {
        "any--story": {
          id: "any--story",
          type: "story",
          importPath: "./src/nothing-imports-this.stories.tsx",
        },
      },
    },
    ["apps/web/src/styles.css"],
  );
  expect([...reached]).toEqual(["any--story"]);
}, 120000);

test("every file that reaches all stories is in the repo's graph", async () => {
  const graph = await cruise(join(import.meta.dir, "../.."));
  expect(GLOBAL.filter((file) => !graph.files.has(file))).toEqual([]);
}, 120000);

test("a theme token file leads to the screen that imports it", async () => {
  const graph = await cruise(join(import.meta.dir, "../.."));
  expect([
    ...(graph.importers.get(
      "plugins/designer/assets/tokens/quiet.tokens.json",
    ) ?? []),
  ]).toEqual(["plugins/designer/src/design-application/quick-designs.ts"]);
}, 120000);
