import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import {
  changeSize,
  REPORT_VERSION,
  inventoryNote,
  compare,
  diffCaption,
  diffLegend,
  html,
  isSingleColour,
  markdown,
  parsePullRequest,
  sceneLabel,
  parseVariants,
  standaloneHtml,
  labelKey,
  coverageLine,
  tagMarkup,
  dropFailed,
  duplicateScenes,
  themePinChanges,
  pairCaptures,
  screenLabel,
  startedLabel,
  type Report,
} from "./report.ts";

function png(red: number, width = 20) {
  const image = new PNG({ width, height: 20 });
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = red;
    image.data[i + 3] = 255;
  }
  return PNG.sync.write(image);
}

test("identical pixels are unchanged and a color change produces highlighted pixels", () => {
  expect(compare(png(0), png(0)).pixels).toBe(0);
  const result = compare(png(0), png(255));
  expect(result.pixels).toBe(400);
  const diff = PNG.sync.read(result.image);
  expect([...diff.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
  expect(compare(png(0), png(0, 30)).pixels).toBeGreaterThan(0);
});

test("a renamed story pairs with its old name and the report says so", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-rename-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    await Bun.write(join(directory, "after.png"), png(0));
    const pairs = await pairCaptures(
      directory,
      [{ id: "old--name", variant: "desktop-light", file: "before.png" }],
      [{ id: "new--name", variant: "desktop-light", file: "after.png" }],
      (story) => (story === "new--name" ? "old--name" : story),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      id: "old--name",
      status: "unchanged",
      renamed: { before: "old--name", after: "new--name" },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a capture folded onto another pair ID by an alias remembers the ID it was taken under", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-source-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    const pairs = await pairCaptures(
      directory,
      [{ id: "old--story", variant: "desktop-light", file: "before.png" }],
      [],
      () => "scene--story",
    );
    expect(pairs[0]).toMatchObject({
      id: "scene--story",
      status: "removed",
      source: "old--story",
    });
    expect(pairs[0]?.renamed).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a moved block is red where it was and green where it is now", () => {
  const scene = (left: number) => {
    const image = new PNG({ width: 40, height: 10 });
    for (let i = 0; i < image.data.length; i += 4) {
      image.data.set([255, 255, 255, 255], i);
    }
    for (let y = 0; y < 10; y++)
      for (let x = left; x < left + 5; x++)
        image.data.set([0, 0, 0, 255], (y * 40 + x) * 4);
    return PNG.sync.write(image);
  };
  const diff = PNG.sync.read(compare(scene(2), scene(30)).image);
  const at = (x: number) => [...diff.data.subarray(x * 4, x * 4 + 3)];
  expect(at(3)).toEqual([255, 0, 0]);
  expect(at(32)).toEqual([0, 190, 0]);
});

test("a pixel with different content in both images is yellow, edges are gray", () => {
  const solid = (value: number) => {
    const image = new PNG({ width: 4, height: 4 });
    for (let i = 0; i < image.data.length; i += 4)
      image.data.set([value, value, value, 255], i);
    image.data.set([255, 255, 255, 255], 0);
    return PNG.sync.write(image);
  };
  const diff = PNG.sync.read(compare(solid(0), solid(60)).image);
  expect([...diff.data.subarray(16, 19)]).toEqual([255, 200, 0]);
});

test("stable IDs pair captures and added/removed stories stay explicit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-report-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    await Bun.write(join(directory, "after.png"), png(255));
    const pairs = await pairCaptures(
      directory,
      [
        { id: "kept", variant: "desktop-light", file: "before.png" },
        { id: "removed", variant: "desktop-light", file: "before.png" },
      ],
      [
        { id: "added", variant: "desktop-light", file: "after.png" },
        { id: "kept", variant: "desktop-light", file: "after.png" },
      ],
    );
    expect(pairs.map((pair) => [pair.id, pair.status])).toEqual([
      ["added", "added"],
      ["kept", "changed"],
      ["removed", "removed"],
    ]);
    expect(
      await Bun.file(join(directory, "diff/kept-desktop-light.png")).exists(),
    ).toBe(true);
    const report: Report = {
      base: "a".repeat(40),
      head: "b".repeat(40),
      seconds: 1,
      browser: "156",
      pairs,
      failures: [],
      warnings: [],
      selection: { reasons: {}, leftOut: [] },
    };
    expect(markdown(report)).toContain(
      "1 changed, 1 story added, 1 story removed",
    );
    expect(html(report)).toContain('src="diff/kept-desktop-light.png"');
    expect(html(report)).toContain(report.base);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("single-colour images are detected", () => {
  expect(isSingleColour(png(0))).toBe(true);
  const image = new PNG({ width: 2, height: 1 });
  image.data.set([0, 0, 0, 255, 1, 0, 0, 255]);
  expect(isSingleColour(PNG.sync.write(image))).toBe(false);
});

test("failures and warnings are listed in both report formats", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [],
    failures: [
      {
        revision: "after",
        id: "broken--story",
        variant: "mobile-dark",
        message: "<b>boom</b>",
      },
    ],
    warnings: ["flat--story / desktop-light (after) is a single colour"],
    selection: { reasons: {}, leftOut: [] },
  };
  expect(markdown(report)).toContain("1 captures failed");
  expect(markdown(report)).toContain("broken--story");
  const page = html(report);
  expect(page).toContain("Failed</strong> broken--story");
  expect(page).toContain("&lt;b&gt;boom&lt;/b&gt;");
  expect(page).toContain("single colour");
});

