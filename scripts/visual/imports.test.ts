import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildGraph, dependents, parseSpecifiers } from "./imports.ts";

const layout = {
  roots: ["src", "packages"],
  aliases: { "@plugins/": "plugins/" },
};

async function graphOf(tree: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "imports-"));
  try {
    for (const [file, text] of Object.entries(tree)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return await buildGraph(root, {
      ...layout,
      roots: [...layout.roots, "plugins"],
    });
  } finally {
    rmSync(root, { recursive: true });
  }
}

const importersOf = (
  graph: Awaited<ReturnType<typeof graphOf>>,
  file: string,
) => [...(graph.importers.get(file) ?? [])].sort();

test("every import form is read", () => {
  const source = `
    import a from "./a.ts";
    import { b,
      c } from "./b.tsx";
    import * as d from "../d.ts";
    import type { E } from "./e.ts";
    import "./side.ts";
    export { f } from "./f.ts";
    export * from "./g.ts";
    const h = await import("./h.ts");
    // import nope from "./commented.ts";
    /* import nope from "./block.ts"; */
    const url = "http://example.com/x";
  `;
  expect(parseSpecifiers(source).sort()).toEqual(
    [
      "./a.ts",
      "./b.tsx",
      "../d.ts",
      "./e.ts",
      "./side.ts",
      "./f.ts",
      "./g.ts",
      "./h.ts",
    ].sort(),
  );
});

test("relative imports resolve with an extension, a .js name, or an index file", async () => {
  const graph = await graphOf({
    "src/a.tsx": `import { x } from "./lib/x.ts"; import y from "./lib/y.js"; import z from "./lib";`,
    "src/lib/x.ts": "export const x = 1;",
    "src/lib/y.ts": "export default 1;",
    "src/lib/index.tsx": "export default 1;",
  });
  expect(importersOf(graph, "src/lib/x.ts")).toEqual(["src/a.tsx"]);
  expect(importersOf(graph, "src/lib/y.ts")).toEqual(["src/a.tsx"]);
  expect(importersOf(graph, "src/lib/index.tsx")).toEqual(["src/a.tsx"]);
});

test("a change travels through a barrel, a re-export and a dynamic import", async () => {
  const graph = await graphOf({
    "src/leaf.tsx": "export const Leaf = 1;",
    "src/barrel/index.ts": `export { Leaf } from "../leaf.tsx";`,
    "src/parent.tsx": `import { Leaf } from "./barrel/index.ts";`,
    "src/lazy.tsx": `export const lazy = () => import("./parent.tsx");`,
    "src/page.tsx": `import { lazy } from "./lazy.tsx";`,
    "src/unrelated.tsx": "export const U = 1;",
  });
  expect([...dependents(graph, ["src/leaf.tsx"])].sort()).toEqual([
    "src/barrel/index.ts",
    "src/lazy.tsx",
    "src/leaf.tsx",
    "src/page.tsx",
    "src/parent.tsx",
  ]);
});

test("a cycle ends", async () => {
  const graph = await graphOf({
    "src/a.ts": `import "./b.ts";`,
    "src/b.ts": `import "./a.ts";`,
  });
  expect([...dependents(graph, ["src/a.ts"])].sort()).toEqual([
    "src/a.ts",
    "src/b.ts",
  ]);
});

test("workspace packages and path aliases resolve; outside packages are leaves", async () => {
  const graph = await graphOf({
    "packages/schemas/package.json": JSON.stringify({
      name: "@org/schemas",
      exports: {
        ".": "./src/index.ts",
        "./plan": "./src/plan.ts",
        "./deep/*": "./src/deep/*.ts",
      },
    }),
    "packages/schemas/src/index.ts": "export const a = 1;",
    "packages/schemas/src/plan.ts": "export const p = 1;",
    "packages/schemas/src/deep/one.ts": "export const o = 1;",
    "plugins/p/src/view.tsx": "export const V = 1;",
    "src/use.tsx": `
      import { a } from "@org/schemas";
      import { p } from "@org/schemas/plan";
      import { o } from "@org/schemas/deep/one";
      import { V } from "@plugins/p/src/view.tsx";
      import React from "react";
    `,
  });
  for (const file of [
    "packages/schemas/src/index.ts",
    "packages/schemas/src/plan.ts",
    "packages/schemas/src/deep/one.ts",
    "plugins/p/src/view.tsx",
  ])
    expect(importersOf(graph, file)).toEqual(["src/use.tsx"]);
  expect(graph.importers.size).toBe(4);
});
