import { describe, expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./no-host-capability-probe.ts";

const MESSAGE =
  "Read host capabilities through screen-question.tsx rather than probing *.host.includes(...) directly.";

const check = (node: Node) => {
  const reports: string[] = [];
  const context: Context = {
    report: ({ message }) => {
      reports.push(message);
    },
  };
  rule.create(context).CallExpression?.(node);
  return reports;
};

describe("corbits-builder/no-host-capability-probe", () => {
  test("flags *.host.includes(...) and *.host?.includes(...)", () => {
    const direct: Node = {
      callee: {
        type: "MemberExpression",
        object: {
          type: "MemberExpression",
          object: { type: "Identifier", name: "action" },
          property: { name: "host" },
        },
        property: { name: "includes" },
      },
    };
    expect(check(direct)).toEqual([MESSAGE]);

    const optionalChain: Node = {
      callee: {
        type: "MemberExpression",
        object: {
          type: "ChainExpression",
          expression: {
            type: "MemberExpression",
            object: { type: "Identifier", name: "action" },
            property: { name: "host" },
          },
        },
        property: { name: "includes" },
      },
    };
    expect(check(optionalChain)).toEqual([MESSAGE]);
  });

  test("allows unrelated .includes(...) calls", () => {
    const otherProp: Node = {
      callee: {
        type: "MemberExpression",
        object: {
          type: "MemberExpression",
          object: { type: "Identifier", name: "action" },
          property: { name: "reads" },
        },
        property: { name: "includes" },
      },
    };
    expect(check(otherProp)).toEqual([]);

    const bareHost: Node = {
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "host" },
        property: { name: "includes" },
      },
    };
    expect(check(bareHost)).toEqual([]);
  });
});
