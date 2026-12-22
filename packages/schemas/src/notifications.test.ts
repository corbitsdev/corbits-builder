import { expect, test } from "bun:test";
import {
  DEFAULT_NOTIFICATIONS,
  notices,
  place,
  wanted,
  type NotificationFeed,
  type ProjectStanding,
} from "./notifications.ts";

const standing = (
  projectId: string,
  state: ProjectStanding["state"],
  text?: string,
): ProjectStanding => ({
  projectId,
  title: projectId,
  state,
  ...(text === undefined ? {} : { text }),
});

const feed = (
  projects: ProjectStanding[],
  rest: Partial<NotificationFeed["preferences"]> & { here?: boolean } = {},
): NotificationFeed => {
  const { here = false, ...preferences } = rest;
  return {
    projects,
    preferences: { ...DEFAULT_NOTIFICATIONS, ...preferences },
    here,
  };
};

test("by default only a project that waits on the person is wanted", () => {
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
  ]);
  expect(notices(all).map((notice) => notice.body)).toEqual([
    "Who can use it?",
    "Approve Requirements",
    "The build failed",
  ]);
});

test("work under way is wanted once steps are on, and says something only when a step completes", () => {
  const quiet = feed([standing("a", "working")], { what: ["step"] });
  expect(wanted(quiet)).toHaveLength(1);
  expect(notices(quiet)).toEqual([]);
  expect(
    notices(feed([standing("a", "working", "Design")], { what: ["step"] })),
  ).toEqual([
    {
      id: "a:working:Design",
      projectId: "a",
      title: "a",
      body: "Design is done",
    },
  ]);
});

function recorder() {
  const log: string[] = [];
  const sync = place(
    "computer",
    (notice) => {
      log.push(`show ${notice.id}`);
      return notice.id;
    },
    (id) => log.push(`remove ${id}`),
  );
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
