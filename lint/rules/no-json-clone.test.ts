import { expect, test } from "bun:test";
import type { Context, Node, Operand } from "../rule.ts";
import rule from "./no-json-clone.ts";

const member = (
  object: string,
  property: string,
  computed = false,
): Operand => ({
  type: "MemberExpression",
  object: { type: "Identifier", name: object },
  property: computed ? { value: property } : { name: property },
  computed,
});

const call = (callee: Operand, args: Operand[]): Operand => ({
  type: "CallExpression",
  callee,
  arguments: args,
});

const reports = (node: Node) => {
  const messages: string[] = [];
  const context: Context = {
    filename: "/repo/apps/server/src/example.ts",
    cwd: "/repo",
    report: ({ message }) => {
      messages.push(message);
    },
  };
  rule.create(context).CallExpression?.(node);
  return messages.length;
};

test("reports JSON.parse(JSON.stringify(x)) and computed equivalents", () => {
  const x: Operand = { type: "Identifier", name: "x" };
  expect(
    reports(
      call(member("JSON", "parse"), [call(member("JSON", "stringify"), [x])]),
    ),
  ).toBe(1);
  expect(
    reports(
      call(member("JSON", "parse", true), [
        call(member("JSON", "stringify", true), [x]),
      ]),
    ),
  ).toBe(1);
});

test("allows normal JSON.parse and calls with reviver or replacer", () => {
  const x: Operand = { type: "Identifier", name: "x" };
  const fn: Operand = { type: "Identifier", name: "fn" };
  expect(reports(call(member("JSON", "parse"), [x]))).toBe(0);
  expect(
    reports(
      call(member("JSON", "parse"), [
        call(member("JSON", "stringify"), [x, fn]),
      ]),
    ),
  ).toBe(0);
  expect(
    reports(
      call(member("JSON", "parse"), [
        call(member("JSON", "stringify"), [x]),
        fn,
      ]),
    ),
  ).toBe(0);
});
