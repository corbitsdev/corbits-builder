import { chromium, expect, type Browser } from "@playwright/test";
import { mkdir, rename } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { compare, isSingleColour } from "./compare.ts";
import { cruise } from "./graph.ts";
import { parseChangedFiles, select, unfollowed } from "./select.ts";
import {
  html,
  REPORT_VERSION,
  type Failure,
  type Pair,
  type Report,
  type Revision,
  type Selection,
  type Skip,
  type Status,
  type Variant,
  VARIANTS,
} from "./report.ts";

// Storybook keeps accented and non-Latin characters in an ID. ASCII punctuation, spaces and control
// characters stay out, because an ID becomes a file name and goes into the comment.
const STORY_ID = /^(?!-)(?:[a-z0-9-]|(?![\p{C}\p{Z}])\P{ASCII})+$/u;

export type Index = {
  v: number;
  entries: Record<
    string,
    { id: string; type: string; tags?: string[]; importPath: string }
  >;
};

const revisions: Revision[] = ["before", "after"];

// Font previews ask the font service for a stylesheet. Whether that request lands before the
// screenshot is a race, so it is answered with an empty stylesheet: text falls back to the same
// font in both revisions and nothing leaves the machine.
const fontService = "https://fonts.googleapis.com";

// The injected fixed clock cannot run inside a sandboxed srcdoc frame (no allow-scripts), and
// Chromium logs that as a console error. The frame is meant to be inert, so only this exact
// message is ignored; every other console error still fails the capture.
export function isIgnoredConsoleError(text: string) {
  return /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.?$/.test(
    text.trim(),
  );
}

// Runs in the page. A story rendered something if a child of the root has a box, or if a
// dialog or other portal outside the root does. Playwright's toBeEmpty counts only text, so
// it rejects logos and covers, and toBeVisible rejects portaled stories whose root is empty.
type Box = {
  tagName: string;
  id: string;
  className: unknown;
  children: Iterable<Box>;
  getBoundingClientRect(): { width: number; height: number };
  querySelectorAll(selector: string): Iterable<Box>;
};

function rendersSomething() {
  const { document } = globalThis as typeof globalThis & {
    document: {
      body: { children: Iterable<Box> };
      getElementById(id: string): Box | null;
    };
  };
  const boxed = (element: Box) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const root = document.getElementById("storybook-root");
  if (root && [...root.children].some(boxed)) return true;
  return [...document.body.children].some(
    (element) =>
      element !== root &&
      !/^(SCRIPT|STYLE|LINK|NOSCRIPT)$/.test(element.tagName) &&
      !element.id.startsWith("storybook") &&
      !/\bsb-/.test(String(element.className)) &&
      (boxed(element) || [...element.querySelectorAll("*")].some(boxed)),
  );
}

export function failureMessage(error: unknown) {
  const cause =
    error instanceof Error && error.cause instanceof Error
      ? error.cause.message
      : "";
  const text =
    cause || (error instanceof Error ? error.message : String(error));
  return (text.split("\n").find((line) => line.trim()) ?? text).slice(0, 300);
}

export function serve(directory: string) {
  const root = resolve(directory);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = resolve(
        root,
        `.${decodeURIComponent(new URL(request.url).pathname)}`,
      );
      if (!path.startsWith(`${root}${sep}`))
        return new Response("Not found", { status: 404 });
      const file = Bun.file(path);
      if (!(await file.exists()))
        return new Response("Not found", { status: 404 });
      return new Response(file);
    },
  });
}

