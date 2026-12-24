import { test, expect } from "bun:test";
import { chromium } from "@playwright/test";
import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  failureMessage,
  isIgnoredConsoleError,
  problemLines,
  run,
  serve,
} from "./capture.ts";
import type { Report } from "./report.ts";
import { fixture } from "./graph.test.ts";

test("only the sandboxed srcdoc script-blocked error is ignored", () => {
  const blocked = (origin: string) =>
    `Blocked script execution in '${origin}' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.`;
  expect(isIgnoredConsoleError(blocked("about:srcdoc"))).toBe(true);
  expect(isIgnoredConsoleError(blocked("https://example.com/"))).toBe(false);
  expect(isIgnoredConsoleError("Uncaught TypeError: x is not a function")).toBe(
    false,
  );
});

test("a failure message is the first line, from the cause when there is one", () => {
  expect(
    failureMessage(new Error("outer", { cause: new Error("inner\nmore") })),
  ).toBe("inner");
  expect(failureMessage(new Error("a".repeat(500)))).toHaveLength(300);
  expect(failureMessage("plain")).toBe("plain");
});

test("the server stays inside its directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "visual-serve-"));
  await Bun.write(join(directory, "ok.txt"), "ok");
  const server = serve(directory);
  try {
    const origin = server.url.origin;
    expect(await (await fetch(`${origin}/ok.txt`)).text()).toBe("ok");
    expect((await fetch(`${origin}/%2e%2e/etc/hosts`)).status).toBe(404);
    expect((await fetch(`${origin}/missing.txt`)).status).toBe(404);
  } finally {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});

// A stand-in for a built Storybook: it answers the questions the capture asks, and each story
// is a colored box named by the "look" table, so a test can change what a story shows.
async function storybook(directory: string, stories: Record<string, string>) {
  await mkdir(directory, { recursive: true });
  const entries = Object.fromEntries(
    Object.keys(stories).map((id) => [
      id,
      {
        id,
        type: "story",
        importPath: "./src/App.stories.tsx",
      },
    ]),
  );
  await Bun.write(
    join(directory, "index.json"),
    JSON.stringify({ v: 5, entries }),
  );
  await Bun.write(join(directory, "look.json"), JSON.stringify(stories));
  await Bun.write(
    join(directory, "iframe.html"),
    `<!doctype html><html><body class="sb-main-padded sb-show-main"><div id="storybook-root"></div>
<script>
fetch("/look.json").then((r) => r.json()).then((look) => {
  const id = new URLSearchParams(location.search).get("id");
  const how = look[id];
  if (how === "dark") document.documentElement.classList.add("dark");
  const box = document.createElement("div");
  box.style.cssText = "width:200px;height:100px;background:" + (how === "dark" ? "#222" : how);
  box.textContent = id;
  document.getElementById("storybook-root").append(box);
  // A story that crashes while rendering never reaches the finished phase.
  if (how === "crash") setTimeout(() => { throw new Error("component crashed"); });
  if (how === "crash") return;
  window.__STORYBOOK_PREVIEW__ = { currentRender: { phase: "finished" } };
  if (how === "throw") setTimeout(() => { throw new Error("story exploded"); });
});
</script></body></html>`,
  );
}

const hasChromium = await chromium.launch().then(
  (browser) => browser.close().then(() => true),
  () => false,
);
const browserTest = hasChromium ? test : test.skip;

// Every story in the stub lives in App.stories.tsx, which the fixture's graph connects to the
// PNG, so changing that file or the PNG reaches all of them.
const changedStory = ["apps/web/src/App.stories.tsx"];

