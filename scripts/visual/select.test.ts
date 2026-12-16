import { expect, test } from "bun:test";
import {
  MINIMUMS,
  parseChangedFiles,
  repoPath,
  selectStories,
  type Entry,
  type Index,
  type Strategy,
} from "./select.ts";

const entry = (
  id: string,
  tags: string[] = [],
  importPath = "./src/a.stories.tsx",
): Entry => ({
  id,
  type: "story",
  tags,
  importPath,
});
const index = (...entries: Entry[]): Index => ({
  v: 5,
  entries: Object.fromEntries(entries.map((e) => [e.id, e])),
});
const byFile: Strategy = (entries, changed) =>
  entries.filter((e) => changed.includes(repoPath(e) ?? "")).map((e) => e.id);

test("with no strategy only tagged stories are selected", () => {
  const result = selectStories(
    [index(entry("a--one", ["visual"]), entry("b--two"))],
    ["apps/web/src/a.stories.tsx"],
  );
  expect(result.ids).toEqual(["a--one"]);
  expect(result.reasons).toEqual({ "a--one": "tagged" });
  expect(result.leftOut).toEqual([]);
});

test("a strategy adds stories on top of the tagged set", () => {
  const entries = [
    entry("a--one", ["visual"]),
    entry("b--two", [], "./src/b.stories.tsx"),
    entry("c--three", [], "./src/c.stories.tsx"),
  ];
  const result = selectStories(
    [index(...entries)],
    ["apps/web/src/b.stories.tsx"],
    byFile,
  );
  expect(result.ids).toEqual(["a--one", "b--two"]);
  expect(result.reasons).toEqual({ "a--one": "tagged", "b--two": "changed" });
});

test("a tagged story the PR also changed is reported as changed", () => {
  const result = selectStories(
    [index(entry("a--one", ["visual"]))],
    ["apps/web/src/a.stories.tsx"],
    byFile,
  );
  expect(result.reasons).toEqual({ "a--one": "changed" });
});

test("stories present on only one side are both selected", () => {
  const base = index(entry("old--gone", [], "./src/old.stories.tsx"));
  const head = index(entry("new--here", [], "./src/new.stories.tsx"));
  const result = selectStories(
    [base, head],
    ["apps/web/src/old.stories.tsx", "apps/web/src/new.stories.tsx"],
    byFile,
  );
  expect(result.ids).toEqual(["new--here", "old--gone"]);
});

test("the cap keeps one story per changed file in turn and reports the rest", () => {
  const entries = [
    entry("a--one", [], "./src/a.stories.tsx"),
    entry("a--two", [], "./src/a.stories.tsx"),
    entry("a--three", [], "./src/a.stories.tsx"),
    entry("b--one", [], "./src/b.stories.tsx"),
    entry("c--one", [], "./src/c.stories.tsx"),
  ];
  const strategy: Strategy = () => entries.map((e) => e.id);
  const result = selectStories([index(...entries)], ["x"], strategy, 3);
  expect(result.ids).toEqual(["a--one", "b--one", "c--one"]);
  expect(result.leftOut).toEqual(["a--three", "a--two"]);
});

test("the cap is split between stories on both sides and net new or removed ones", () => {
  const both = ["a--one", "a--two", "a--three", "a--four"].map((id) =>
    entry(id, [], "./src/a.stories.tsx"),
  );
  const gone = ["g--one", "g--two", "g--three"].map((id) =>
    entry(id, [], "./src/g.stories.tsx"),
  );
  const strategy: Strategy = (entries) => entries.map((e) => e.id);
  const result = selectStories(
    [index(...both, ...gone), index(...both)],
    ["x"],
    strategy,
    4,
  );
  expect(result.ids).toEqual(["a--four", "a--one", "g--one", "g--three"]);
  expect(result.leftOut).toEqual(["a--three", "a--two", "g--two"].sort());
});

test("a side that needs less of the cap gives the rest back", () => {
  const both = ["a--one", "a--two", "a--three", "a--four"].map((id) =>
    entry(id, [], "./src/a.stories.tsx"),
  );
  const gone = entry("g--one", [], "./src/g.stories.tsx");
  const strategy: Strategy = (entries) => entries.map((e) => e.id);
  const result = selectStories(
    [index(...both, gone), index(...both)],
    ["x"],
    strategy,
    4,
  );
  expect(result.ids).toEqual(["a--four", "a--one", "a--three", "g--one"]);
  expect(result.leftOut).toEqual(["a--two"]);
});

test("tagged stories never count against the cap", () => {
  const entries = [
    entry("t--one", ["visual"]),
    entry("t--two", ["visual"]),
    entry("c--s", [], "./src/c.stories.tsx"),
  ];
  const result = selectStories(
    [index(...entries)],
    ["x"],
    () => ["t--one", "t--two", "c--s"],
    1,
  );
  expect(result.ids).toEqual(["c--s", "t--one", "t--two"]);
  expect(result.leftOut).toEqual([]);
});

test("changed file lists ignore blanks and duplicates", () => {
  expect(parseChangedFiles("a\n\n b \na\n")).toEqual(["a", "b"]);
});

test("stories with a play function are never added for a changed file", () => {
  const entries = [
    entry("a--plain", [], "./src/a.stories.tsx"),
    entry("a--played", ["play-fn"], "./src/a.stories.tsx"),
  ];
  const result = selectStories(
    [index(...entries)],
    ["apps/web/src/a.stories.tsx"],
    byFile,
  );
  expect(result.ids).toEqual(["a--plain"]);
});

