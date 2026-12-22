import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import {
  DEFAULT_NOTIFICATIONS,
  type NotificationFeed,
  type ProjectState,
} from "@corbits-builder/schemas/notifications";
import { trayMenu, trayTitle } from "./tray-menu.ts";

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
  quit: () => {},
};

const labels = (menu: MenuItemConstructorOptions[]) =>
  menu.map((item) => item.label ?? item.type);

const FOOTER = ["New project", "separator", "Quit Builder"];

test("projects are listed under where they stand", () => {
  const menu = trayMenu(feed("done", "working", "question"), ignore);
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
  expect(labels(trayMenu(feed("working"), ignore))).toEqual([
    "Working",
    "The working project",
    "separator",
    ...FOOTER,
  ]);
  expect(labels(trayMenu(feed(), ignore))).toEqual(FOOTER);
  expect(labels(trayMenu(undefined, ignore))).toEqual(FOOTER);
});

test("each item does what it says", () => {
  const calls: string[] = [];
  const menu = trayMenu(feed("approval"), {
    openProject: (projectId) => calls.push(projectId),
    newProject: () => calls.push("new"),
    quit: () => calls.push("quit"),
  });
  for (const item of menu) (item.click as (() => void) | undefined)?.();
  expect(calls).toEqual(["p-approval", "new", "quit"]);
});

test("the title counts the projects that need the person, of those they hear about", () => {
  expect(trayTitle(undefined)).toBe("Builder");
  expect(trayTitle(feed("working", "done"))).toBe("Builder");
  expect(trayTitle(feed("approval", "error", "working"))).toBe("Builder ● 2");
  const muted = feed("approval", "error");
  muted.preferences = { ...DEFAULT_NOTIFICATIONS, what: ["failed"] };
  expect(trayTitle(muted)).toBe("Builder ● 1");
});
