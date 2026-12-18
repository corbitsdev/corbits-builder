import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Context, Node } from "../rule.ts";
import rule, { messageFor } from "./no-room-variables.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

const run = (visit: string, node: Node, filename = "/repo/view.tsx") => {
  const reports: string[] = [];
  const context: Context = {
    filename,
    cwd: "/",
    report: ({ message }) => reports.push(message),
  };
  rule.create(context)[visit]?.(node);
  return reports;
};

const importing = (css: string) => {
  const root = mkdtempSync(path.join(tmpdir(), "no-room-variables-"));
  roots.push(root);
  writeFileSync(path.join(root, "view.module.css"), css);
  return run(
    "ImportDeclaration",
    { source: { type: "Literal", value: "./view.module.css" } },
    path.join(root, "view.tsx"),
  );
};

describe("corbits-builder/no-room-variables", () => {
  test("flags a style sheet a view imports that reads the room's measures", () => {
    expect(importing(".stage { margin-bottom: var(--box-height); }")).toEqual([
      messageFor("--box-height"),
    ]);
    expect(importing(".dock { top: var(--room-top-clearance, 0px); }")).toEqual(
      [messageFor("--room-top-clearance")],
    );
  });

  test("passes a style sheet that lays out with its own and the theme's tokens", () => {
    expect(importing(".stage { padding: var(--space-6); }")).toEqual([]);
  });

  test("flags the room's measures named in code, as an inline style would", () => {
    expect(run("Literal", { value: "--dock-height" } as Node)).toEqual([
      messageFor("--dock-height"),
    ]);
    expect(
      run("TemplateElement", {
        value: { cooked: "calc(var(--box-height) + 1rem)" },
      } as Node),
    ).toEqual([messageFor("--box-height")]);
  });
});