// Photographs one story. Returns undefined when the story pins the dark theme, which has no
// light capture. Anything else that goes wrong throws.
async function shoot(
  browser: Browser,
  origin: string,
  id: string,
  variant: Variant,
) {
  const context = await browser.newContext({
    viewport: { width: variant.width, height: variant.height },
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("response", (response) => {
      if (response.status() >= 400)
        errors.push(`HTTP ${response.status()}: ${response.url()}`);
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && !isIgnoredConsoleError(message.text()))
        errors.push(message.text());
    });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ["data:", "blob:"].includes(url.protocol))
        await route.continue();
      else if (url.origin === fontService)
        await route.fulfill({ contentType: "text/css", body: "" });
      else {
        errors.push(`External request: ${url.origin}${url.pathname}`);
        await route.abort();
      }
    });
    await page.clock.setFixedTime(new Date("2026-11-10T12:00:00.000Z"));
    await page.addInitScript(() => {
      let seed = 42;
      Math.random = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
    });
    await page.goto(
      `${origin}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story&globals=mode:light`,
      { waitUntil: "load" },
    );
    // Storybook 11 exposes the render phase; "finished" follows loaders, rendering and play.
    await page.waitForFunction(
      () => {
        const preview = (
          globalThis as typeof globalThis & {
            __STORYBOOK_PREVIEW__?: { currentRender?: { phase: string } };
          }
        ).__STORYBOOK_PREVIEW__;
        return preview?.currentRender?.phase === "finished";
      },
      undefined,
      { timeout: 15000 },
    );
    await expect(page.locator("body")).toHaveClass(/sb-show-main/);
    if (
      await page
        .locator("html")
        .evaluate((element) => element.classList.contains("dark"))
    )
      return undefined;
    if (!(await page.evaluate(rendersSomething)))
      throw new Error("Story rendered nothing");
    await page.evaluate(async () => {
      const { document } = globalThis as typeof globalThis & {
        document: {
          fonts: Iterable<{ status: string }> & { ready: Promise<unknown> };
          images: Iterable<{ src: string; decode(): Promise<void> }>;
        };
      };
      await document.fonts.ready;
      if ([...document.fonts].some((font) => font.status === "error"))
        throw new Error("Font loading failed");
      await Promise.all(
        [...document.images].map(async (image) => {
          if (image.src) await image.decode();
        }),
      );
    });
    // Two matching frames catch delayed layout and avoid arbitrary settling sleeps.
    let previous = Buffer.alloc(0);
    await expect
      .poll(
        async () => {
          const current = await page.screenshot({
            fullPage: true,
            animations: "disabled",
            caret: "hide",
          });
          const stable =
            previous.length > 0 && compare(previous, current).pixels === 0;
          previous = current;
          return stable;
        },
        { timeout: 10000, intervals: [100, 200, 400] },
      )
      .toBe(true);
    if (errors.length) throw new Error(errors.join("\n"));
    return previous;
  } catch (error) {
    throw new Error(
      `Capture failed: ${id} / ${variant.name}: ${errors.join("; ")}`,
      {
        // A crashed story often shows up here only as a wait that ran out, so what the page
        // reported comes first.
        cause: errors.length ? new Error(errors[0]) : error,
      },
    );
  } finally {
    await context.close();
  }
}

type Job = { id: string; variant: Variant };

const workingTreeWarning =
  "This run includes staged and uncommitted changes, so it does not match any commit. The head SHA above is the last commit.";

type RunOptions = {
  // The source trees (base, head) whose imports lead from the changed files to stories.
  changedFiles: string[];
  sources: [string, string];
  workers?: number;
  // Local runs only: the head is the files on disk, not a commit.
  workingTree?: boolean;
  // Holds "before" pictures between runs. The caller must use a separate folder for each merge
  // base, capture code, browser and machine image, because a saved picture is never checked.
  beforeCache?: string;
};