test("the standalone report embeds every image, with unchanged scenes collapsed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-standalone-"));
  try {
    await Bun.write(join(directory, "b.png"), png(0));
    await Bun.write(join(directory, "a.png"), png(255));
    await Bun.write(join(directory, "d.png"), png(128));
    const pair = (id: string, status: "changed" | "unchanged") => ({
      id,
      variant: "desktop-light",
      status,
      before: "b.png",
      after: "a.png",
      diff: status === "changed" ? "d.png" : null,
      pixels: status === "changed" ? 5 : 0,
    });
    const report: Report = {
      base: "a".repeat(40),
      head: "b".repeat(40),
      seconds: 1,
      browser: "156",
      pairs: [pair("moved", "changed"), pair("same", "unchanged")],
      failures: [],
      warnings: [],
      selection: { reasons: {}, leftOut: [] },
    };
    const page = await standaloneHtml(report, directory);
    expect(page).toContain("data:image/png;base64,");
    expect(page).not.toContain('src="b.png"');
    // Reused pictures are stored once as CSS; only the difference image is inline.
    expect(page.match(/data:image\/png/g)?.length).toBe(3);
    expect(page).not.toContain('<a href="data:');
    expect(page).toContain("<details><summary>same / desktop-light: unchanged");
    expect(page).toContain("No difference");
    expect(html(report)).toContain('src="b.png"');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports say which stories were added for the PR and which were left out", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    selection: {
      reasons: { "a--one": "tagged", "b--two": "changed" },
      leftOut: ["c--three"],
    },
  };
  const text = markdown(report);
  expect(text).toContain(
    "1 stories are included because this PR changed them.",
  );
  expect(text).toContain("1 more affected stories were not captured");
  expect(html(report)).toContain("c--three");
  const none = { ...report, selection: { reasons: {}, leftOut: [] } };
  expect(markdown(none)).toContain("No stories were added for this PR");
});

test("standing scenes are not counted as stories this PR changed, and the story definition is always shown", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    selection: {
      reasons: { "a--one": "changed", "b--two": "changed" },
      leftOut: [],
    },
    scenes: { "a--one": "S-01", "b--two": "H-3F9A2C" },
  };
  expect(markdown(report)).toContain(
    "1 stories are included because this PR changed them.",
  );
  for (const text of [markdown(report), html(report)]) {
    expect(text).toContain("A story is an example file");
    expect(text).toContain(
      "not proof that the screen can or cannot be reached",
    );
    expect(text).not.toContain("still in the app");
  }
});