const picks = {
  picks: [
    { id: "parent--one", role: "parent" as const, because: "src/leaf.tsx" },
    { id: "leaf--one", role: "self" as const, because: "src/leaf.tsx" },
    { id: "page--one", role: "page" as const, because: "src/leaf.tsx" },
    { id: "gone--one", role: "page" as const, because: "src/leaf.tsx" },
  ],
  noScene: [{ page: "library", because: "src/leaf.tsx" }],
};
const withRoles = (cap: number, strategy: Strategy = () => []) =>
  selectStories(
    [
      index(
        entry("tagged--one", ["visual"], "./src/t.stories.tsx"),
        entry("page--one", [], "./src/p.stories.tsx"),
        entry("leaf--one", [], "./src/l.stories.tsx"),
        entry("parent--one", [], "./src/r.stories.tsx"),
        entry("own--one", [], "./src/o.stories.tsx"),
      ),
    ],
    [],
    strategy,
    cap,
    picks,
  );

test("role scenes carry their reason and the changed file, and unknown stories are dropped", () => {
  const result = withRoles(10, () => ["own--one"]);
  expect(result.reasons).toEqual({
    "tagged--one": "tagged",
    "page--one": "page",
    "leaf--one": "component",
    "parent--one": "parent",
    "own--one": "changed",
  });
  expect(result.because).toEqual({
    "page--one": "src/leaf.tsx",
    "leaf--one": "src/leaf.tsx",
    "parent--one": "src/leaf.tsx",
  });
  expect(result.noScene).toEqual(picks.noScene);
  expect(result.leftOut).toEqual([]);
});

test("the cap goes to pages first, then components, changed story files and parents", () => {
  const result = withRoles(2, () => ["own--one"]);
  expect(result.ids).toEqual(["leaf--one", "page--one", "tagged--one"]);
  expect(result.leftOut).toEqual(["own--one", "parent--one"]);
  const third = withRoles(3, () => ["own--one"]);
  expect(third.ids).toEqual([
    "leaf--one",
    "own--one",
    "page--one",
    "tagged--one",
  ]);
  expect(third.leftOut).toEqual(["parent--one"]);
  expect(Object.keys(result.because).sort()).toEqual([
    "leaf--one",
    "page--one",
  ]);
});

test("a story whose own file changed is not demoted when it is also a parent", () => {
  const result = selectStories(
    [index(entry("card--one", [], "./src/card.stories.tsx"))],
    [],
    () => ["card--one"],
    1,
    {
      picks: [{ id: "card--one", role: "parent", because: "src/leaf.tsx" }],
      noScene: [],
    },
  );
  expect(result.reasons).toEqual({ "card--one": "changed" });
  expect(result.because).toEqual({});
});

test("with more pages than the cap, pages win over components", () => {
  const result = selectStories(
    [
      index(
        entry("p--one", [], "./src/p1.stories.tsx"),
        entry("p--two", [], "./src/p2.stories.tsx"),
        entry("c--one", [], "./src/c.stories.tsx"),
      ),
    ],
    [],
    () => [],
    1,
    {
      picks: [
        { id: "c--one", role: "self", because: "src/c.tsx" },
        { id: "p--one", role: "page", because: "src/c.tsx" },
        { id: "p--two", role: "page", because: "src/c.tsx" },
      ],
      noScene: [],
    },
  );
  expect(result.ids).toEqual(["p--one"]);
  expect(result.leftOut).toEqual(["c--one", "p--two"]);
});

const crowd = (pages: number, components: number, removed: number) => {
  const names = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, n) => `${prefix}${n}--story`);
  const pageIds = names("page", pages);
  const componentIds = names("comp", components);
  const removedIds = names("gone", removed);
  const head = index(
    ...[...pageIds, ...componentIds].map((id) =>
      entry(id, [], `./src/${id}.stories.tsx`),
    ),
  );
  const base = index(
    ...removedIds.map((id) => entry(id, [], `./src/${id}.stories.tsx`)),
  );
  return selectStories(
    [base, head],
    removedIds.map((id) => `apps/web/src/${id}.stories.tsx`),
    byFile,
    25,
    {
      picks: [
        ...pageIds.map((id) => ({
          id,
          role: "page" as const,
          because: "src/c.tsx",
        })),
        ...componentIds.map((id) => ({
          id,
          role: "self" as const,
          because: "src/c.tsx",
        })),
      ],
      noScene: [],
    },
  );
};
const count = (result: ReturnType<typeof crowd>, reason: string) =>
  Object.values(result.reasons).filter((found) => found === reason).length;

test("a wide change still gets a minimum of each kind, pages first in the rest", () => {
  const result = crowd(8, 40, 12);
  expect(Object.keys(result.reasons)).toHaveLength(25);
  expect(count(result, "changed")).toBe(MINIMUMS.changed);
  expect(count(result, "component")).toBeGreaterThanOrEqual(MINIMUMS.component);
  expect(count(result, "page")).toBe(8);
  expect(result.ids.some((id) => id.startsWith("gone"))).toBe(true);
});

test("a kind with nothing to show gives its share back to the pool", () => {
  const result = crowd(2, 40, 0);
  expect(count(result, "page")).toBe(2);
  expect(count(result, "component")).toBe(23);
  expect(count(result, "changed")).toBe(0);
});
