import { beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { migrate } from "../db/db.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { settingsLines } from "../plugins/discover.ts";
import { resolveSettings } from "../plugins/settings.ts";
import { openDesigning } from "./designer-harness.ts";

beforeAll(async () => {
  await migrate();
});

const settingsWith = (saved: Record<string, boolean> | null) =>
  Object.fromEntries(
    [...CATALOG.pluginSettings].map(([plugin, settings]) => [
      plugin,
      resolveSettings(settings, plugin === "designer" ? saved : null),
    ]),
  );

const write = async (out: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), text);
  }
};

const MADE = {
  "index.html": "<p>as made</p>",
  "DESIGN.md": "# Design",
  ".shots/home.png": "home as made",
  ".shots/home/populated.png": "home as made",
  ".shots/home/empty.png": "empty as made",
};
const RETAKEN = {
  ".shots/home.png": "home fixed",
  ".shots/home/populated.png": "home fixed",
  ".shots/home/empty.png": "empty fixed",
};
const FOUND = JSON.stringify({
  found: [{ picture: "home.png", problem: "The toast was cut", fixed: true }],
});

/** Runs one designer, whose second turn is what review says, and gives how its run ended. */
async function design(
  saved: Record<string, boolean> | null,
  review?: (out: string) => Promise<string>,
) {
  const project = await openDesigning(
    "proj-self-review",
    [{ is: "web-app" }],
    settingsWith(saved),
  );
  try {
    await project.mockup();
    const { run, out, heard, end } = project.designer("web-app");
    await write(out, MADE);
    end({ reply: "Two screens, plain and dense." });
    if (review !== undefined) {
      await project.until(() => heard.length === 2);
      try {
        end({ reply: await review(out) });
      } catch (cause) {
        end({ error: String(cause) });
      }
    }
    const [report = ""] = await project.settled(1);
    const files: Record<string, string> = {};
    for (const entry of await readdir(out, {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = join(entry.parentPath, entry.name);
      if (entry.isFile())
        files[path.slice(out.length + 1)] = await Bun.file(path).text();
    }
    const { status } = project.session.run(run.runId);
    return { status, heard, files, report };
  } finally {
    await project.close();
  }
}

test("off, as it ships, the designer hears its task alone and nothing says there is a review", async () => {
  const run = await design(null);
  expect(run.status).toBe("completed");
  expect(run.heard).toHaveLength(1);
  expect(run.files).toEqual(MADE);
  expect(run.report).toContain("Two screens, plain and dense.");
  for (const saved of [null, { selfReview: true }])
    expect(settingsLines(CATALOG, settingsWith(saved), "designer")).toEqual([]);
});

test("on, the finished design is reviewed once, in the same conversation, before it is handed back", async () => {
  const run = await design({ selfReview: true }, async (out) => {
    await write(out, { "index.html": "<p>fixed</p>" });
    await Bun.sleep(5);
    await write(out, { ...RETAKEN, ".shots/self-review.json": FOUND });
    return "I moved the toast in from the edge.";
  });
  expect(run.status).toBe("completed");
  expect(run.heard).toHaveLength(2);
  expect(run.heard[1]).toContain("review it once as a stranger would");
  expect(run.files).toEqual({
    ...MADE,
    ...RETAKEN,
    "index.html": "<p>fixed</p>",
    ".shots/self-review.json": FOUND,
  });
  expect(run.report).toContain("Two screens, plain and dense.");
  expect(run.report).toContain("I moved the toast in from the edge.");
});

test("a picture that repeated another may go, and a missing record is written from the reply", async () => {
  const run = await design({ selfReview: true }, async (out) => {
    await rm(join(out, ".shots/home/populated.png"));
    return "Nothing else was wrong.";
  });
  expect(Object.keys(run.files)).not.toContain(".shots/home/populated.png");
  expect(JSON.parse(run.files[".shots/self-review.json"] ?? "")).toEqual({
    found: [],
    said: "Nothing else was wrong.",
  });
});

test("a review that leaves the design broken is dropped, and the design is as it was made", async () => {
  const breaks: Record<string, (out: string) => Promise<void>> = {
    "it removed .shots/home/empty.png": (out) =>
      rm(join(out, ".shots/home/empty.png")),
    "it changed the design and left .shots/": async (out) => {
      await Bun.sleep(5);
      await write(out, { "index.html": "<p>half done</p>" });
    },
    "the model went away": async (out) => {
      await write(out, { "index.html": "<p>half done</p>" });
      throw new Error("the model went away");
    },
  };
  for (const [why, ruin] of Object.entries(breaks)) {
    const run = await design({ selfReview: true }, async (out) => {
      await ruin(out);
      return "Done.";
    });
    expect(run.status).toBe("completed");
    expect(run.files).toEqual(MADE);
    expect(run.report).toContain("Two screens, plain and dense.");
    expect(run.report).toContain(why);
  }
});
