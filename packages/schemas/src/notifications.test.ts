import { expect, test } from "bun:test";
import { feed, standing } from "./notifications.fixtures.ts";
import {
  DEFAULT_NOTIFICATIONS,
  feedFor,
  notices,
  place,
  notifyAbout,
  waiting,
  wanted,
} from "./notifications.ts";

test("by default every project is wanted", () => {
  const all = feed([
    standing("a", "question", "Who can use it?"),
    standing("b", "approval", "Requirements"),
    standing("c", "error", "The build failed"),
    standing("d", "working", "Design"),
    standing("e", "done"),
  ]);
  expect(wanted(all).map((project) => project.projectId)).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
  ]);
  expect(notices(all).map((notice) => notice.projectId)).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
  ]);
});

test("work under way is wanted once steps are on, and says something only when a step completes", () => {
  const quiet = feed([standing("a", "working")], { what: ["step"] });
  expect(wanted(quiet)).toHaveLength(1);
  expect(notices(quiet)).toEqual([]);
  expect(
    notices(feed([standing("a", "working", "Design")], { what: ["step"] })),
  ).toHaveLength(1);
});

test("a finished task says how Builder's reply starts, and a project without a name shows Builder", () => {
  const said = (project: ReturnType<typeof standing>) =>
    notices(feed([project])).map(({ title, body }) => [title, body]);
  expect(said(standing("Shop", "done", "The page is ready."))).toEqual([
    ["Shop", "The page is ready."],
  ]);
  expect(said(standing("New Project", "done"))).toEqual([["Builder", "Done"]]);
});

function recorder() {
  const log: string[] = [];
  const sync = place("computer", ({ id }) => {
    log.push(`show ${id}`);
    return () => log.push(`remove ${id}`);
  });
  return { log, sync };
}

test("a place shows what is new, removes what is gone, and ignores a repeat", () => {
  const { log, sync } = recorder();
  const asks = feed([standing("a", "question", "Who can use it?")]);
  sync(asks);
  sync(asks);
  expect(log).toEqual(["show a:question:Who can use it?"]);
  // News of the same project replaces its earlier news: the old goes before the new shows.
  const failed = [standing("a", "error", "The build failed")];
  sync(feed(failed));
  // A place that is turned off shows nothing, and neither does one whose person signed out.
  sync(feed(failed, { where: ["builder"] }));
  sync(feed(failed));
  sync(undefined);
  expect(log).toEqual([
    "show a:question:Who can use it?",
    "remove a:question:Who can use it?",
    "show a:error:The build failed",
    "remove a:error:The build failed",
    "show a:error:The build failed",
    "remove a:error:The build failed",
  ]);
});

test("the count is of the projects that wait on the person, of those they hear about", () => {
  const all = [
    standing("a", "approval"),
    standing("b", "error"),
    standing("c", "working"),
  ];
  expect(waiting(undefined)).toBe(0);
  expect(waiting(feed(all))).toBe(2);
  expect(waiting(feed(all, { what: ["failed"] }))).toBe(1);
  // Work under way is heard of once steps are on, but it does not wait on the person.
  expect(waiting(feed(all, { what: ["decision", "failed", "step"] }))).toBe(2);
  // An answer that arrived is a project that is done.
  expect(
    wanted(feed([standing("d", "done")], { what: ["answer"] })),
  ).toHaveLength(1);
  // A place the person turned off has no feed, so it counts and shows nothing.
  expect(waiting(feedFor(feed(all, { where: ["computer"] }), "builder"))).toBe(
    0,
  );
  expect(waiting(feedFor(feed(all), "builder"))).toBe(2);
});

test("a notice that appears while the person is here never pops up, unless they asked for always", () => {
  const { log, sync } = recorder();
  const asks = [standing("a", "question", "Who can use it?")];
  sync(feed(asks, { here: true }));
  // They leave while it still stands, and later it is answered: nothing to show, nothing to remove.
  sync(feed(asks));
  sync(feed([]));
  expect(log).toEqual([]);
  sync(feed(asks, { here: true, when: "always" }));
  expect(log).toEqual(["show a:question:Who can use it?"]);
});

test("a place is on while it tells of any kind, and off once it tells of none", () => {
  const on = notifyAbout("browser", ["failed"], DEFAULT_NOTIFICATIONS);
  expect(on.what).toEqual(["failed"]);
  expect(on.where).toContain("browser");
  expect(notifyAbout("browser", [], on)).toEqual({
    ...on,
    where: ["builder", "computer"],
  });
});
