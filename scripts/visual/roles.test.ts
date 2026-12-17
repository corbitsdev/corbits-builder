import { expect, test } from "bun:test";
import { isBarrel, type Graph } from "./imports.ts";
import { rolesFor } from "./roles.ts";
import type { Entry } from "./select.ts";

// `edges` are [importer, imported] pairs, repo-relative under apps/web.
function graphOf(edges: [string, string][], barrels: string[] = []): Graph {
  const files = new Set<string>();
  const importers = new Map<string, Set<string>>();
  for (const [from, to] of edges) {
    files.add(from);
    files.add(to);
    importers.set(to, (importers.get(to) ?? new Set()).add(from));
  }
  return { files, importers, barrels: new Set(barrels) };
}
const story = (id: string, file: string): Entry => ({
  id,
  type: "story",
  importPath: `./${file.replace("apps/web/", "")}`,
});
const A = "apps/web/src/";

const pages = {
  settings: {
    component: `${A}settings.tsx`,
    scene: "screens-settings--models",
  },
  library: { component: `${A}library.tsx`, scene: null },
};
const entries = [
  story("leaf--one", `${A}leaf.stories.tsx`),
  story("leaf--two", `${A}leaf.stories.tsx`),
  story("parent--one", `${A}parent.stories.tsx`),
  story("grand--one", `${A}grand.stories.tsx`),
  story("screens-settings--models", `${A}settings-page.stories.tsx`),
];
const chain: [string, string][] = [
  [`${A}leaf.stories.tsx`, `${A}leaf.tsx`],
  [`${A}parent.tsx`, `${A}leaf.tsx`],
  [`${A}parent.stories.tsx`, `${A}parent.tsx`],
  [`${A}grand.tsx`, `${A}parent.tsx`],
  [`${A}grand.stories.tsx`, `${A}grand.tsx`],
  [`${A}settings.tsx`, `${A}grand.tsx`],
];
const summary = (roles: ReturnType<typeof rolesFor>) =>
  roles.picks.map((pick) => `${pick.role}:${pick.id}`);

test("a changed component gives its own stories, its parent's, and its page", () => {
  const roles = rolesFor(graphOf(chain), pages, entries, [`${A}leaf.tsx`]);
  expect(summary(roles)).toEqual([
    "self:leaf--one",
    "self:leaf--two",
    "parent:parent--one",
    "page:screens-settings--models",
  ]);
  expect(roles.picks.every((pick) => pick.because === `${A}leaf.tsx`)).toBe(
    true,
  );
  expect(roles.noScene).toEqual([]);
});

test("a component without a story gives its parent and its page only, not the parent's parent", () => {
  const edges: [string, string][] = [
    [`${A}parent.tsx`, `${A}bare.ts`],
    ...chain.slice(2),
  ];
  expect(
    summary(rolesFor(graphOf(edges), pages, entries, [`${A}bare.ts`])),
  ).toEqual(["parent:parent--one", "page:screens-settings--models"]);
});

test("two changed components in one page give one page scene", () => {
  const roles = rolesFor(graphOf(chain), pages, entries, [
    `${A}leaf.tsx`,
    `${A}parent.tsx`,
  ]);
  expect(summary(roles).filter((line) => line.startsWith("page:"))).toEqual([
    "page:screens-settings--models",
  ]);
});

test("a changed page file gives its page scene and nothing for its own stories", () => {
  const roles = rolesFor(graphOf(chain), pages, entries, [`${A}settings.tsx`]);
  expect(summary(roles)).toEqual(["page:screens-settings--models"]);
});

test("a page with no whole-page story is reported, and a panel story does not stand in", () => {
  const edges: [string, string][] = [
    [`${A}library.tsx`, `${A}card.tsx`],
    [`${A}card.stories.tsx`, `${A}card.tsx`],
  ];
  const roles = rolesFor(
    graphOf(edges),
    pages,
    [story("card--one", `${A}card.stories.tsx`)],
    [`${A}card.tsx`],
  );
  expect(summary(roles)).toEqual(["self:card--one"]);
  expect(roles.noScene).toEqual([{ page: "library", because: `${A}card.tsx` }]);
});