test("a removed story says what was found about its component file", () => {
  const pair = (
    id: string,
    screen?: "present" | "possible" | "removed" | "unknown",
  ) => ({
    id,
    variant: "desktop-light",
    status: "removed" as const,
    before: `before/${id}-desktop-light.png`,
    after: null,
    diff: null,
    pixels: 0,
    ...(screen ? { screen } : {}),
    ...(screen === "present" || screen === "possible"
      ? { screenAt: "apps/web/src/model-setup.tsx" }
      : {}),
  });
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [
      pair("one", "present"),
      pair("five", "possible"),
      pair("two", "removed"),
      pair("three", "unknown"),
      pair("four"),
    ],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  const text = markdown(report);
  expect(text).toContain(
    "### one / desktop-light: story removed, related component file found",
  );
  expect(text).toContain(
    "### five / desktop-light: story removed, possible match by file name",
  );
  expect(text).toContain(
    "### two / desktop-light: story removed, original component file missing",
  );
  expect(text).toContain(
    "### three / desktop-light: story removed, component status unknown",
  );
  expect(text).toContain("### four / desktop-light: story removed");
  expect(text).toContain(
    "Related component file: `apps/web/src/model-setup.tsx`.",
  );
  expect(text).toContain(
    "Possible match by file name: `apps/web/src/model-setup.tsx`.",
  );
  const summary =
    "Of 4 story removed captures: 1 related component file found, 1 possible match by file name, 1 original component file missing, 1 component status unknown.";
  expect(text).toContain(summary);
  const page = html(report);
  expect(page).toContain(summary);
  expect(page).toContain(
    '<strong class="flag removed">story removed, related component file found</strong>',
  );
  expect(page).toContain("apps/web/src/model-setup.tsx");
  expect(page).toContain(
    "<strong>Light</strong>: 1 story removed, 1 story removed, related component file found, 1 story removed, possible match by file name, 1 story removed, original component file missing, 1 story removed, component status unknown",
  );
  expect(markdown({ ...report, pairs: [pair("four")] })).not.toContain(
    "Of 1 story removed",
  );
});

test("every tag a pair can carry is explained in a key, in the markdown and the page", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  for (const tag of [
    "changed",
    "unchanged",
    "story added",
    "story removed",
    ...Object.values(screenLabel),
  ]) {
    expect(markdown(report)).toContain(`| **${tag}** |`);
    expect(html(report)).toContain(`<td>${tagMarkup(tag, plain)}</td>`);
  }
  expect(Object.values(screenLabel)).toEqual(
    labelKey.map(([tag]) => tag).slice(4),
  );
});

test("variants are picked by name, in the usual order, or all by default", () => {
  expect(parseVariants(undefined)).toHaveLength(4);
  expect(parseVariants("mobile-dark,desktop-light").map((v) => v.name)).toEqual(
    ["desktop-light", "mobile-dark"],
  );
  expect(() => parseVariants("tablet-light")).toThrow("Unknown variant");
});

test("a partial run is labelled in the markdown and html", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
    variants: ["desktop-light"],
  };
  expect(markdown(report)).toContain(
    "Partial run: only desktop-light captured",
  );
  expect(html(report)).toContain("Partial run:");
});

test("story added and story removed pairs show their one image and a note, never an empty cell", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [
      {
        id: "new",
        variant: "desktop-light",
        status: "added",
        before: null,
        after: "after/new.png",
        diff: null,
        pixels: 0,
      },
      {
        id: "gone",
        variant: "desktop-light",
        status: "removed",
        before: "before/gone.png",
        after: null,
        diff: null,
        pixels: 0,
      },
    ],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  const text = markdown(report);
  expect(text).toContain("### new / desktop-light: story added");
  expect(text).toContain("| `<No story before>` | ![After](./after/new.png) |");
  expect(text).toContain("### gone / desktop-light: story removed");
  expect(text).toContain(
    "| ![Before](./before/gone.png) | `<No story after>` |",
  );
  expect(text).not.toContain("—");
  const page = html(report);
  expect(page).toContain(
    'new / desktop-light: <strong class="flag new">story added</strong>',
  );
  expect(page).toContain(
    'gone / desktop-light: <strong class="flag removed">story removed</strong>',
  );
  expect(page).not.toMatch(/<details open[^>]*><summary>[^<]*(new|gone) \//);
  expect(page).toContain("&lt;No story after&gt;");
  expect(page).not.toContain("—");
  expect(page).toContain("&lt;No story before&gt;");
  expect(page.match(/<figure>/g)).toHaveLength(4);
});

