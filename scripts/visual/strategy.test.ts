import { expect, test } from "bun:test";
import { selectStories, type Entry, type Index } from "./select.ts";
import { changedStories } from "./strategy.ts";

const entry = (id: string, importPath?: string, type = "story"): Entry =>
  importPath === undefined ? { id, type } : { id, type, importPath };
const index = (...entries: Entry[]): Index => ({
  v: 5,
  entries: Object.fromEntries(entries.map((e) => [e.id, e])),
});

test("adds every story in a changed story file, sorted by id", () => {
  const entries = [
    entry("b--two", "./src/b.stories.tsx"),
    entry("a--one", "./src/a.stories.tsx"),
    entry("b--one", "./src/b.stories.tsx"),
  ];
  expect(changedStories(entries, ["apps/web/src/b.stories.tsx"])).toEqual([
    "b--one",
    "b--two",
  ]);
});

test("adds nothing when no story file changed", () => {
  const entries = [entry("a--one", "./src/a.stories.tsx")];
  expect(changedStories(entries, ["apps/web/src/a.tsx"])).toEqual([]);
  expect(changedStories(entries, [])).toEqual([]);
});

test("matches both the old and the new path of a rename", () => {
  const entries = [
    entry("old--story", "./src/old.stories.tsx"),
    entry("new--story", "./src/new.stories.tsx"),
    entry("other--story", "./src/other.stories.tsx"),
  ];
  const changed = [
    "apps/web/src/old.stories.tsx",
    "apps/web/src/new.stories.tsx",
  ];
  expect(changedStories(entries, changed)).toEqual([
    "new--story",
    "old--story",
  ]);
});

test("ignores entries without an import path and files outside apps/web", () => {
  const entries = [
    entry("docs--page", undefined, "docs"),
    entry("a--one", "./src/a.stories.tsx"),
  ];
  expect(changedStories(entries, ["src/a.stories.tsx"])).toEqual([]);
});

test("works through selectStories and marks the story as changed", () => {
  const result = selectStories(
    [index(entry("a--one", "./src/a.stories.tsx"))],
    ["apps/web/src/a.stories.tsx"],
    changedStories,
  );
  expect(result.reasons).toEqual({ "a--one": "changed" });
});
