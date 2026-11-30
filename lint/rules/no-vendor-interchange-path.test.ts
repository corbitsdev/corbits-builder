import { describe, expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./no-vendor-interchange-path.ts";

const check = (
  specifier: string,
  kind:
    | "ImportDeclaration"
    | "ExportNamedDeclaration"
    | "ExportAllDeclaration"
    | "ImportExpression" = "ImportDeclaration",
  filename = "/repo/apps/hub/src/app.ts",
) => {
  const reports: string[] = [];
  const context: Context = {
    filename,
    cwd: "/repo",
    report: ({ message }) => {
      reports.push(message);
    },
  };
  const visitors = rule.create(context);
  const node: Node = { source: { type: "Literal", value: specifier } };
  visitors[kind]?.(node);
  return reports;
};

describe("corbits-builder/no-vendor-interchange-path", () => {
  test("flags vendor/interchange/packages and apps imports from hub, web, and plugins", () => {
    for (const filename of [
      "/repo/apps/hub/src/app.ts",
      "/repo/apps/web/src/pages/home.view.tsx",
      "/repo/apps/web/src/pages/home.model.ts",
      "/repo/plugins/coder/src/index.ts",
    ]) {
      expect(
        check(
          "../../../vendor/interchange/packages/agent/src/index.ts",
          "ImportDeclaration",
          filename,
        ),
      ).toEqual([
        "Import vendored Interchange through @intx/* packages, never by path.",
      ]);
      expect(
        check(
          "../../../vendor/interchange/apps/sidecar/src/index.ts",
          "ImportDeclaration",
          filename,
        ),
      ).toEqual([
        "Import vendored Interchange through @intx/* packages, never by path.",
      ]);
    }
  });

  test("flags re-exports and dynamic imports", () => {
    for (const kind of [
      "ExportNamedDeclaration",
      "ExportAllDeclaration",
      "ImportExpression",
    ] as const) {
      expect(check("../../vendor/interchange/packages/types", kind)).toEqual([
        "Import vendored Interchange through @intx/* packages, never by path.",
      ]);
    }
  });

  test("allows @intx/* packages and regular imports", () => {
    expect(check("@intx/agent")).toEqual([]);
    expect(check("@intx/workflow")).toEqual([]);
    expect(check("./vendor/interchange/README.md")).toEqual([]);
    expect(check("./local-helper.ts")).toEqual([]);
  });
});
