import { describe, expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule, {
  ESCAPE_MESSAGE,
  HOST_MESSAGE,
  OTHER_PLUGIN_MESSAGE,
} from "./no-plugin-boundary-escape.ts";

const check = (
  specifier: string,
  filename = "/repo/plugins/coder/src/actions/run.ts",
  kind:
    | "ImportDeclaration"
    | "ExportNamedDeclaration"
    | "ExportAllDeclaration"
    | "ImportExpression" = "ImportDeclaration",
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

describe("corbits-builder/no-plugin-boundary-escape", () => {
  test("allows valid intra-plugin relative imports at any depth", () => {
    expect(check("./helper.ts", "/repo/plugins/coder/index.ts")).toEqual([]);
    expect(check("../utils.ts", "/repo/plugins/coder/src/run.ts")).toEqual([]);
    expect(
      check("../../index.ts", "/repo/plugins/coder/src/actions/run.ts"),
    ).toEqual([]);
    expect(
      check(
        "../../../../../shared.ts",
        "/repo/plugins/coder/a/b/c/d/e/deep.ts",
      ),
    ).toEqual([]);
  });

  test("flags relative imports that climb out of plugins/<name>/ at any depth", () => {
    expect(check("../writer/index.ts", "/repo/plugins/coder/index.ts")).toEqual(
      [ESCAPE_MESSAGE],
    );
    expect(check("..", "/repo/plugins/coder/index.ts")).toEqual([
      ESCAPE_MESSAGE,
    ]);
    expect(
      check("../../writer/src/a.ts", "/repo/plugins/coder/src/run.ts"),
    ).toEqual([ESCAPE_MESSAGE]);
    expect(
      check(
        "./../../../writer/src/a.ts",
        "/repo/plugins/coder/src/actions/run.ts",
      ),
    ).toEqual([ESCAPE_MESSAGE]);
    expect(
      check(
        "../../../../../../writer/index.ts",
        "/repo/plugins/coder/a/b/c/d/e/deep.ts",
      ),
    ).toEqual([ESCAPE_MESSAGE]);
    expect(
      check(
        "../../../../apps/server/src/app.ts",
        "/repo/plugins/coder/src/actions/run.ts",
      ),
    ).toEqual([ESCAPE_MESSAGE]);
  });

  test("flags importing server or runtime adapter packages and subpaths", () => {
    expect(check("@corbits-builder/server-app")).toEqual([HOST_MESSAGE]);
    expect(check("@corbits-builder/server-app/src/app")).toEqual([
      HOST_MESSAGE,
    ]);
    expect(check("@corbits-builder/ai")).toEqual([HOST_MESSAGE]);
    expect(check("@corbits-builder/isolation/target")).toEqual([HOST_MESSAGE]);
  });

  test("flags importing another plugin or unapproved @corbits-builder/* package", () => {
    expect(check("@plugins/writer")).toEqual([OTHER_PLUGIN_MESSAGE]);
    expect(check("@plugins/writer/src/index.ts")).toEqual([
      OTHER_PLUGIN_MESSAGE,
    ]);
    expect(check("@corbits-builder/writer")).toEqual([OTHER_PLUGIN_MESSAGE]);
    expect(check("@corbits-builder/writer/actions")).toEqual([
      OTHER_PLUGIN_MESSAGE,
    ]);
    expect(check("@corbits-builder/client")).toEqual([OTHER_PLUGIN_MESSAGE]);
  });

  test("allows approved @corbits-builder/* shared packages and external packages", () => {
    for (const pkg of [
      "@corbits-builder/plugin",
      "@corbits-builder/plugin/types",
      "@corbits-builder/plugin-ui",
      "@corbits-builder/plugin-ui/button",
      "@corbits-builder/schemas",
      "@corbits-builder/schemas/plan",
      "@corbits-builder/plan",
      "@corbits-builder/publish-contract",
      "@corbits-builder/zip",
      "arktype",
      "node:path",
    ]) {
      expect(check(pkg)).toEqual([]);
    }
  });

  test("checks re-exports and dynamic imports", () => {
    for (const kind of [
      "ExportNamedDeclaration",
      "ExportAllDeclaration",
      "ImportExpression",
    ] as const) {
      expect(
        check(
          "../../../writer/index.ts",
          "/repo/plugins/coder/src/a/b.ts",
          kind,
        ),
      ).toEqual([ESCAPE_MESSAGE]);
    }
  });
});