test("the pull request is named when there is one and only a GitHub one is accepted", () => {
  const base: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  const pull = parsePullRequest(
    "https://github.com/corbitsdev/corbits-builder/pull/501",
  );
  expect(pull).toEqual({
    number: 501,
    url: "https://github.com/corbitsdev/corbits-builder/pull/501",
  });
  const report = { ...base, ...(pull ? { pull } : {}) };
  expect(markdown(report)).toContain(
    "Pull request: [#501](https://github.com/corbitsdev/corbits-builder/pull/501)",
  );
  expect(html(report)).toContain(
    '<a href="https://github.com/corbitsdev/corbits-builder/pull/501">#501</a>',
  );
  expect(markdown(base)).not.toContain("Pull request");
  expect(html(base)).not.toContain("Pull request");
  expect(parsePullRequest(undefined)).toBeUndefined();
  expect(() => parsePullRequest("https://evil.example/pull/1")).toThrow();
  expect(() => parsePullRequest("https://github.com/a/b/issues/1")).toThrow();
});

test("a scene's ID leads its name in the markdown and the page", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [
      {
        id: "a--one",
        variant: "desktop-light",
        status: "added",
        before: null,
        after: "after/a.png",
        diff: null,
        pixels: 0,
      },
      {
        id: "b--two",
        variant: "desktop-light",
        status: "added",
        before: null,
        after: "after/b.png",
        diff: null,
        pixels: 0,
      },
    ],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
    scenes: { "a--one": "S-07", "b--two": "H-3F9A2C" },
  };
  expect(markdown(report)).toContain(
    "### S-07 a--one / desktop-light: story added",
  );
  expect(markdown(report)).toContain(
    "### H-3F9A2C b--two / desktop-light: story added",
  );
  expect(html(report)).toContain(
    'S-07 a--one / desktop-light: <strong class="flag new">story added</strong>',
  );
  expect(sceneLabel({}, "a--one")).toBe("a--one");
});

test("a change is sized as a count and a share of the compared area", () => {
  expect(changeSize({ pixels: 125985, area: 1440000 })).toBe(
    "125,985 differing pixels, 8.75%",
  );
  expect(changeSize({ pixels: 3296, area: 1440000 })).toBe(
    "3,296 differing pixels, 0.23%",
  );
  expect(changeSize({ pixels: 1, area: 1440000 })).toBe(
    "1 differing pixels, <0.01%",
  );
  expect(changeSize({ pixels: 900000, area: 1440000 })).toBe(
    "900,000 differing pixels, 62.5%",
  );
  expect(changeSize({ pixels: 7 })).toBe("7 differing pixels");
});

test("both report formats explain the difference colors", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  expect(markdown(report)).toContain(diffLegend);
  expect(html(report)).toContain("gray is anti-aliased edge detail");
  expect(diffCaption).toContain("gray edge detail only");
});

test("the inventory line shows a mass deletion and stays quiet without data", () => {
  expect(
    inventoryNote({
      inventory: {
        before: { stories: 878, files: 82 },
        after: { stories: 38, files: 8 },
      },
    }),
  ).toBe("Stories: 878 before, 38 after. Story files: 82 before, 8 after.");
  expect(
    inventoryNote({
      inventory: {
        before: { stories: 5, files: 2 },
        after: { stories: 5, files: 2 },
      },
    }),
  ).toBe("Stories: 5, unchanged. Story files: unchanged.");
  expect(inventoryNote({})).toBe("");
});

