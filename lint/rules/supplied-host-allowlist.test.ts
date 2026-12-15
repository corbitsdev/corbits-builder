import { describe, expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./supplied-host-allowlist.ts";

const check = (values: string[], id = "SUPPLIED") => {
  const reports: string[] = [];
  const context: Context = {
    report: ({ message }) => {
      reports.push(message);
    },
  };
  const node: Node = {
    id: { type: "Identifier", name: id },
    init: {
      type: "NewExpression",
      callee: { type: "Identifier", name: "Set" },
      arguments: [
        {
          type: "ArrayExpression",
          elements: values.map((value) => ({ type: "Literal", value })),
        },
      ],
    },
  };
  rule.create(context).VariableDeclarator?.(node);
  return reports;
};

describe("corbits-builder/supplied-host-allowlist", () => {
  test("allows the allowlisted SUPPLIED host capabilities", () => {
    expect(
      check([
        "design",
        "mockupFrame",
        "commentCard",
        "earlierAnswer",
        "documents",
        "designConcepts",
        "credentials",
      ]),
    ).toEqual([]);
  });

  test("flags any unallowlisted literal added to SUPPLIED", () => {
    const reports = check(["design", "stakeholderApprovals"]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain("stakeholderApprovals");
  });

  test("ignores other Set declarations", () => {
    expect(check(["anything"], "OTHER")).toEqual([]);
  });
});
