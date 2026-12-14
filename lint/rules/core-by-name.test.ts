import { expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./core-by-name.ts";

const reports = (specifier: string) => {
  const messages: string[] = [];
  const context: Context = {
    filename: "/repo/packages/run-control/src/node.ts",
    cwd: "/repo",
    report: ({ message }) => {
      messages.push(message);
    },
  };
  const node: Node = { source: { type: "Literal", value: specifier } };
  rule.create(context).ImportDeclaration?.(node);
  return messages.length;
};

test("Core is imported by its package name, never by its path in node_modules", () => {
  expect(
    reports(
      "../../../node_modules/@corbits-experimental/core-hub/src/index.ts",
    ),
  ).toBe(1);
  expect(reports("@corbits-experimental/core-hub")).toBe(0);
});
