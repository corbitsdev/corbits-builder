import { chromium, expect, type Browser } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import {
  compare,
  html,
  isSingleColour,
  markdown,
  parsePullRequest,
  parseVariants,
  dropFailed,
  duplicateScenes,
  themePinChanges,
  type Skip,
  pairCaptures,
  REPORT_VERSION,
  standaloneHtml,
  variants,
  type Capture,
  type Failure,
  type Pair,
  type Report,
  type Variant,
} from "./report.ts";
import {
  parseChangedFiles,
  repoPath,
  CAP,
  selectStories,
  type Index,
  type Strategy,
} from "./select.ts";
import {
  byScene,
  aliasedStories,
  canonicalStories,
  loadAliases,
  loadRegistry,
  sceneIds,
  unregistered,
} from "./scenes.ts";
import { classifyStories, repositoryFacts, type Facts } from "./screens.ts";
import { buildGraph } from "./imports.ts";
import { loadPages } from "./pages.ts";
import { rolesFor } from "./roles.ts";
import { changedStories } from "./strategy.ts";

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

// A story can pin the theme with `globals: { mode: "dark" }`, which wins over the variant's
// mode. Its light variant would repeat the dark image, so it is skipped. Any other mismatch
// is a real theme failure.
export function themeOutcome(variantMode: "light" | "dark", isDark: boolean) {
  if (isDark === (variantMode === "dark")) return "match";
  return variantMode === "light" ? "pinned-dark" : "mismatch";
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

export function rendersSomething() {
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

function failureMessage(error: unknown) {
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

export async function capture(
  browser: Browser,
  origin: string,
  id: string,
  variant: Variant,
  path: string,
) {
  const context = await browser.newContext({
    viewport: { width: variant.width, height: variant.height },
    deviceScaleFactor: 1,
    colorScheme: variant.mode,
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
      `${origin}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story&globals=mode:${variant.mode}`,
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
    const outcome = themeOutcome(
      variant.mode,
      await page
        .locator("html")
        .evaluate((el) => el.classList.contains("dark")),
    );
    if (outcome === "pinned-dark") return { outcome: "skipped" as const };
    if (outcome === "mismatch")
      throw new Error(`Theme mismatch: expected ${variant.mode}`);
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
    let previous: Buffer | undefined;
    await expect
      .poll(
        async () => {
          const current = await page.screenshot({
            fullPage: true,
            animations: "disabled",
            caret: "hide",
          });
          const stable =
            previous !== undefined && compare(previous, current).pixels === 0;
          previous = current;
          return stable;
        },
        { timeout: 10000, intervals: [100, 200, 400] },
      )
      .toBe(true);
    if (errors.length) throw new Error(errors.join("\n"));
    if (!previous) throw new Error("No screenshot produced");
    await Bun.write(path, previous);
    return {
      outcome: "captured" as const,
      singleColour: isSingleColour(previous),
    };
  } catch (error) {
    throw new Error(
      `Capture failed: ${id} / ${variant.name}: ${errors.join("; ")}`,
      { cause: error },
    );
  } finally {
    await context.close();
  }
}

export const workingTreeWarning =
  "This run includes staged and uncommitted changes, so it does not match any commit. The head SHA above is the last commit.";

export const runWarnings = (workingTree: boolean): string[] =>
  workingTree ? [workingTreeWarning] : [];

type RunOptions = {
  changedFiles?: string[];
  strategy?: Strategy;
  workers?: number;
  // Defaults to every variant. A subset is for quick local runs and is labelled in the report.
  only?: readonly Variant[];
  pull?: { number: number; url: string };
  // Local runs only: the head is the files on disk, not a commit.
  workingTree?: boolean;
  // The head checkout. When given, the import graph of its source picks the scenes that show
  // each changed component, its parent and its page.
  sourceRoot?: string;
};

function inventoryOf(index: Index | undefined) {
  const stories = Object.values(index?.entries ?? {}).filter(
    (entry) => entry.type === "story",
  );
  return {
    stories: stories.length,
    files: new Set(stories.map((entry) => entry.importPath)).size,
  };
}

// A removed pair only says the story is gone. This records whether the screen is too. If the
// repository cannot answer (no history, say), every removed pair says so rather than guessing.
export async function annotateRemoved(
  pairs: Pair[],
  baseIndex: Index | undefined,
  loadFacts: () => Promise<Facts>,
) {
  const removed = pairs.filter((pair) => pair.status === "removed");
  if (!removed.length) return;
  const storyOf = (pair: Pair) => pair.source ?? pair.id;
  const file = (id: string) => {
    const entry = baseIndex?.entries[id];
    return entry ? repoPath(entry) : undefined;
  };
  let verdicts: Awaited<ReturnType<typeof classifyStories>>;
  try {
    const facts = await loadFacts();
    verdicts = await classifyStories(removed.map(storyOf), file, facts);
  } catch (error) {
    console.warn(
      `Could not tell whether removed screens remain: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    verdicts = new Map();
  }
  for (const pair of removed) {
    const verdict = verdicts.get(storyOf(pair)) ?? {
      screen: "unknown" as const,
    };
    pair.screen = verdict.screen;
    if (
      (verdict.screen === "present" || verdict.screen === "possible") &&
      verdict.now
    )
      pair.screenAt = verdict.now;
  }
}

export async function run(
  baseDirectory: string,
  headDirectory: string,
  output: string,
  base: string,
  head: string,
  {
    changedFiles = [],
    strategy = changedStories,
    workers = 3,
    only = variants,
    pull,
    workingTree = false,
    sourceRoot,
  }: RunOptions = {},
) {
  if (![base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha)))
    throw new Error("Both full commit SHAs are required");
  const started = performance.now();
  const startedAt = new Date().toISOString();
  const beforeServer = serve(baseDirectory);
  const afterServer = serve(headDirectory);
  const browser = await chromium.launch();
  try {
    const indexes: Index[] = await Promise.all(
      [baseDirectory, headDirectory].map((directory) =>
        Bun.file(join(directory, "index.json")).json(),
      ),
    );
    if (indexes.some((index) => index.v !== 5))
      throw new Error("Unsupported Storybook index version");
    const graph = sourceRoot ? await buildGraph(sourceRoot) : undefined;
    const graphHealth = graph && {
      files: graph.files.size,
      oversized: graph.notes.oversized.length,
      unscanned: graph.notes.unscanned.length,
      unresolved: graph.notes.unresolved.length,
    };
    if (graphHealth)
      console.log(
        `Import graph: ${graphHealth.files} files, ${graphHealth.oversized} too large to read, ${graphHealth.unscanned} read by text only, ${graphHealth.unresolved} relative imports not found`,
      );
    const roles = graph
      ? rolesFor(
          graph,
          await loadPages(),
          Object.values(indexes[1]?.entries ?? {}).filter(
            (entry) =>
              entry.type === "story" && !entry.tags?.includes("play-fn"),
          ),
          changedFiles,
        )
      : undefined;
    const selection = selectStories(
      indexes,
      changedFiles,
      strategy,
      CAP,
      roles,
    );
    const registry = await loadRegistry();
    const aliases = await loadAliases();
    // A picked scene is captured under its other names too, so it is found under either name.
    const ids = [
      ...new Set([...selection.ids, ...aliasedStories(aliases, selection.ids)]),
    ].filter((id) => indexes.some((index) => index.entries[id]));
    const scenes = sceneIds(registry, ids, aliases);
    if (!ids.length) throw new Error("No visual stories registered");
    if (ids.some((id) => !/^[a-z0-9][a-z0-9-]*$/.test(id)))
      throw new Error("Unsafe story ID");
    const failures: Failure[] = [];
    const skipped: Skip[] = [];
    const warnings = runWarnings(workingTree);
    const tagged = indexes.flatMap((index) =>
      Object.values(index.entries)
        .filter(
          (entry) => entry.type === "story" && entry.tags?.includes("visual"),
        )
        .map((entry) => entry.id),
    );
    for (const story of unregistered(registry, [...new Set(tagged)]))
      warnings.push(
        `${story} is tagged visual but has no scene number in scripts/visual/scene-ids.json`,
      );
    const origins = [beforeServer.url.origin, afterServer.url.origin];
    // Every revision, story and variant is one job. Workers take jobs from one queue, so before
    // and after are captured side by side. Results are read back in job order, so the report
    // does not depend on which worker finished first.
    const jobs = (["before", "after"] as const).flatMap((revision, position) =>
      ids
        .filter((id) => indexes[position]?.entries[id]?.type === "story")
        .flatMap((id) =>
          only.map((variant) => ({ revision, position, id, variant })),
        ),
    );
    for (const revision of ["before", "after"])
      await mkdir(join(output, revision), { recursive: true });
    const done = Array.from<Capture | undefined>({ length: jobs.length });
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const index = next++;
        const job = jobs[index];
        const origin = origins[job?.position ?? 0];
        if (!job || !origin) continue;
        const { revision, id, variant } = job;
        const file = `${revision}/${id}-${variant.name}.png`;
        console.log(`${revision}: ${id} / ${variant.name}`);
        let result: Awaited<ReturnType<typeof capture>> | undefined;
        for (let attempt = 1; !result; attempt++) {
          try {
            result = await capture(
              browser,
              origin,
              id,
              variant,
              join(output, file),
            );
          } catch (error) {
            if (attempt === 1) continue;
            const failure = {
              revision,
              id,
              variant: variant.name,
              message: failureMessage(error),
            };
            console.error(
              `FAILED ${revision}: ${id} / ${variant.name}: ${failure.message}`,
            );
            failures.push(failure);
            break;
          }
        }
        if (!result) continue;
        if (result.outcome === "skipped") {
          console.log(
            `${revision}: ${id} / ${variant.name} skipped, pinned to dark`,
          );
          skipped.push({
            revision,
            id,
            variant: variant.name,
            reason: "pinned-dark",
          });
          continue;
        }
        if (result.singleColour)
          warnings.push(
            `${id} / ${variant.name} (${revision}) is a single colour`,
          );
        done[index] = { id, variant: variant.name, file };
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, workers) }, worker));
    failures.sort((a, b) =>
      `${a.revision}/${a.id}/${a.variant}`.localeCompare(
        `${b.revision}/${b.id}/${b.variant}`,
      ),
    );
    warnings.sort();
    const captures: Capture[][] = [[], []];
    for (const [index, job] of jobs.entries()) {
      const item = done[index];
      if (item) captures[job.position]?.push(item);
    }
    const [before, after] = captures;
    if (!before || !after) throw new Error("Missing revision captures");
    const canonical = canonicalStories(registry, aliases);
    skipped.push(...themePinChanges(before, after, skipped, canonical));
    for (const [revision, items] of [
      ["before", before],
      ["after", after],
    ] as const)
      skipped.push(...duplicateScenes(items, revision, canonical));
    skipped.sort((a, b) =>
      `${a.revision}/${a.id}/${a.variant}`.localeCompare(
        `${b.revision}/${b.id}/${b.variant}`,
      ),
    );
    const left = [...failures, ...skipped];
    const pairs = (
      await pairCaptures(
        output,
        dropFailed(before, left, canonical),
        dropFailed(after, left, canonical),
        canonical,
      )
    ).sort(byScene(scenes));
    await annotateRemoved(pairs, indexes[0], () =>
      repositoryFacts(process.cwd(), base, head, { workingTree }),
    );
    const report: Report = {
      base,
      head,
      startedAt,
      seconds: (performance.now() - started) / 1000,
      browser: browser.version(),
      version: REPORT_VERSION,
      pairs,
      failures,
      skipped,
      warnings,
      inventory: {
        before: inventoryOf(indexes[0]),
        after: inventoryOf(indexes[1]),
      },
      selection: {
        reasons: selection.reasons,
        because: selection.because,
        noScene: selection.noScene,
        leftOut: selection.leftOut,
        ...(graphHealth ? { graph: graphHealth } : {}),
      },
      scenes,
      ...(pull ? { pull } : {}),
      ...(only.length < variants.length
        ? { variants: only.map((variant) => variant.name) }
        : {}),
    };
    await Bun.write(
      join(output, "report.json"),
      JSON.stringify(report, null, 2),
    );
    await Bun.write(join(output, "README.md"), markdown(report));
    await Bun.write(join(output, "index.html"), html(report));
    await Bun.write(
      join(output, "report.html"),
      await standaloneHtml(report, output),
    );
    console.log(
      `Captured ${pairs.length} pairs in ${report.seconds.toFixed(1)} seconds`,
    );
    return report;
  } finally {
    await browser.close();
    await beforeServer.stop(true);
    await afterServer.stop(true);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [baseDirectory, headDirectory, output, base, head, changedList] =
    args.filter((arg) => !arg.startsWith("--"));
  const workers = Number(
    args.find((arg) => arg.startsWith("--workers="))?.slice(10) ?? 3,
  );
  if (!Number.isInteger(workers) || workers < 1 || workers > 8)
    throw new Error("--workers must be a whole number from 1 to 8");
  const pull = parsePullRequest(
    args.find((arg) => arg.startsWith("--pr-url="))?.slice(9),
  );
  const workingTree = args.includes("--working-tree");
  const only = parseVariants(
    args.find((arg) => arg.startsWith("--variants="))?.slice(11),
  );
  if (!baseDirectory || !headDirectory || !output || !base || !head)
    throw new Error(
      "Usage: bun scripts/visual/capture.ts BASE_STORYBOOK HEAD_STORYBOOK OUTPUT BASE_SHA HEAD_SHA [CHANGED_FILES] [--workers=N] [--variants=a,b] [--pr-url=URL] [--working-tree]",
    );
  const changedFiles = changedList
    ? parseChangedFiles(await Bun.file(changedList).text())
    : [];
  const report = await run(baseDirectory, headDirectory, output, base, head, {
    changedFiles,
    workers,
    only,
    workingTree,
    sourceRoot: process.cwd(),
    ...(pull ? { pull } : {}),
  });
  if (report.failures.length) {
    console.error(`${report.failures.length} captures failed:`);
    for (const failure of report.failures)
      console.error(
        `  ${failure.revision}: ${failure.id} / ${failure.variant}: ${failure.message}`,
      );
    process.exit(1);
  }
}
