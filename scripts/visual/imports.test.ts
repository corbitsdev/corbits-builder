import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildGraph,
  dependents,
  isBarrel,
  parseSpecifiers,
  scanSpecifiers,
} from "./imports.ts";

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

test("strings, templates and comments do not fool the parser", () => {
  const source = `
    import a from "./a.ts";
    const glob = "src/*";
    import b from "./b.ts";
    const url = "see // x"; import c from "./c.ts";
    const fake = \`import x from "./fake.ts"\`;
    const text = 'export { y } from "./nope.ts"';
    const lazy = import("./d.ts", { with: { type: "json" } });
    const cjs = require("./r.ts");
    import type { T } from "./t.ts";
  `;
  expect(parseSpecifiers(source).sort()).toEqual(
    ["./a.ts", "./b.ts", "./c.ts", "./d.ts", "./r.ts", "./t.ts"].sort(),
  );
});

test("hostile source is read in linear time and oversized files are skipped", () => {
  const started = performance.now();
  expect(parseSpecifiers(`import${" ".repeat(300_000)}x`)).toEqual([]);
  expect(parseSpecifiers(`export * from "a";${"    ".repeat(50_000)}`)).toEqual(
    ["a"],
  );
  expect(
    isBarrel(`export * from "a";${" ".repeat(50_000)}export const x = 1;`),
  ).toBe(false);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(
    parseSpecifiers(`import a from "./a.ts";${" ".repeat(600_000)}`),
  ).toEqual([]);
});

test("a type-only import is an edge, an unknown package subpath is not, and a bad manifest is ignored", async () => {
  const graph = await graphOf({
    "packages/p/package.json": JSON.stringify({
      name: "@org/p",
      exports: {
        ".": { types: "./src/index.d.ts", default: "./src/index.ts" },
      },
    }),
    "packages/p/src/index.ts": "export type T = 1;",
    "packages/bad/package.json": "{bad",
    "src/use.tsx": `import type { T } from "@org/p"; import { x } from "@org/p/typo";`,
    "src/data.json": "{}",
    "src/uses-json.ts": `import data from "./data.json";`,
  });
  expect(importersOf(graph, "packages/p/src/index.ts")).toEqual([
    "src/use.tsx",
  ]);
  expect(importersOf(graph, "src/data.json")).toEqual(["src/uses-json.ts"]);
});

test("an import after a stray quote on the same line is still found", async () => {
  const jsx = `const A = () => <p>Don't panic</p>, B = lazy(() => import("./b.ts"));\n`;
  const regex = `const re = /'/, C = () => import("./c.ts");\n`;
  expect(parseSpecifiers(jsx)).toEqual([]);
  expect(scanSpecifiers(jsx)).toContain("./b.ts");
  expect(scanSpecifiers(regex)).toContain("./c.ts");
  const graph = await graphOf({
    "src/a.tsx": jsx + regex,
    "src/b.ts": "export const b = 1;",
    "src/c.ts": "export const c = 1;",
  });
  expect(importersOf(graph, "src/b.ts")).toEqual(["src/a.tsx"]);
  expect(importersOf(graph, "src/c.ts")).toEqual(["src/a.tsx"]);
});

test("the graph says what it could not read or place", async () => {
  const graph = await graphOf({
    "src/big.ts": `export const x = "${"a".repeat(600_000)}";`,
    "src/broken.ts": 'export const a = if;\nimport b from "./b.ts";\n',
    "src/b.ts": "export const b = 1;",
    "src/ok.ts": `import "./missing.ts";\nimport logo from "./logo.png";\nimport "react";\n`,
  });
  expect(graph.notes.oversized).toEqual(["src/big.ts"]);
  expect(graph.notes.unscanned).toEqual(["src/broken.ts"]);
  expect(graph.notes.unresolved).toEqual([
    { from: "src/ok.ts", specifier: "./missing.ts" },
  ]);
  expect(importersOf(graph, "src/b.ts")).toEqual(["src/broken.ts"]);
});
