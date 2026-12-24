import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { Index } from "./capture.ts";
import type { Graph } from "./graph.ts";
import pages from "./pages.json";
import { select } from "./select.ts";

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

const src = (name: string) => `apps/web/src/${name}`;

// Story ids "<file>--<n>", stories[n] of them in <file>.stories.tsx.
function indexOf(stories: Record<string, number>): Index {
  return {
    v: 5,
    entries: Object.fromEntries(
      Object.entries(stories).flatMap(([name, count]) =>
        Array.from({ length: count }, (_, n) => [
          `${name}--${n}`,
          {
            id: `${name}--${n}`,
            type: "story",
            importPath: `./src/${name}.stories.tsx`,
          },
        ]),
      ),
    ),
  };
}

// button <- card <- panel <- list, each with its own stories, and a page holding the list.
const chain = graphOf({
  [src("card.tsx")]: [src("button.tsx")],
  [src("panel.tsx")]: [src("card.tsx")],
  [src("list.tsx")]: [src("panel.tsx")],
  [src("page.tsx")]: [src("list.tsx")],
  [src("button.stories.tsx")]: [src("button.tsx")],
  [src("card.stories.tsx")]: [src("card.tsx")],
  [src("panel.stories.tsx")]: [src("panel.tsx")],
  [src("list.stories.tsx")]: [src("list.tsx")],
  [src("page.stories.tsx")]: [src("page.tsx")],
});
const index = indexOf({ button: 40, card: 40, panel: 40, list: 40, page: 2 });
const scenes = { home: { component: src("page.tsx"), scene: "page--1" } };

const counts = (ids: string[]) =>
  ids.reduce<Record<string, number>>((found, id) => {
    const file = id.split("--")[0] ?? "";
    found[file] = (found[file] ?? 0) + 1;
    return found;
  }, {});

test("a change within the limit captures every story it reaches", () => {
  const chosen = select([chain], [index], [src("list.tsx")], { pages: scenes });
  expect(chosen.ids).toHaveLength(42);
  expect(chosen.leftOut).toEqual([]);
});

test("past the limit the page, the component and its parent come before what is further", () => {
  const chosen = select([chain], [index], [src("button.tsx")], {
    pages: scenes,
    cap: 45,
  });
  expect(chosen.ids).toContain("page--1");
  // button is the nearest component and card its parent; both have their guaranteed share.
  expect(counts(chosen.ids).button).toBeGreaterThanOrEqual(30);
  expect(counts(chosen.ids).card).toBeGreaterThanOrEqual(10);
  expect(chosen.ids).toHaveLength(45);
  expect(chosen.leftOut).toHaveLength(162 - 45);
});

test("an edited story file is kept ahead of its neighbours", () => {
  const chosen = select(
    [chain],
    [index],
    [src("panel.stories.tsx"), src("button.tsx")],
    {
      cap: 20,
    },
  );
  expect(counts(chosen.ids)).toEqual({ panel: 20 });
});

test("a change that reaches everything is spread across story files, with no page unless reached", () => {
  const chosen = select([chain], [index], ["package.json"], { cap: 10 });
  expect(counts(chosen.ids)).toEqual({
    button: 2,
    card: 2,
    list: 2,
    page: 2,
    panel: 2,
  });
  const withPages = select([chain], [index], ["package.json"], {
    cap: 3,
    pages: scenes,
  });
  expect(withPages.ids).toContain("page--1");
  const elsewhere = select([chain], [index], [src("button.tsx")], {
    cap: 3,
    pages: { other: { component: src("other.tsx"), scene: "list--9" } },
  });
  expect(elsewhere.ids).not.toContain("list--9");
});

test("new and removed stories do not take a tier's whole share", () => {
  const before = indexOf({ button: 30 });
  const after = indexOf({ button: 60 });
  const chosen = select([chain, chain], [before, after], [src("button.tsx")], {
    cap: 20,
  });
  const onBoth = chosen.ids.filter((id) => before.entries[id]);
  expect(onBoth).toHaveLength(10);
});

test("every page component in pages.json is a file in the app", () => {
  for (const { component } of Object.values(pages))
    expect(existsSync(`${import.meta.dir}/../../${component}`)).toBe(true);
});
