import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Context } from "../rule.ts";
import rule from "./require-view-story.ts";

const tempRoots: string[] = [];

const createPage = (files: Record<string, string>) => {
  const dir = mkdtempSync(path.join(tmpdir(), "require-view-story-test-"));
  tempRoots.push(dir);
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), source);
  }
  return dir;
};

const runRule = (filename: string) => {
  const reports: string[] = [];
  const context: Context = {
    filename,
    report: ({ message }) => {
      reports.push(message);
    },
  };
  rule.create(context)["Program"]?.({});
  return reports;
};

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("corbits-builder/require-view-story", () => {
  test("allows a view with a sibling story", () => {
    const dir = createPage({ "page.view.tsx": "", "page.stories.tsx": "" });
    expect(runRule(path.join(dir, "page.view.tsx"))).toEqual([]);
  });

  test("reports a view without a story", () => {
    const dir = createPage({ "page.view.tsx": "" });
    expect(runRule(path.join(dir, "page.view.tsx"))).toEqual([
      "page.view.tsx needs a sibling page.stories.tsx, or must be rendered by a sibling view that has one.",
    ]);
  });

  test("allows a sub-view that a sibling view imports", () => {
    const dir = createPage({
      "page.view.tsx": 'import { Picker } from "./picker.view.tsx";',
      "page.stories.tsx": "",
      "picker.view.tsx": "",
    });
    expect(runRule(path.join(dir, "picker.view.tsx"))).toEqual([]);
  });

  test("does not count a view importing itself or a similarly named view", () => {
    const dir = createPage({
      "picker.view.tsx": 'import "./picker.view.tsx";',
      "other.view.tsx": 'import { X } from "./picker.view-parts.tsx";',
    });
    expect(runRule(path.join(dir, "picker.view.tsx"))).toHaveLength(1);
  });

  test("ignores type-only and commented-out imports from sibling views", () => {
    const dir = createPage({
      "page.view.tsx": [
        'import type { PickerProps } from "./picker.view.tsx";',
        'import { type OtherProps } from "./picker.view";',
        '// import { Picker } from "./picker.view.tsx";',
        '/* import Picker from "./picker.view"; */',
      ].join("\n"),
      "page.stories.tsx": "",
      "picker.view.tsx": "",
    });
    expect(runRule(path.join(dir, "picker.view.tsx"))).toHaveLength(1);
  });

  test("allows mixed type and value imports from a sibling view", () => {
    const dir = createPage({
      "page.view.tsx":
        'import { type PickerProps, Picker } from "./picker.view.tsx";',
      "page.stories.tsx": "",
      "picker.view.tsx": "",
    });
    expect(runRule(path.join(dir, "picker.view.tsx"))).toEqual([]);
  });

  test("ignores files that are not views", () => {
    const dir = createPage({ "page.tsx": "" });
    expect(runRule(path.join(dir, "page.tsx"))).toEqual([]);
  });
});
