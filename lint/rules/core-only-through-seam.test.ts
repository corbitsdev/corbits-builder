import { expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./core-only-through-seam.ts";

const reports = (file: string, specifier: string) => {
  const messages: string[] = [];
  const context: Context = {
    filename: `/repo/${file}`,
    cwd: "/repo",
    report: ({ message }) => {
      messages.push(message);
    },
  };
  const node: Node = { source: { type: "Literal", value: specifier } };
  rule.create(context).ImportDeclaration?.(node);
  return messages.length;
};

test("a server feature or plugin may not import Corbits Core", () => {
  expect(
    reports("apps/server/src/projects/access.ts", "@corbits-experimental/core"),
  ).toBe(1);
  expect(
    reports(
      "apps/server/src/projects/access.ts",
      "@corbits-experimental/core-protocol/types",
    ),
  ).toBe(1);
  expect(
    reports(
      "plugins/coder/src/tools.ts",
      "../../node_modules/@corbits-experimental/core-local/src/index.ts",
    ),
  ).toBe(1);
});

test("the seam and tests import Corbits Core", () => {
  expect(
    reports("packages/ai/src/agent.ts", "@corbits-experimental/core"),
  ).toBe(0);
  expect(
    reports(
      "packages/isolation/src/core-isolation.ts",
      "@corbits-experimental/core-protocol",
    ),
  ).toBe(0);
  expect(
    reports(
      "apps/server/src/core/runtime.ts",
      "@corbits-experimental/core-local",
    ),
  ).toBe(0);
  expect(
    reports(
      "test/e2e/core-durability.e2e.test.ts",
      "@corbits-experimental/core",
    ),
  ).toBe(0);
  expect(
    reports(
      "apps/server/src/projects/projects.test.ts",
      "@corbits-experimental/core-protocol",
    ),
  ).toBe(0);
});

test("a package that only shares a seam folder's name is not the seam", () => {
  expect(
    reports("plugins/coder/packages/ai/x.ts", "@corbits-experimental/core"),
  ).toBe(1);
});