test("the report carries its format version at the top and in the tab title", () => {
  const report: Report = {
    version: REPORT_VERSION,
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
    pull: { number: 501, url: "https://github.com/o/r/pull/501" },
  };
  expect(REPORT_VERSION).toBe("0.15.0");
  expect(markdown(report)).toContain("Report format v0.15.0");
  const page = html(report);
  expect(page).toContain(
    "<title>Builder UI visual evidence v0.15.0 (PR #501)</title>",
  );
  expect(page).toContain("Report format v0.15.0");
  const { version: _version, ...old } = report;
  expect(html(old)).toContain("unversioned");
});

test("identical before and after images are stored once in the standalone report", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-dedupe-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    await Bun.write(join(directory, "after.png"), png(0));
    await Bun.write(join(directory, "other-before.png"), png(255));
    await Bun.write(join(directory, "other-after.png"), png(255));
    const pair = (id: string, before: string, after: string) => ({
      id,
      variant: "desktop-light",
      status: "unchanged" as const,
      before,
      after,
      diff: null,
      pixels: 0,
    });
    const report: Report = {
      base: "a".repeat(40),
      head: "b".repeat(40),
      seconds: 1,
      browser: "156",
      pairs: [
        pair("one", "before.png", "after.png"),
        pair("two", "other-before.png", "other-after.png"),
      ],
      failures: [],
      warnings: [],
      selection: { reasons: {}, leftOut: [] },
    };
    const page = await standaloneHtml(report, directory);
    expect(page.match(/data:image\/png/g)?.length).toBe(2);
    expect(page.match(/class="shot shot0"/g)?.length).toBe(2);
    expect(page.match(/class="shot shot1"/g)?.length).toBe(2);
    expect(page).toContain("aspect-ratio:20/20");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the page groups standing scenes and other stories, then device, then theme", () => {
  const pair = (
    id: string,
    variant: string,
    status: "changed" | "unchanged",
  ) => ({
    id,
    variant,
    status,
    before: "b.png",
    after: "a.png",
    diff: status === "changed" ? "d.png" : null,
    pixels: status === "changed" ? 5 : 0,
  });
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [
      pair("one--s", "desktop-light", "unchanged"),
      pair("one--s", "desktop-dark", "unchanged"),
      pair("one--s", "mobile-light", "changed"),
      pair("one--s", "mobile-dark", "unchanged"),
      pair("two--s", "desktop-light", "unchanged"),
    ],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
    scenes: { "one--s": "S-01", "two--s": "H-000001" },
  };
  const page = html(report);
  const at = (text: string) => page.indexOf(text);
  expect(at("Standing scenes (S-)")).toBeGreaterThan(-1);
  expect(at("Standing scenes (S-)")).toBeLessThan(at("Other stories (H-)"));
  expect(page).toContain("<strong>Desktop</strong>: 2 unchanged");
  expect(page).toContain("<strong>Mobile</strong>: 1 changed, 1 unchanged");
  expect(at("<strong>Desktop</strong>")).toBeLessThan(
    at("<strong>Mobile</strong>"),
  );
  // Only Desktop Light is open by default.
  expect(page).toMatch(
    /<details class="group" open><summary><strong>Light<\/strong>: 1 unchanged/,
  );
  expect(page).toMatch(
    /<details class="group"><summary><strong>Dark<\/strong>: 1 unchanged/,
  );
  // Mobile has a difference but stays closed; its heading count says so.
  expect(page).toMatch(
    /<details class="group"><summary><strong>Mobile<\/strong>: 1 changed/,
  );
  expect(page).toContain('id="S-01-mobile-light"');
});

test("a run without Desktop Light opens the groups that have a difference", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [
      {
        id: "one--s",
        variant: "mobile-dark",
        status: "changed",
        before: "b.png",
        after: "a.png",
        diff: "d.png",
        pixels: 5,
      },
      {
        id: "one--s",
        variant: "mobile-light",
        status: "unchanged",
        before: "b.png",
        after: "a.png",
        diff: null,
        pixels: 0,
      },
    ],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  const page = html(report);
  expect(page).toMatch(/<details class="group" open><summary><strong>Dark</);
  expect(page).toMatch(/<details class="group"><summary><strong>Light</);
});