export async function run(
  baseDirectory: string,
  headDirectory: string,
  output: string,
  base: string,
  head: string,
  {
    changedFiles,
    sources,
    workers = 5,
    workingTree = false,
    beforeCache,
  }: RunOptions,
) {
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const servers = [serve(baseDirectory), serve(headDirectory)];
  const browser = await chromium.launch();
  try {
    const indexes: Index[] = await Promise.all(
      [baseDirectory, headDirectory].map((directory) =>
        Bun.file(join(directory, "index.json")).json(),
      ),
    );
    if (indexes.some((index) => index.v !== 5))
      throw new Error("Unsupported Storybook index version");
    const selection: Selection = {
      playOmitted: 0,
      leftOut: [],
      unfollowed: [],
      unfollowedTotal: 0,
    };
    let ids: string[] = [];
    try {
      const graphs = await Promise.all(sources.map((root) => cruise(root)));
      const chosen = select(graphs, indexes, changedFiles, {
        pages: await Bun.file(join(import.meta.dir, "pages.json")).json(),
      });
      const gaps = unfollowed(changedFiles, graphs);
      ids = chosen.ids;
      Object.assign(selection, {
        playOmitted: chosen.playOmitted,
        leftOut: chosen.leftOut,
        unfollowed: gaps.files,
        unfollowedTotal: gaps.total,
      });
    } catch (error) {
      selection.graphError = failureMessage(error);
    }
    if (ids.some((id) => !STORY_ID.test(id)))
      throw new Error("Unsafe story ID");
    for (const directory of [...revisions, "diff"])
      await mkdir(join(output, directory), { recursive: true });
    if (beforeCache) await mkdir(beforeCache, { recursive: true });
    let reused = 0;
    const pairs: Pair[] = [];
    const failures: Failure[] = [];
    const skipped: Skip[] = [];
    const warnings = workingTree ? [workingTreeWarning] : [];

    // A second try absorbs a one-off slow render; a repeat failure is reported.
    const take = async (origin: string, id: string, variant: Variant) => {
      try {
        return await shoot(browser, origin, id, variant);
      } catch {
        return shoot(browser, origin, id, variant);
      }
    };

    const savedPath = (id: string, variant: Variant) =>
      beforeCache && join(beforeCache, `${id}-${variant.name}.png`);

    const readSaved = async (id: string, variant: Variant) => {
      const path = savedPath(id, variant);
      if (!path || !(await Bun.file(path).exists())) return undefined;
      return Buffer.from(await Bun.file(path).arrayBuffer());
    };

    // Only pictures are saved, so a failure or a skip is tried again on the next run. The rename
    // keeps a cancelled run from leaving half a picture behind.
    const save = async (id: string, variant: Variant, shot: Buffer) => {
      const path = savedPath(id, variant);
      if (!path) return;
      await Bun.write(`${path}.partial`, shot);
      await rename(`${path}.partial`, path);
    };

    const photograph = async (job: Job, useSaved = true): Promise<void> => {
      const { id, variant } = job;
      let reusedSaved = false;
      const single: string[] = [];
      const shots: Partial<Record<Revision, Buffer>> = {};
      let incomplete = false;
      for (const [position, revision] of revisions.entries()) {
        const origin = servers[position]?.url.origin;
        if (!origin || indexes[position]?.entries[id]?.type !== "story")
          continue;
        let shot: Buffer | undefined;
        try {
          if (revision === "before" && useSaved)
            shot = await readSaved(id, variant);
          if (shot) reusedSaved = true;
          else {
            console.log(`${revision}: ${id} / ${variant.name}`);
            shot = await take(origin, id, variant);
            if (shot && revision === "before") await save(id, variant, shot);
          }
        } catch (error) {
          failures.push({
            revision,
            id,
            variant: variant.name,
            message: failureMessage(error),
          });
          console.error(
            `FAILED ${revision}: ${id} / ${variant.name}: ${failureMessage(error)}`,
          );
          incomplete = true;
          continue;
        }
        if (!shot) {
          skipped.push({ revision, id, variant: variant.name });
          incomplete = true;
          continue;
        }
        if (isSingleColour(shot))
          single.push(
            `${id} / ${variant.name} (${revision}) is a single colour`,
          );
        shots[revision] = shot;
      }
      const { before, after } = shots;
      const result = before && after ? compare(before, after) : undefined;
      // A saved picture is trusted only when it agrees. A difference is checked by taking both
      // again, so an odd saved picture cannot report a change.
      if (reusedSaved && result?.anyPixels) return photograph(job, false);
      if (reusedSaved) reused++;
      warnings.push(...single);
      if (incomplete) return;
      const status: Status = !before
        ? "added"
        : !after
          ? "removed"
          : result?.pixels
            ? "changed"
            : result?.anyPixels
              ? "subtle"
              : "unchanged";
      // Identical captures are counted, not kept: the report is for what differs.
      const keep = status !== "unchanged";
      const name = `${id}-${variant.name}`;
      const saved = async (revision: Revision, shot?: Buffer) => {
        if (!keep || !shot) return null;
        await Bun.write(join(output, `${revision}/${name}.png`), shot);
        return `${revision}/${name}.png`;
      };
      const diff = result?.image ? `diff/${name}.png` : null;
      if (diff && result?.image)
        await Bun.write(join(output, diff), result.image);
      pairs.push({
        id,
        variant: variant.name,
        status,
        pixels: result?.pixels ?? 0,
        anyPixels: result?.anyPixels ?? 0,
        total: result?.total ?? 0,
        before: await saved("before", before),
        after: await saved("after", after),
        diff,
      });
    };
    // Every story and variant is one job. Workers take jobs from one queue.
    const queue = ids
      .flatMap((id) => VARIANTS.map((variant) => ({ id, variant })))
      .values();
    await Promise.all(
      Array.from({ length: Math.max(1, workers) }, async () => {
        for (const job of queue) await photograph(job);
      }),
    );
    const key = (item: { id: string; variant: string; revision?: string }) =>
      `${item.id}/${item.variant}/${item.revision ?? ""}`;
    pairs.sort((a, b) => key(a).localeCompare(key(b)));
    failures.sort((a, b) => key(a).localeCompare(key(b)));
    skipped.sort((a, b) => key(a).localeCompare(key(b)));
    warnings.sort();
    const report: Report = {
      version: REPORT_VERSION,
      base,
      head,
      startedAt,
      seconds: (performance.now() - started) / 1000,
      browser: browser.version(),
      pairs,
      failures,
      skipped,
      warnings,
      selection,
    };
    await Bun.write(
      join(output, "report.json"),
      JSON.stringify(report, null, 2),
    );
    // Images are embedded, so report.html opens on its own, away from the capture folder.
    const embedded = new Map<string, string>();
    for (const pair of pairs)
      for (const path of [pair.before, pair.after, pair.diff])
        if (path && !embedded.has(path))
          embedded.set(
            path,
            `data:image/png;base64,${Buffer.from(await Bun.file(join(output, path)).arrayBuffer()).toString("base64")}`,
          );
    await Bun.write(
      join(output, "report.html"),
      html(report, (path) => embedded.get(path) ?? ""),
    );
    if (beforeCache) console.log(`Reused ${reused} saved "before" pictures`);
    console.log(
      `Captured ${pairs.length} pairs in ${report.seconds.toFixed(1)} seconds`,
    );
    return report;
  } finally {
    await browser.close();
    for (const server of servers) await server.stop(true);
  }
}

