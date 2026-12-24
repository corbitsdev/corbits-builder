import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseChangedFiles, unfollowed } from "./select.ts";
import { REPORT_VERSION, type Report } from "./report.ts";

// From the changed-file list to the PR comment, through the real picker output and the real
// publisher. Each case is what git prints for `git diff --name-only -z`.
function comment(changed: string[]) {
  const gaps = unfollowed(parseChangedFiles(`${changed.join("\0")}\0`), [
    { files: new Set(), importers: new Map() },
  ]);
  const base = "a".repeat(40);
  const head = "b".repeat(40);
  const report: Report = {
    version: REPORT_VERSION,
    base,
    head,
    startedAt: "2026-12-22T00:00:00.000Z",
    seconds: 1,
    browser: "156",
    pairs: [
      {
        id: "story--one",
        variant: "desktop-light",
        status: "unchanged",
        pixels: 0,
        before: "before/story--one.png",
        after: "after/story--one.png",
        diff: null,
      },
    ],
    failures: [],
    skipped: [],
    warnings: [],
    selection: {
      playOmitted: 0,
      leftOut: [],
      unfollowed: gaps.files,
      unfollowedTotal: gaps.total,
    },
  };
  const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(import.meta.dir)})
import publish
data = json.load(sys.stdin)
publish.validate_report(data["report"], data["base"], data["head"])
run = {"id": 1, "run_attempt": 1, "conclusion": "success"}
pr = {"base": {"sha": data["base"]}, "head": {"sha": data["head"]}}
sys.stdout.write(publish.comment_body(run, pr, None, data["report"], "o/r"))
`;
  const result = Bun.spawnSync(["python3", "-I", "-B", "-c", script], {
    stdin: new TextEncoder().encode(JSON.stringify({ report, base, head })),
  });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
  return result.stdout.toString();
}

test("a changed PNG with a non-ASCII name reaches the comment under its real name", () => {
  const text = comment(["apps/web/public/café.png"]);
  expect(text).toContain("`apps/web/public/café.png`");
});

test("201 changed PNGs are counted, the first ones are named, and the comment is posted", () => {
  const text = comment(
    Array.from(
      { length: 201 },
      (_, i) => `apps/web/src/img/${String(i).padStart(3, "0")}.png`,
    ),
  );
  expect(text).toContain("201 changed image or font files");
  expect(text).toContain("`apps/web/src/img/009.png`, and 191 more");
  expect(text).not.toContain("010.png");
});

test("the flags CI gives git return a non-ASCII name exactly, and the parser keeps it", async () => {
  const workflow = await Bun.file(
    join(import.meta.dir, "../../.github/workflows/visual.yml"),
  ).text();
  const flags = workflow.match(
    /git diff ([^"\n]*)"\$merge_base" "\$HEAD_SHA"/,
  )?.[1];
  expect(flags).toBeDefined();
  const dir = mkdtempSync(join(tmpdir(), "visual-names-"));
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.email=a@b.c",
        "-c",
        "user.name=n",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir },
    );
    expect(result.exitCode).toBe(0);
    return result.stdout.toString();
  };
  try {
    git("init", "-q");
    writeFileSync(join(dir, "keep.txt"), "x");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    mkdirSync(join(dir, "apps/web/public"), { recursive: true });
    writeFileSync(join(dir, "apps/web/public/café.png"), "x");
    git("add", ".");
    git("commit", "-q", "-m", "head");
    const listed = git(
      ...`diff ${flags}`.trim().split(/\s+/),
      "HEAD~1",
      "HEAD",
    );
    expect(parseChangedFiles(listed)).toEqual(["apps/web/public/café.png"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
