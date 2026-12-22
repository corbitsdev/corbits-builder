import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions, NativeImage } from "electron";
import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type ProjectState,
} from "@corbits-builder/schemas/notifications";
import { trayCount, trayMenu, trayTitle } from "./tray-menu.ts";

const feed = (...states: ProjectState[]): NotificationFeed => ({
  projects: states.map((state) => ({
    projectId: `p-${state}`,
    title: `The ${state} project`,
    state,
  })),
  preferences: DEFAULT_NOTIFICATIONS,
  here: false,
});

const ignore = {
  openProject: () => {},
  newProject: () => {},
  openSettings: () => {},
  quit: () => {},
};

const labels = (menu: MenuItemConstructorOptions[]) =>
  menu.map((item) => item.label ?? item.type);

const FOOTER = [
  "New project",
  "separator",
  "Settings…",
  "separator",
  "Quit Builder",
];

test("projects are listed under where they stand", () => {
  const menu = trayMenu(feed("done", "working", "question"), false, ignore);
  expect(labels(menu)).toEqual([
    "Needs you",
    "The question project",
    "Working",
    "The working project",
    "Done",
    "The done project",
    "separator",
    ...FOOTER,
  ]);
  expect(menu[0]?.enabled).toBe(false);
});

test("a section with no project is left out", () => {
  expect(labels(trayMenu(feed("working"), false, ignore))).toEqual([
    "Working",
    "The working project",
    "separator",
    ...FOOTER,
  ]);
  expect(labels(trayMenu(feed(), false, ignore))).toEqual(FOOTER);
  expect(labels(trayMenu(undefined, false, ignore))).toEqual(FOOTER);
});

test("a row says where its project stands, and long words are cut", () => {
  const long = feed("question", "approval", "working", "done");
  long.projects[0] = {
    projectId: "p-question",
    title:
      "i would love to create an app to help me track taking care of my dog",
    state: "question",
    text: "What kind of app would you like for tracking the care of your dog every day?",
  };
  long.projects[1] = { ...long.projects[1]!, text: "Product brief" };
  const mark = {} as NativeImage;
  const rows = trayMenu(long, false, ignore, { question: mark }).filter(
    ({ id }) => id !== undefined,
  );
  expect(
    rows.map(({ label, sublabel, icon }) => [label, sublabel, icon]),
  ).toEqual([
    [
      "i would love to create an app to help me track…",
      "What kind of app would you like for tracking the care of your d…",
      mark,
    ],
    ["The approval project", "Approve Product brief", undefined],
    ["The working project", undefined, undefined],
    ["The done project", undefined, undefined],
  ]);
});

test("Open Builder comes first while every window is closed", () => {
  expect(labels(trayMenu(feed("working"), true, ignore))).toEqual([
    "Open Builder",
    "separator",
    "Working",
    "The working project",
    "separator",
    ...FOOTER,
  ]);
  expect(labels(trayMenu(undefined, true, ignore))).toEqual([
    "Open Builder",
    "separator",
    ...FOOTER,
  ]);
});

test("each item does what it says", () => {
  const calls: string[] = [];
  const menu = trayMenu(feed("approval"), true, {
    openProject: (projectId) => calls.push(projectId),
    newProject: () => calls.push("new"),
    openSettings: () => calls.push("settings"),
    quit: () => calls.push("quit"),
  });
  for (const item of menu) (item.click as (() => void) | undefined)?.();
  expect(calls).toEqual(["new", "p-approval", "new", "settings", "quit"]);
});

test("the count is of the projects that need the person, of those they hear about", () => {
  expect(trayCount(undefined)).toBe(0);
  expect(trayCount(feed("working", "done"))).toBe(0);
  expect(trayCount(feed("approval", "error", "working"))).toBe(2);
  expect(trayTitle(0)).toBe("Builder");
  expect(trayTitle(2)).toBe("Builder ● 2");
  const muted = feed("approval", "error");
  muted.preferences = { ...DEFAULT_NOTIFICATIONS, what: ["failed"] };
  expect(trayCount(muted)).toBe(1);
});
