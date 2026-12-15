import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Context } from "../rule.ts";
import rule from "./plugin-structure.ts";

const tempRoots: string[] = [];

const createPluginFixture = (
  name: string,
  files: readonly string[],
  dirs: readonly string[] = [],
) => {
  const root = mkdtempSync(path.join(tmpdir(), "plugin-structure-test-"));
  tempRoots.push(root);
  const pluginDir = path.join(root, "plugins", name);
  mkdirSync(pluginDir, { recursive: true });
  for (const dir of dirs) {
    mkdirSync(path.join(pluginDir, dir), { recursive: true });
  }
  for (const file of files) {
    const full = path.join(pluginDir, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, "");
  }
  return { root, pluginFile: path.join(pluginDir, "plugin.ts") };
};

const runRule = (filename: string, cwd?: string) => {
  const reports: string[] = [];
  const context: Context = {
    filename,
    cwd,
    report: ({ message }) => {
      reports.push(message);
    },
  };
  const visitors = rule.create(context);
  visitors["Program"]?.({});
  return reports;
};

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("corbits-builder/plugin-structure", () => {
  test("allows a minimal plugin with package.json and plugin.ts", () => {
    const { root, pluginFile } = createPluginFixture("minimal", [
      "package.json",
      "plugin.ts",
    ]);
    expect(runRule(pluginFile, root)).toEqual([]);
  });

  test("allows all permitted top-level entries", () => {
    const { root, pluginFile } = createPluginFixture(
      "full",
      ["package.json", "plugin.ts", "README.md", "prompt.md"],
      ["skills", "assets", "src", "node_modules"],
    );
    expect(runRule(pluginFile, root)).toEqual([]);
  });

  test("ignores dotfiles at plugin root", () => {
    const { root, pluginFile } = createPluginFixture("macos", [
      "package.json",
      "plugin.ts",
      ".DS_Store",
    ]);
    expect(runRule(pluginFile, root)).toEqual([]);
  });

  test("reports missing package.json", () => {
    const { root, pluginFile } = createPluginFixture("no-pkg", ["plugin.ts"]);
    const reports = runRule(pluginFile, root);
    expect(reports).toEqual([
      "plugins/no-pkg is missing required package.json.",
    ]);
  });

  test("rejects stray files and folders at plugin root", () => {
    const stray = [
      "NOTES.md",
      "scripts",
      "starter",
      "starters",
      "themes",
      "tokens",
    ];
    const { root, pluginFile } = createPluginFixture(
      "messy",
      ["package.json", "plugin.ts", "NOTES.md"],
      ["scripts", "starter", "starters", "themes", "tokens"],
    );
    const reports = runRule(pluginFile, root);
    expect(reports).toHaveLength(stray.length);
    for (const entry of stray) {
      expect(
        reports.some((report) => report.startsWith(`plugins/messy/${entry} `)),
      ).toBe(true);
    }
  });

  test("ignores files other than plugins/<name>/plugin.ts", () => {
    const { root } = createPluginFixture("ignored", [
      "plugin.ts",
      "README.md",
      "src/index.ts",
    ]);
    expect(
      runRule(path.join(root, "plugins/ignored/src/index.ts"), root),
    ).toEqual([]);
    expect(runRule(path.join(root, "apps/server/src/main.ts"), root)).toEqual(
      [],
    );
  });
});
