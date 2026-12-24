import { test, expect } from "bun:test";
import {
  counts,
  gaps,
  html,
  REPORT_VERSION,
  type Pair,
  type Report,
  type Selection,
} from "./report.ts";

const pair = (
  id: string,
  status: Pair["status"],
  pixels = 0,
  variant = "desktop-light",
): Pair => ({
  id,
  variant,
  status,
  pixels,
  anyPixels: pixels,
  total: 1000,
  before:
    status === "added" || status === "unchanged" ? null : `before/${id}.png`,
  after:
    status === "removed" || status === "unchanged" ? null : `after/${id}.png`,
  diff: status === "changed" || status === "subtle" ? `diff/${id}.png` : null,
});

const selection = (over: Partial<Selection> = {}): Selection => ({
  playOmitted: 0,
  leftOut: [],
  unfollowed: [],
  unfollowedTotal: 0,
  ...over,
});

const report = (over: Partial<Report> = {}): Report => ({
  version: REPORT_VERSION,
  base: "a".repeat(40),
  head: "b".repeat(40),
  startedAt: "2026-12-22T00:00:00.000Z",
  seconds: 12.34,
  browser: "156",
  pairs: [],
  failures: [],
  skipped: [],
  warnings: [],
  selection: selection(),
  ...over,
});

test("the report counts each kind of pair", () => {
  expect(
    counts([
      pair("a", "changed", 5),
      pair("b", "unchanged"),
      pair("c", "unchanged"),
      pair("f", "subtle"),
      pair("d", "added"),
      pair("e", "removed"),
    ]),
  ).toEqual({
    changed: 1,
    subtle: 1,
    unchanged: 2,
    added: 1,
    removed: 1,
  });
});

test("each difference shows its images, and unchanged stories are not listed", () => {
  const page = html(
    report({
      pairs: [
        pair("changed", "changed", 9),
        pair("new", "added"),
        pair("gone", "removed"),
        pair("same", "unchanged"),
      ],
    }),
    (path) => `src:${path}`,
  );
  const sources = [...page.matchAll(/src="src:([^"]+)"/g)].map((m) => m[1]);
  expect(sources).toEqual([
    "before/changed.png",
    "after/changed.png",
    "diff/changed.png",
    "after/new.png",
    "before/gone.png",
  ]);
  expect(page).not.toContain("<code>same</code>");
});

test("failures, skips and warnings are listed, and everything is escaped", () => {
  const page = html(
    report({
      failures: [
        {
          revision: "after",
          id: "broken",
          variant: "mobile-light",
          message: "<b>boom</b>",
        },
      ],
      skipped: [
        { revision: "before", id: "dark--only", variant: "desktop-light" },
      ],
      warnings: ["flat is a single colour"],
    }),
    (path) => path,
  );
  expect(page).toContain("&lt;b&gt;boom&lt;/b&gt;");
  expect(page).not.toContain("<b>boom</b>");
  expect(page).toContain("dark--only");
  expect(page).toContain("flat is a single colour");
  expect(page).toContain(`v${REPORT_VERSION}`);
});

test("each thing the selection could not cover is one gap", () => {
  expect(gaps(selection())).toEqual([]);
  const found = gaps(
    selection({
      playOmitted: 2,
      leftOut: [],
      unfollowed: ["apps/web/public/a.svg"],
      unfollowedTotal: 4,
      graphError: "boom",
    }),
  );
  expect(found).toHaveLength(3);
  expect(found.join("\n")).toContain("apps/web/public/a.svg, and 3 more");
});

test("the skipped list starts closed and shows how many it holds", () => {
  const page = html(
    report({
      skipped: [{ revision: "after", id: "a--dark", variant: "desktop-light" }],
    }),
    (path) => path,
  );
  expect(page).toContain(
    "<details><summary>Skipped, not compared (1)</summary><ul><li>a--dark",
  );
});
