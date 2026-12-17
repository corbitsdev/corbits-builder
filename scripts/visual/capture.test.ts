import { test, expect } from "bun:test";
import {
  annotateRemoved,
  isIgnoredConsoleError,
  runWarnings,
  themeOutcome,
} from "./capture.ts";
import type { Pair } from "./report.ts";

test("only the sandboxed srcdoc script-blocked error is ignored", () => {
  expect(
    isIgnoredConsoleError(
      "Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(true);
  expect(
    isIgnoredConsoleError(
      "Blocked script execution in 'https://example.com/' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(false);
  expect(isIgnoredConsoleError("Uncaught TypeError: x is not a function")).toBe(
    false,
  );
  expect(
    isIgnoredConsoleError(
      "Failed to load resource: Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(false);
});

test("a dark-pinned story skips its light variant; other mismatches fail", () => {
  expect(themeOutcome("light", false)).toBe("match");
  expect(themeOutcome("dark", true)).toBe("match");
  expect(themeOutcome("light", true)).toBe("pinned-dark");
  expect(themeOutcome("dark", false)).toBe("mismatch");
});

const story = "apps/web/src/pages/model-setup.stories.tsx";
const component = "apps/web/src/pages/model-setup.tsx";
const removedPair = (id: string, source?: string): Pair => ({
  id,
  variant: "desktop-light",
  status: "removed",
  before: `before/${source ?? id}-desktop-light.png`,
  after: null,
  diff: null,
  pixels: 0,
  ...(source ? { source } : {}),
});
const index = {
  v: 5,
  entries: {
    "pages-model-setup--default": {
      id: "pages-model-setup--default",
      type: "story",
      importPath: "./src/pages/model-setup.stories.tsx",
    },
  },
};

test("a removed pair is classified by the story it was captured under", async () => {
  const pairs = [
    removedPair("scene--aliased", "pages-model-setup--default"),
    removedPair("pages-model-setup--default"),
    removedPair("not-in-the-index--default"),
    {
      ...removedPair("kept"),
      status: "unchanged" as const,
      after: "after/kept.png",
    },
  ];
  await annotateRemoved(pairs, index, async () => ({
    renames: new Map(),
    baseFiles: new Set([story, component]),
    headFiles: new Set([component]),
    readBase: async () =>
      `import { ModelSetup } from "./model-setup";\nexport default {};`,
  }));
  expect(pairs[0]).toMatchObject({ screen: "present", screenAt: component });
  expect(pairs[1]).toMatchObject({ screen: "present", screenAt: component });
  expect(pairs[2]?.screen).toBe("unknown");
  expect(pairs[3]?.screen).toBeUndefined();
});

test("when the repository cannot answer, every removed pair is unknown", async () => {
  const pairs = [removedPair("pages-model-setup--default")];
  await annotateRemoved(pairs, index, async () => {
    throw new Error("no history");
  });
  expect(pairs[0]?.screen).toBe("unknown");
  expect(pairs[0]?.screenAt).toBeUndefined();
});

test("a working-tree run warns that it includes uncommitted changes, a commit run does not", () => {
  expect(runWarnings(false)).toEqual([]);
  expect(runWarnings(true)).toHaveLength(1);
  expect(runWarnings(true)[0]).toContain("uncommitted changes");
});
