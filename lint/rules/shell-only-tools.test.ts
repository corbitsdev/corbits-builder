import { describe, expect, test } from "bun:test";
import rule from "./shell-only-tools.ts";

const runRule = (filename: string, calleeName: string) => {
  const reports: string[] = [];
  const visitor = rule.create({
    filename,
    cwd: "/repo",
    report: ({ message }) => reports.push(message),
  });
  visitor.CallExpression?.({
    type: "CallExpression",
    callee: { type: "Identifier", name: calleeName },
  });
  return reports;
};

const runImportRule = (
  filename: string,
  imported: string,
  local = imported,
  source = "@corbits-experimental/core-adapter-kit",
) => {
  const reports: string[] = [];
  const visitor = rule.create({
    filename,
    cwd: "/repo",
    report: ({ message }) => reports.push(message),
  });
  visitor.ImportDeclaration?.({
    source: { value: source },
    specifiers: [
      {
        type: "ImportSpecifier",
        imported: { type: "Identifier", name: imported },
        local: { type: "Identifier", name: local },
      },
    ],
  } as never);
  return reports;
};

const runMemberRule = (
  filename: string,
  propertyName: string,
  computed = false,
) => {
  const reports: string[] = [];
  const visitor = rule.create({
    filename,
    cwd: "/repo",
    report: ({ message }) => reports.push(message),
  });
  visitor.CallExpression?.({
    type: "CallExpression",
    callee: {
      type: "MemberExpression",
      computed,
      property: computed
        ? { type: "Literal", value: propertyName }
        : { type: "Identifier", name: propertyName },
    },
  });
  return reports;
};

describe("corbits-builder/shell-only-tools", () => {
  test("rejects defineTool and createToolsFromHandlers in server and plugin code", () => {
    expect(
      runRule("/repo/apps/server/src/coordinator/commands.ts", "defineTool"),
    ).toHaveLength(1);
    expect(
      runRule("/repo/plugins/coder/src/start.ts", "createToolsFromHandlers"),
    ).toHaveLength(1);
  });

  test("rejects member-expression calls like kit.defineTool() and kit.createToolsFromHandlers()", () => {
    expect(
      runMemberRule(
        "/repo/apps/server/src/coordinator/commands.ts",
        "defineTool",
      ),
    ).toHaveLength(1);
    expect(
      runMemberRule(
        "/repo/plugins/coder/src/start.ts",
        "createToolsFromHandlers",
      ),
    ).toHaveLength(1);
    expect(
      runMemberRule("/repo/plugins/coder/src/start.ts", "defineTool", true),
    ).toHaveLength(1);
    expect(
      runMemberRule(
        "/repo/apps/server/src/coordinator/commands.ts",
        "createAgent",
      ),
    ).toHaveLength(0);
    expect(
      runMemberRule("/repo/packages/ai/src/agent.ts", "defineTool"),
    ).toHaveLength(0);
    expect(
      runMemberRule(
        "/repo/apps/server/src/core/core-runtime.test.ts",
        "defineTool",
      ),
    ).toHaveLength(0);
  });

  test("rejects importing defineTool or createToolsFromHandlers, including aliased imports", () => {
    expect(
      runImportRule(
        "/repo/apps/server/src/coordinator/commands.ts",
        "defineTool",
      ),
    ).toHaveLength(1);
    expect(
      runImportRule(
        "/repo/apps/server/src/coordinator/commands.ts",
        "defineTool",
        "dt",
      ),
    ).toHaveLength(1);
    expect(
      runImportRule(
        "/repo/plugins/coder/src/start.ts",
        "createToolsFromHandlers",
        "mkTools",
      ),
    ).toHaveLength(1);
    expect(
      runImportRule(
        "/repo/apps/server/src/coordinator/commands.ts",
        "createAgent",
      ),
    ).toHaveLength(0);
  });

  test("rejects importing tool from Corbits Core only", () => {
    const from = (source: string) =>
      runImportRule(
        "/repo/apps/server/src/core/runtime.ts",
        "tool",
        "t",
        source,
      );
    expect(from("@corbits-experimental/core")).toHaveLength(1);
    expect(from("../tools.ts")).toHaveLength(0);
  });

  test("rejects tool() called through a namespace of Corbits Core only", () => {
    const calling = (source: string, property: string) => {
      const reports: string[] = [];
      const visitor = rule.create({
        filename: "/repo/apps/server/src/core/runtime.ts",
        cwd: "/repo",
        report: ({ message }) => reports.push(message),
      });
      visitor.ImportDeclaration?.({
        source: { value: source },
        specifiers: [
          {
            type: "ImportNamespaceSpecifier",
            local: { type: "Identifier", name: "core" },
          },
        ],
      } as never);
      visitor.CallExpression?.({
        type: "CallExpression",
        callee: {
          type: "MemberExpression",
          computed: false,
          object: { type: "Identifier", name: "core" },
          property: { type: "Identifier", name: property },
        },
      });
      return reports;
    };
    expect(calling("@corbits-experimental/core", "tool")).toHaveLength(1);
    expect(calling("@corbits-experimental/core", "agent")).toEqual([]);
    expect(calling("../tools.ts", "tool")).toEqual([]);
  });

  test("allows packages/ai/src/agent.ts and test files", () => {
    expect(
      runRule("/repo/packages/ai/src/agent.ts", "defineTool"),
    ).toHaveLength(0);
    expect(
      runRule("/repo/apps/server/src/core/core-runtime.test.ts", "defineTool"),
    ).toHaveLength(0);
    expect(
      runRule("/repo/test/e2e/core-durability.e2e.test.ts", "defineTool"),
    ).toHaveLength(0);
    expect(
      runImportRule("/repo/packages/ai/src/agent.ts", "defineTool", "dt"),
    ).toHaveLength(0);
    expect(
      runImportRule(
        "/repo/apps/server/src/core/core-runtime.test.ts",
        "createToolsFromHandlers",
      ),
    ).toHaveLength(0);
  });
});