// A story renamed through scene-aliases.json is one scene. If the new name fails in the head,
// the old name's base capture must not surface as a removed pair.
const renamed = (id: string) => (id === "new--name" ? "old--name" : id);
const failure = (
  revision: "before" | "after",
  id: string,
): {
  revision: "before" | "after";
  id: string;
  variant: string;
  message: string;
} => ({
  revision,
  id,
  variant: "desktop-light",
  message: "boom",
});

test("an aliased story that fails in the head is not reported as removed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    const failures = [failure("after", "new--name")];
    const pairs = await pairCaptures(
      directory,
      dropFailed(
        [{ id: "old--name", variant: "desktop-light", file: "before.png" }],
        failures,
        renamed,
      ),
      dropFailed([], failures, renamed),
      renamed,
    );
    expect(pairs).toEqual([]);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("an aliased story that fails in the base is not reported as added", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-"));
  try {
    await Bun.write(join(directory, "after.png"), png(0));
    const failures = [failure("before", "old--name")];
    const pairs = await pairCaptures(
      directory,
      dropFailed([], failures, renamed),
      dropFailed(
        [{ id: "new--name", variant: "desktop-light", file: "after.png" }],
        failures,
        renamed,
      ),
      renamed,
    );
    expect(pairs).toEqual([]);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("two stories on one side that fold onto one scene are a failure, not an overwrite", async () => {
  const captures = [
    { id: "old--name", variant: "desktop-light", file: "a.png" },
    { id: "new--name", variant: "desktop-light", file: "b.png" },
    { id: "other", variant: "desktop-light", file: "c.png" },
  ];
  const failures = duplicateScenes(captures, "after", renamed);
  expect(failures).toEqual([
    {
      revision: "after",
      id: "old--name",
      variant: "desktop-light",
      reason: "same-scene-twice",
    },
  ]);
  expect(dropFailed(captures, failures, renamed).map((c) => c.id)).toEqual([
    "other",
  ]);
  expect(duplicateScenes(captures.slice(1), "after", renamed)).toEqual([]);
});

test("skipped captures are listed and counted in the markdown and the HTML", () => {
  const report: Report = {
    version: REPORT_VERSION,
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "156",
    pairs: [],
    failures: [],
    skipped: [
      {
        revision: "after",
        id: "dark--only",
        variant: "desktop-light",
        reason: "pinned-dark",
      },
    ],
    warnings: [],
    selection: { reasons: {}, leftOut: ["x", "y"] },
  };
  expect(coverageLine(report)).toBe(
    "0 compared in both revisions, 1 not compared, 0 failed, 2 stories left out by the cap.",
  );
  expect(markdown(report)).toContain("`dark--only` / desktop-light (after)");
  expect(markdown(report)).toContain(coverageLine(report));
  expect(html(report)).toContain(coverageLine(report));
  expect(html(report)).toContain("1 captures not compared (nothing failed)");
  const { skipped: _skipped, ...old } = report;
  expect(coverageLine(old)).toContain("0 not compared");
  expect(markdown(old)).not.toContain("nothing failed");
});

test("a variant skipped on one side but captured on the other is listed as not compared, not as a failure", () => {
  const captured = [
    { id: "dark--only", variant: "desktop-light", file: "x.png" },
  ];
  const skip = (revision: "before" | "after") => ({
    revision,
    id: "dark--only",
    variant: "desktop-light",
    reason: "pinned-dark" as const,
  });
  const notCompared = themePinChanges(
    captured,
    [],
    [skip("after")],
    (id) => id,
  );
  expect(notCompared).toEqual([
    {
      revision: "before",
      id: "dark--only",
      variant: "desktop-light",
      reason: "theme-pin-changed",
    },
  ]);
  expect(dropFailed(captured, notCompared)).toEqual([]);
  // Skipped on both sides, or the other side has no such story: nothing to report.
  expect(
    themePinChanges([], [], [skip("before"), skip("after")], (id) => id),
  ).toEqual([]);
  expect(themePinChanges([], [], [skip("after")], (id) => id)).toEqual([]);
});

test("a story missing from one revision stays added or removed when nothing failed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-"));
  try {
    await Bun.write(join(directory, "before.png"), png(0));
    await Bun.write(join(directory, "after.png"), png(0));
    const pairs = await pairCaptures(
      directory,
      [{ id: "gone", variant: "desktop-light", file: "before.png" }],
      [{ id: "new", variant: "desktop-light", file: "after.png" }],
    );
    expect(pairs.map((pair) => [pair.id, pair.status])).toEqual([
      ["gone", "removed"],
      ["new", "added"],
    ]);
  } finally {
    await rm(directory, { recursive: true });
  }
});