test("a barrel is transparent: its stories show what it re-exports and parents are found through it", () => {
  const edges: [string, string][] = [
    [`${A}ui/index.ts`, `${A}ui/button.tsx`],
    [`${A}ui/index.stories.tsx`, `${A}ui/index.ts`],
    [`${A}parent.tsx`, `${A}ui/index.ts`],
    [`${A}parent.stories.tsx`, `${A}parent.tsx`],
  ];
  const withBarrel = rolesFor(
    graphOf(edges, [`${A}ui/index.ts`]),
    pages,
    [...entries, story("barrel--one", `${A}ui/index.stories.tsx`)],
    [`${A}ui/button.tsx`],
  );
  expect(summary(withBarrel)).toEqual([
    "self:barrel--one",
    "parent:parent--one",
  ]);
});

test("a stylesheet, a story file, a test and an unknown file are not components", () => {
  const edges: [string, string][] = [
    [`${A}leaf.tsx`, `${A}leaf.module.css`],
    [`${A}leaf.stories.tsx`, `${A}leaf.tsx`],
  ];
  const graph = graphOf(edges);
  expect(
    summary(rolesFor(graph, pages, entries, [`${A}leaf.module.css`])),
  ).toEqual(["self:leaf--one", "self:leaf--two"]);
  expect(
    rolesFor(graph, pages, entries, [
      `${A}leaf.stories.tsx`,
      `${A}leaf.test.ts`,
      "docs/x.md",
    ]).picks,
  ).toEqual([]);
});

test("a file that only re-exports is a barrel", () => {
  expect(
    isBarrel(`export { a } from "./a.ts";\nexport * from "./b.ts";\n`),
  ).toBe(true);
  expect(isBarrel(`// note\nexport type { T } from "./t.ts";`)).toBe(true);
  expect(isBarrel(`export { a } from "./a.ts";\nexport const x = 1;`)).toBe(
    false,
  );
  expect(isBarrel(`import a from "./a.ts";\nexport { a };`)).toBe(false);
});

test("the walk stops at a page, so a page's own stories are never a parent", () => {
  const edges: [string, string][] = [
    ...chain.slice(0, 1),
    [`${A}grand.tsx`, `${A}leaf.tsx`],
    [`${A}settings.tsx`, `${A}grand.tsx`],
    [`${A}settings.stories.tsx`, `${A}settings.tsx`],
  ];
  const roles = rolesFor(
    graphOf(edges),
    pages,
    [...entries, story("settings--partial", `${A}settings.stories.tsx`)],
    [`${A}leaf.tsx`],
  );
  expect(summary(roles)).toEqual([
    "self:leaf--one",
    "self:leaf--two",
    "page:screens-settings--models",
  ]);
});

test("a page whose scene is not in the index is reported as having no scene", () => {
  const roles = rolesFor(
    graphOf(chain),
    pages,
    entries.filter((entry) => entry.id !== "screens-settings--models"),
    [`${A}leaf.tsx`],
  );
  expect(summary(roles).some((line) => line.startsWith("page:"))).toBe(false);
  expect(roles.noScene.map((page) => page.page)).toEqual(["settings"]);
});

test("a changed barrel gives the stories that import it, and a deleted file gives nothing", () => {
  const edges: [string, string][] = [
    [`${A}ui/index.ts`, `${A}ui/button.tsx`],
    [`${A}ui/index.stories.tsx`, `${A}ui/index.ts`],
  ];
  const all = [...entries, story("barrel--one", `${A}ui/index.stories.tsx`)];
  const graph = graphOf(edges, [`${A}ui/index.ts`]);
  expect(summary(rolesFor(graph, pages, all, [`${A}ui/index.ts`]))).toEqual([
    "self:barrel--one",
  ]);
  const gone = rolesFor(graph, pages, all, [`${A}ui/deleted.tsx`]);
  expect(gone).toEqual({ picks: [], noScene: [] });
});

test("a changed data or image file is a seed like any other file", () => {
  const edges: [string, string][] = [
    [`${A}leaf.tsx`, `${A}mark.svg`],
    [`${A}leaf.stories.tsx`, `${A}leaf.tsx`],
  ];
  expect(
    summary(rolesFor(graphOf(edges), pages, entries, [`${A}mark.svg`])),
  ).toEqual(["self:leaf--one", "self:leaf--two"]);
});