async function capture(
  stories: { base: Record<string, string>; head: Record<string, string> },
  changedFiles: string[],
  options: { workingTree?: boolean; beforeCache?: string } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "visual-run-"));
  const source = await fixture();
  try {
    await storybook(join(root, "base"), stories.base);
    await storybook(join(root, "head"), stories.head);
    const report: Report = await run(
      join(root, "base"),
      join(root, "head"),
      join(root, "out"),
      "a".repeat(40),
      "b".repeat(40),
      { changedFiles, sources: [source, source], workers: 2, ...options },
    );
    const written = new Set(
      await readdir(join(root, "out"), { recursive: true }),
    );
    return {
      report,
      written,
      page: await Bun.file(join(root, "out/report.html")).text(),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(source, { recursive: true, force: true });
  }
}

browserTest(
  "a run pairs the reached stories by status, and keeps images only for differences",
  async () => {
    const { report, written, page } = await capture(
      {
        base: {
          "s--same": "#4a90e2",
          "s--moves": "#ff0000",
          "s--gone": "#00aa00",
          "s--dark": "dark",
          "s--breaks": "#123456",
        },
        head: {
          "s--same": "#4a90e2",
          "s--moves": "#00ff00",
          "s--new": "#abcdef",
          "s--dark": "dark",
          "s--breaks": "throw",
        },
      },
      changedStory,
      { workingTree: true },
    );
    // Every story is photographed at a desktop and a phone width.
    for (const variant of ["desktop-light", "mobile-light"])
      expect(
        Object.fromEntries(
          report.pairs
            .filter((p) => p.variant === variant)
            .map((p) => [p.id, p.status]),
        ),
      ).toEqual({
        "s--gone": "removed",
        "s--moves": "changed",
        "s--new": "added",
        "s--same": "unchanged",
      });
    expect(
      report.failures.map((f) => `${f.id} ${f.variant} ${f.revision}`),
    ).toEqual([
      "s--breaks desktop-light after",
      "s--breaks mobile-light after",
    ]);
    expect(report.failures[0]?.message).toContain("story exploded");
    expect(
      report.skipped.map((s) => `${s.id} ${s.variant} ${s.revision}`),
    ).toEqual([
      "s--dark desktop-light after",
      "s--dark desktop-light before",
      "s--dark mobile-light after",
      "s--dark mobile-light before",
    ]);
    expect(report.warnings).toHaveLength(1);
    const moves = report.pairs.find(
      (p) => p.id === "s--moves" && p.variant === "mobile-light",
    );
    expect(moves?.pixels).toBeGreaterThan(0);
    expect(written.has(moves?.diff as string)).toBe(true);
    const same = report.pairs.find((p) => p.id === "s--same");
    expect([same?.before, same?.after, same?.diff]).toEqual([null, null, null]);
    expect(written.has("before/s--same-desktop-light.png")).toBe(false);
    expect(page).toContain("data:image/png;base64,");
  },
  60000,
);

browserTest(
  "a story ID with accented or non-Latin characters is captured",
  async () => {
    const id = "screens-café--画面";
    const { report, written } = await capture(
      { base: { [id]: "#ff0000" }, head: { [id]: "#00ff00" } },
      changedStory,
      { workingTree: true },
    );
    expect(report.failures).toEqual([]);
    expect(report.pairs.map((p) => p.status)).toEqual(["changed", "changed"]);
    expect(written.has(`after/${id}-desktop-light.png`)).toBe(true);
  },
  60000,
);

browserTest(
  "a story that never finishes reports the page error, not the wait",
  async () => {
    const { report } = await capture(
      { base: { "s--a": "#4a90e2" }, head: { "s--a": "crash" } },
      changedStory,
      { workingTree: true },
    );
    expect(report.failures).toHaveLength(2);
    for (const failure of report.failures)
      expect(failure.message).toContain("component crashed");
  },
  90000,
);