const plain = (value: string) => value;
test("the key shows each tag the way the results do", () => {
  expect(tagMarkup("story added", plain)).toBe(
    '<strong class="flag new">story added</strong>',
  );
  expect(tagMarkup(screenLabel.possible, plain)).toBe(
    `<strong class="flag removed">${screenLabel.possible}</strong>`,
  );
  expect(tagMarkup("changed", plain)).toBe("changed");
});

test("component, parent and page scenes say why they are there, and pages with no scene are named", () => {
  const report: Report = {
    base: "a".repeat(40),
    head: "b".repeat(40),
    seconds: 1,
    browser: "x",
    pairs: [],
    failures: [],
    warnings: [],
    scenes: { "leaf--one": "H-111111", "page--one": "H-222222" },
    selection: {
      reasons: {
        "leaf--one": "component",
        "parent--one": "parent",
        "page--one": "page",
      },
      because: {
        "leaf--one": "apps/web/src/leaf.tsx",
        "page--one": "apps/web/src/leaf.tsx",
      },
      noScene: [{ page: "library", because: "apps/web/src/card.tsx" }],
      leftOut: [],
    },
  };
  const text = markdown(report);
  expect(text).toContain(
    "1 stories are included because they show a changed component.",
  );
  expect(text).toContain(
    "- H-111111 `leaf--one` shows a changed component: `apps/web/src/leaf.tsx` changed",
  );
  expect(text).toContain(
    "- `parent--one` shows the parent of a changed component",
  );
  expect(text).toContain(
    "A change reaches a page with no whole-page story, so nothing shows it: library (`apps/web/src/card.tsx`).",
  );
  expect(text).not.toContain("No stories were added");
  expect(html(report)).toContain(
    "<li>H-222222 `page--one` shows a page that holds",
  );
});

test("the report and the tab title say when the run started, in the renderer's local zone", () => {
  const report: Report = {
    version: REPORT_VERSION,
    base: "a".repeat(40),
    head: "b".repeat(40),
    startedAt: "2026-12-16T21:42:07.000Z",
    seconds: 1,
    browser: "156",
    pairs: [],
    failures: [],
    warnings: [],
    selection: { reasons: {}, leftOut: [] },
  };
  const label = startedLabel(report.startedAt);
  expect(label).toMatch(/2026/);
  expect(label).toMatch(/\d{1,2}:\d{2}\s?[AP]M/);
  const page = html(report);
  expect(page).toContain(`Chromium 156</p><p>Run started ${label}</p>`);
  expect(page).toContain(` · ${label}</title>`);
  const { startedAt: _startedAt, ...old } = report;
  expect(html(old)).not.toContain("Run started");
  expect(startedLabel("not a time")).toBeUndefined();
});

test("a start time is named with the zone it is shown in", () => {
  expect(startedLabel("2026-12-16T21:42:07.000Z", "UTC")).toBe(
    "Wed, Dec 16, 2026, 9:42 PM UTC",
  );
  expect(startedLabel("2026-12-16T21:42:07.000Z", "America/Los_Angeles")).toBe(
    "Wed, Dec 16, 2026, 1:42 PM PST",
  );
});
