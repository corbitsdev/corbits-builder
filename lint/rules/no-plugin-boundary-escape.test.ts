import { describe, expect, test } from "bun:test";
import type { Context, Node } from "../rule.ts";
import rule from "./no-plugin-boundary-escape.ts";

const HOST_MESSAGE =
  "A plugin reaches the host only through @corbits-builder/plugin, never the hub's or the plugin host's own modules.";
const OTHER_PLUGIN_MESSAGE =
  "A plugin never imports another plugin; what plugins share belongs in @corbits-builder/plugin, @corbits-builder/plugin-ui, @corbits-builder/schemas, @corbits-builder/app-checks, @corbits-builder/publish-contract or @corbits-builder/ssh-publish.";
const ESCAPE_MESSAGE =
  "A plugin imports only its own files; a relative path never leaves its folder.";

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
        "../../../../apps/hub/src/app.ts",
        "/repo/plugins/coder/src/actions/run.ts",
      ),
    ).toEqual([ESCAPE_MESSAGE]);
  });

  test("flags importing hub or plugin-host packages and subpaths", () => {
    expect(check("@corbits-builder/hub")).toEqual([HOST_MESSAGE]);
    expect(check("@corbits-builder/hub/src/app")).toEqual([HOST_MESSAGE]);
    expect(check("@corbits-builder/plugin-host")).toEqual([HOST_MESSAGE]);
    expect(check("@corbits-builder/plugin-host/registry")).toEqual([
      HOST_MESSAGE,
    ]);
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
      "@corbits-builder/app-checks",
      "@corbits-builder/publish-contract",
      "@corbits-builder/ssh-publish",
      "@intx/agent",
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
