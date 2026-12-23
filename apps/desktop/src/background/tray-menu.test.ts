import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import type { ProjectState } from "@corbits-builder/schemas/notifications";
import { feed as feedOf } from "@corbits-builder/schemas/notifications.fixtures";
import { trayMenu } from "./tray-menu.ts";

const feed = (...states: ProjectState[]) =>
  feedOf(
    states.map((state) => ({ projectId: `p-${state}`, title: state, state })),
  );

const ignore = {
  openBuilder: () => {},
  openProject: () => {},
  answer: () => {},
  newProject: () => {},
  openSettings: () => {},
  quit: () => {},
};

const clickAll = (menu: MenuItemConstructorOptions[]) => {
  for (const item of menu) (item.click as (() => void) | undefined)?.();
};

test("projects are listed by where they stand, those that need the person first", () => {
  const menu = trayMenu(feed("done", "working", "question"), false, ignore);
  expect(menu.flatMap(({ id }) => id ?? [])).toEqual([
    "p-question",
    "p-working",
    "p-done",
  ]);
});

test("each item does its own thing, and Builder is opened only while every window is closed", () => {
  const calls: string[] = [];
  const actions = {
    ...ignore,
    openBuilder: () => calls.push("builder"),
    openProject: (projectId: string) => calls.push(projectId),
    newProject: () => calls.push("new"),
    openSettings: () => calls.push("settings"),
    quit: () => calls.push("quit"),
  };
  clickAll(trayMenu(feed("approval"), true, actions));
  expect(calls).toEqual(["builder", "p-approval", "new", "settings", "quit"]);
  calls.length = 0;
  clickAll(trayMenu(feed("approval"), false, actions));
  expect(calls).toEqual(["p-approval", "new", "settings", "quit"]);
});

test("a question with one choice is answered from its row", () => {
  const calls: unknown[][] = [];
  const asking = feed("question");
  const choice = {
    questionId: "q-1",
    promptId: "platform",
    options: [
      { label: "Web", description: "" },
      { label: "Phone", description: "" },
    ],
  };
  asking.projects[0] = { ...asking.projects[0]!, choice };
  const row = trayMenu(asking, false, {
    ...ignore,
    answer: (...given) => calls.push(given),
    openProject: (id) => calls.push(["open", id]),
  }).find(({ id }) => id === "p-question");
  clickAll(row?.submenu as MenuItemConstructorOptions[]);
  expect(calls).toEqual([
    ["p-question", choice, "Web"],
    ["p-question", choice, "Phone"],
    ["open", "p-question"],
  ]);
});
