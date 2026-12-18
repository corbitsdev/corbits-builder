import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import type { Context, Node } from "../rule.ts";
import rule from "./test-quality.ts";

const requireFromOxlint = createRequire(import.meta.resolve("oxlint"));
const { parseSync } = requireFromOxlint("oxc-parser") as {
  parseSync: (
    filename: string,
    source: string,
  ) => { program: Record<string, unknown>; errors: unknown[] };
};

const SKIP_KEYS = new Set(["parent", "start", "end", "loc", "range"]);

function walkAst(
  value: unknown,
  visitors: Record<string, (node: Node) => void>,
): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walkAst(item, visitors);
    return;
  }
  const record = value as Record<string, unknown>;
  const type = typeof record["type"] === "string" ? record["type"] : undefined;
  if (type !== undefined) {
    visitors[type]?.(record);
  }
  for (const [key, child] of Object.entries(record)) {
    if (SKIP_KEYS.has(key)) continue;
    if (child && typeof child === "object") {
      walkAst(child, visitors);
    }
  }
  if (type !== undefined) {
    visitors[`${type}:exit`]?.(record);
  }
}

function lint(source: string): string[] {
  const parsed = parseSync("sample.test.ts", source);
  expect(parsed.errors).toEqual([]);
  const reports: string[] = [];
  const context: Context = {
    report: ({ message }) => {
      reports.push(message);
    },
  };
  const visitors = rule.create(context);
  walkAst(parsed.program, visitors);
  return reports;
}

describe("corbits-builder/test-quality", () => {
  test("no-focused-tests flags test.only, it.only, and describe.only", () => {
    for (const root of ["test", "it", "describe"]) {
      const reports = lint(`
        import { ${root} } from "bun:test";
        ${root}.only("focused", () => {});
      `);
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain("no-focused-tests");
    }
  });

  test("no-disabled-tests flags .skip, .todo, .skipIf, .todoIf and x-prefixed roots", () => {
    const modifierCases = [
      'import { test } from "bun:test"; test.skip("a", () => {});',
      'import { it } from "bun:test"; it.skip("a", () => {});',
      'import { describe } from "bun:test"; describe.skip("a", () => {});',
      'import { test } from "bun:test"; test.todo("a", () => {});',
      'import { it } from "bun:test"; it.todo("a", () => {});',
      'import { test } from "bun:test"; test.skipIf(true)("a", () => {});',
      'import { describe } from "bun:test"; describe.skipIf(true)("a", () => {});',
      'import { test } from "bun:test"; test.todoIf(true)("a", () => {});',
      'import { describe } from "bun:test"; describe.todoIf(true)("a", () => {});',
      'import { xit } from "bun:test"; xit("a", () => {});',
      'import { xtest } from "bun:test"; xtest("a", () => {});',
      'import { xdescribe } from "bun:test"; xdescribe("a", () => {});',
    ];
    for (const snippet of modifierCases) {
      const reports = lint(snippet);
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain("no-disabled-tests");
    }
  });

  test("resolves aliased and namespace bun:test imports and ignores unrelated local identifiers", () => {
    const aliased = lint(`
      import { test as t2, expect as ex } from "bun:test";
      t2.only("focused", () => {
        if (Math.random() > 0.5) {
          ex(1).toBe(1);
        }
      });
    `);
    expect(aliased).toHaveLength(2);
    expect(aliased[0]).toContain("no-focused-tests");
    expect(aliased[1]).toContain("no-conditional-expect");

    const namespaced = lint(`
      import * as bt from "bun:test";
      bt.describe("suite", () => {
        bt.test.skip("skipped", () => {});
        bt.xit("also skipped", () => {});
      });
    `);
    expect(namespaced).toHaveLength(2);
    expect(namespaced[0]).toContain("no-disabled-tests");
    expect(namespaced[1]).toContain("no-disabled-tests");

    const localVar = lint(`
      import { test, expect } from "bun:test";
      test("uses local iterator named it", () => {
        const it = { skip: (n: number) => n };
        expect(it.skip(2)).toBe(2);
      });
    `);
    expect(localVar).toEqual([]);
  });

  test("no-conditional-expect flags expect() inside if, ternary, switch, logical &&/||, and catch", () => {
    const cases = [
      "if (flag) { expect(value).toBe(1); }",
      "const x = flag ? expect(value).toBe(1) : null;",
      "switch (flag) { case 1: expect(value).toBe(1); break; }",
      "flag && expect(value).toBe(1);",
      "flag || expect(value).toBe(1);",
      "try { run(); } catch { expect(value).toBe(1); }",
    ];
    for (const body of cases) {
      const reports = lint(`
        import { expect, test } from "bun:test";
        test("cond", () => {
          ${body}
        });
      `);
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain("no-conditional-expect");
    }
  });

  test("no-conditional-expect allows unconditional expect(), ?? operator, and expects inside callbacks guarded by outer if", () => {
    const reports = lint(`
      import { describe, expect, test } from "bun:test";
      if (process.env.LIVE) {
        describe("live suite", () => {
          test("runs live", () => {
            expect(value ?? 0).toBe(0);
            expect(flag ? 1 : 2).toBe(1);
          });
        });
      }
    `);
    expect(reports).toEqual([]);
  });

  test("no-identical-title flags duplicates in same scope and isolates curried describe.each / describe.if scopes", () => {
    const dupTests = lint(`
      import { it, test } from "bun:test";
      test("handles empty input", () => {});
      it("handles empty input", () => {});
    `);
    expect(dupTests).toHaveLength(1);
    expect(dupTests[0]).toContain("no-identical-title");

    const dupDescribes = lint(`
      import { describe } from "bun:test";
      describe("suite A", () => {});
      describe("suite A", () => {});
    `);
    expect(dupDescribes).toHaveLength(1);
    expect(dupDescribes[0]).toContain("no-identical-title");

    const curriedClean = lint(`
      import { describe, test } from "bun:test";
      describe.each([1, 2])("suite A", () => {
        test("same title", () => {});
      });
      describe.each([3, 4])("suite B", () => {
        test("same title", () => {});
      });
      describe.if(true)("suite C", () => {
        test("same title", () => {});
      });
    `);
    expect(curriedClean).toEqual([]);

    const curriedDupInside = lint(`
      import { describe, test } from "bun:test";
      describe.each([1, 2])("suite A", () => {
        test("dup", () => {});
        test("dup", () => {});
      });
    `);
    expect(curriedDupInside).toHaveLength(1);
    expect(curriedDupInside[0]).toContain("no-identical-title");
  });
});
