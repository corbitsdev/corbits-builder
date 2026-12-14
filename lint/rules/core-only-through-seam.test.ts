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

test("a hub feature may not import Corbits Core", () => {
  expect(
    reports("apps/hub/src/projects/access.ts", "@corbits-experimental/core"),
  ).toBe(1);
  expect(
    reports(
      "apps/hub/src/projects/access.ts",
      "@corbits-experimental/core-protocol/types",
    ),
  ).toBe(1);
  expect(
    reports(
      "plugins/coder/src/tools.ts",
      "../../node_modules/@corbits-experimental/core-hub/src/index.ts",
    ),
  ).toBe(1);
});

test("the seam packages import Corbits Core", () => {
  expect(
    reports("packages/run-control/src/node.ts", "@corbits-experimental/core"),
  ).toBe(0);
  expect(
    reports(
      "packages/workspace-tools/src/posix.ts",
      "@corbits-experimental/core-adapter-tools-posix",
    ),
  ).toBe(0);
});

test("a package that only shares a seam package's name is not the seam", () => {
  expect(
    reports(
      "plugins/coder/packages/run-control/x.ts",
      "@corbits-experimental/core",
    ),
  ).toBe(1);
});