// What makes the run fail. The report is already written, so the diagnosis stays in the artifact.
export function problemLines(report: Report) {
  const lines: string[] = [];
  if (report.selection.graphError)
    lines.push(
      `The import graph could not be read, so no stories were selected: ${report.selection.graphError}`,
    );
  if (report.failures.length) {
    lines.push(`${report.failures.length} captures failed:`);
    for (const failure of report.failures)
      lines.push(
        `  ${failure.revision}: ${failure.id} / ${failure.variant}: ${failure.message}`,
      );
  }
  return lines;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [baseDirectory, headDirectory, output, base, head, changedList] =
    args.filter((arg) => !arg.startsWith("--"));
  const workers = Number(
    args.find((arg) => arg.startsWith("--workers="))?.slice(10) ?? 5,
  );
  if (
    !baseDirectory ||
    !headDirectory ||
    !output ||
    !base ||
    !head ||
    !changedList
  )
    throw new Error(
      "Usage: bun scripts/visual/capture.ts BASE_STORYBOOK HEAD_STORYBOOK OUTPUT BASE_SHA HEAD_SHA CHANGED_FILES [--workers=N] [--working-tree] [--before-cache=DIR]",
    );
  const report = await run(baseDirectory, headDirectory, output, base, head, {
    workers,
    workingTree: args.includes("--working-tree"),
    beforeCache: args
      .find((arg) => arg.startsWith("--before-cache="))
      ?.slice("--before-cache=".length),
    sources: [".tmp/visual-base", "."],
    changedFiles: parseChangedFiles(await Bun.file(changedList).text()),
  });
  const problems = problemLines(report);
  if (problems.length) {
    for (const line of problems) console.error(line);
    process.exit(1);
  }
}
