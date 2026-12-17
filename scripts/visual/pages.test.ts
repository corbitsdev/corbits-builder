import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadPages, pageProblems, shellPageNames } from "./pages.ts";

const root = join(import.meta.dir, "../..");

test("the committed page list is well formed and its components exist", async () => {
  const pages = await loadPages();
  expect(
    pageProblems(pages, { exists: (file) => existsSync(join(root, file)) }),
  ).toEqual([]);
});

test("every page the shell can render has an entry", async () => {
  const pages = await loadPages();
  const source = await Bun.file(
    join(root, "apps/web/src/pages/shell-pages.ts"),
  ).text();
  const names = shellPageNames(source);
  expect(names.length).toBeGreaterThan(4);
  for (const name of names) expect(Object.keys(pages)).toContain(name);
});

test("every page scene is a story in the built Storybook index, when one is built", async () => {
  const index = join(root, "apps/web/storybook-static/index.json");
  if (!existsSync(index)) return;
  const { entries } = (await Bun.file(index).json()) as {
    entries: Record<string, { type: string }>;
  };
  const storyIds = new Set(
    Object.entries(entries)
      .filter(([, entry]) => entry.type === "story")
      .map(([id]) => id),
  );
  expect(pageProblems(await loadPages(), { storyIds })).toEqual([]);
});

test("page problems are named", () => {
  const pages = {
    a: { component: "x.tsx", scene: "s--one" },
    b: { component: "y.tsx", scene: "s--one" },
    c: { component: "", scene: null },
    d: { component: "gone.tsx", scene: "s--missing" },
  };
  const problems = pageProblems(pages, {
    storyIds: new Set(["s--one"]),
    exists: (file) => file !== "gone.tsx",
  });
  expect(problems).toContain("Pages a and b share scene s--one");
  expect(problems).toContain("Page c has no component");
  expect(problems).toContain("Page d component gone.tsx is not in the tree");
  expect(problems).toContain("Page d scene s--missing is not a story");
  expect(pageProblems({ c: { component: "x.tsx", scene: null } })).toEqual([]);
});

test("a page type with no entries is read as no page names", () => {
  expect(shellPageNames("export const x = 1;")).toEqual([]);
  expect(
    shellPageNames(`export type ShellPage = | { name: "a" } | { name: "bC" };`),
  ).toEqual(["a", "bC"]);
});