browserTest(
  "a later run reuses saved before pictures and captures only the missing ones",
  async () => {
    const beforeCache = await mkdtemp(join(tmpdir(), "visual-before-"));
    const statuses = (report: Report) =>
      Object.fromEntries(
        report.pairs
          .filter((pair) => pair.variant === "desktop-light")
          .map((pair) => [pair.id, pair.status]),
      );
    const saved = async () => (await readdir(beforeCache)).sort();
    try {
      const first = await capture(
        {
          base: {
            "s--one": "#4a90e2",
            "s--dark": "dark",
            "s--breaks": "throw",
          },
          head: { "s--one": "#4a90e2" },
        },
        changedStory,
        { beforeCache },
      );
      expect(statuses(first.report)).toEqual({ "s--one": "unchanged" });
      // Neither the failure nor the skip is saved.
      expect(await saved()).toEqual([
        "s--one-desktop-light.png",
        "s--one-mobile-light.png",
      ]);

      // The base colours differ now, which only a fresh picture could show.
      const second = await capture(
        {
          base: { "s--one": "#ff0000", "s--two": "#00aa00" },
          head: { "s--one": "#4a90e2", "s--two": "#00aa00" },
        },
        changedStory,
        { beforeCache },
      );
      expect(statuses(second.report)).toEqual({
        "s--one": "unchanged",
        "s--two": "unchanged",
      });
      expect(await saved()).toHaveLength(4);

      // A saved picture that differs is taken again, and the fresh one replaces it.
      const retaken = await capture(
        { base: { "s--one": "#ff0000" }, head: { "s--one": "#00ff00" } },
        changedStory,
        { beforeCache },
      );
      expect(statuses(retaken.report)).toEqual({ "s--one": "changed" });
      const replaced = await capture(
        { base: { "s--one": "#4a90e2" }, head: { "s--one": "#ff0000" } },
        changedStory,
        { beforeCache },
      );
      expect(statuses(replaced.report)).toEqual({ "s--one": "unchanged" });

      // The same goes for a difference too slight to count as a change.
      const slight = await capture(
        { base: { "s--one": "#fe0000" }, head: { "s--one": "#fe0000" } },
        changedStory,
        { beforeCache },
      );
      expect(statuses(slight.report)).toEqual({ "s--one": "unchanged" });

      const uncached = await capture(
        { base: { "s--one": "#ff0000" }, head: { "s--one": "#4a90e2" } },
        changedStory,
      );
      expect(statuses(uncached.report)).toEqual({ "s--one": "changed" });
    } finally {
      await rm(beforeCache, { recursive: true, force: true });
    }
  },
  60000,
);

browserTest(
  "a PNG-only change reaches the story that shows it",
  async () => {
    const { report } = await capture(
      {
        base: { "shell--starting": "#4a90e2" },
        head: { "shell--starting": "#e24a4a" },
      },
      ["apps/web/src/ridgeline-light.png"],
    );
    expect(report.selection.graphError).toBeUndefined();
    expect(report.pairs.map((p) => `${p.id} ${p.variant} ${p.status}`)).toEqual(
      [
        "shell--starting desktop-light changed",
        "shell--starting mobile-light changed",
      ],
    );
  },
  60000,
);

browserTest(
  "a change that reaches no story gives an empty report",
  async () => {
    const { report } = await capture(
      { base: { "s--one": "#4a90e2" }, head: { "s--one": "#4a90e2" } },
      ["apps/web/src/unrelated.ts"],
    );
    expect(report.pairs).toEqual([]);
    expect(report.selection).toEqual({
      playOmitted: 0,
      leftOut: [],
      unfollowed: [],
      unfollowedTotal: 0,
    });
  },
  60000,
);

browserTest(
  "a graph that cannot be read selects nothing and says why",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "visual-run-"));
    try {
      for (const side of ["base", "head"])
        await storybook(join(root, side), { "s--one": "#4a90e2" });
      const report = await run(
        join(root, "base"),
        join(root, "head"),
        join(root, "out"),
        "a".repeat(40),
        "b".repeat(40),
        { changedFiles: ["src/x.tsx"], sources: [root, root] },
      );
      expect(report.selection.graphError).toContain("no graph");
      expect(report.pairs).toEqual([]);
      // An unreadable graph must fail the check, not report "nothing to compare".
      expect(problemLines(report).join("\n")).toContain(
        "import graph could not be read",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
