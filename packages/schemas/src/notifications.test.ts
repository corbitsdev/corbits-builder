import { expect, test } from "bun:test";
import { feed, standing } from "./notifications.fixtures.ts";
import {
  place,
  SwitchedNotifications,
  type NotificationPreferences,
  waiting,
} from "./notifications.ts";

const EVERY_STATE = [
  standing("a", "question", "Who can use it?"),
  standing("b", "approval", "Requirements"),
  standing("c", "error", "The build failed"),
  standing("d", "working", "Design"),
  standing("e", "done"),
];

test.each([
  ["needed", ["a", "b", "c"]],
  ["finished", ["a", "b", "c", "e"]],
  ["never", []],
] as const)("the choice %s sends notifications of %p", (choice, sent) => {
  const shown: string[] = [];
  const show = place("computer", ({ projectId }) => void shown.push(projectId));
  show(feed(EVERY_STATE, { computer: choice }));
  expect(shown).toEqual([...sent]);
});

test("the desktop app starts with news of what is done too, and a browser starts off", () => {
  const shown: string[] = [];
  const note = (name: "computer" | "browser") =>
    place(name, ({ projectId }) => void shown.push(`${name} ${projectId}`));
  const [computer, browser] = [note("computer"), note("browser")];
  for (const show of [computer, browser]) show(feed(EVERY_STATE));
  expect(shown).toEqual([
    "computer a",
    "computer b",
    "computer c",
    "computer e",
  ]);
  // Each has its own choice.
  shown.length = 0;
  for (const show of [computer, browser])
    show(feed(EVERY_STATE, { computer: "never", browser: "needed" }));
  expect(shown).toEqual(["browser a", "browser b", "browser c"]);
});

test.each<[string[], string[], NotificationPreferences]>([
  [
    ["decision", "failed"],
    ["builder", "computer"],
    { computer: "needed", browser: "never" },
  ],
  [["failed"], ["computer"], { computer: "needed", browser: "never" }],
  [["answer"], ["computer"], { computer: "finished", browser: "never" }],
  [
    ["decision", "answer", "failed", "step"],
    ["computer", "browser"],
    { computer: "finished", browser: "finished" },
  ],
  [["decision"], ["browser"], { computer: "never", browser: "needed" }],
  // No choice sends steps alone, and nobody gets more than they left on.
  [["step"], ["computer", "browser"], { computer: "never", browser: "never" }],
  [["decision"], ["builder"], { computer: "never", browser: "never" }],
  [[], ["computer"], { computer: "never", browser: "never" }],
])("switches %p in %p become %p", (what, where, choices) => {
  expect(SwitchedNotifications({ what, where, when: "always" })).toEqual(
    choices,
  );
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
  sync(feed(failed, { computer: "never" }));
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

test("the count is of the projects that wait on the person, whatever they are sent", () => {
  expect(waiting(undefined)).toBe(0);
  expect(waiting(feed(EVERY_STATE, { computer: "never" }))).toBe(3);
  expect(waiting(feed(EVERY_STATE, { computer: "finished" }))).toBe(3);
});

test("a notice that appears while the person is here never pops up", () => {
  const { log, sync } = recorder();
  const asks = [standing("a", "question", "Who can use it?")];
  sync(feed(asks, { here: true }));
  // They leave while it still stands, and later it is answered: nothing to show, nothing to remove.
  sync(feed(asks));
  sync(feed([]));
  expect(log).toEqual([]);
});
