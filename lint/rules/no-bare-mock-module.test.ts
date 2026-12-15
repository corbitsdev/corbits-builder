import { expect, test } from "bun:test";
import type { Context, Node, Operand } from "../rule.ts";
import rule from "./no-bare-mock-module.ts";

const reports = (callee: Operand) => {
  const messages: string[] = [];
  const context: Context = {
    filename: "/repo/apps/server/src/example.test.ts",
    cwd: "/repo",
    report: ({ message }) => {
      messages.push(message);
    },
  };
  const node: Node = { callee };
  rule.create(context).CallExpression?.(node);
  return messages.length;
};

test("reports bare mock.module() and computed mock['module']()", () => {
  expect(
    reports({
      type: "MemberExpression",
      object: { type: "Identifier", name: "mock" },
      property: { name: "module" },
      computed: false,
    }),
  ).toBe(1);
  expect(
    reports({
      type: "MemberExpression",
      object: { type: "Identifier", name: "mock" },
      property: { value: "module" },
      computed: true,
    }),
  ).toBe(1);
});

test("allows other mock helpers and non-mock module calls", () => {
  expect(
    reports({
      type: "MemberExpression",
      object: { type: "Identifier", name: "mock" },
      property: { name: "restore" },
      computed: false,
    }),
  ).toBe(0);
  expect(
    reports({
      type: "MemberExpression",
      object: { type: "Identifier", name: "other" },
      property: { name: "module" },
      computed: false,
    }),
  ).toBe(0);
});
