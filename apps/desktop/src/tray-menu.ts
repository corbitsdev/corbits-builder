import type { MenuItemConstructorOptions } from "electron";
import {
  needsYou,
  wanted,
  type NotificationFeed,
  type ProjectState,
} from "@corbits-builder/schemas/notifications";

const SECTIONS: readonly [
  label: string,
  holds: (state: ProjectState) => boolean,
][] = [
  ["Needs you", needsYou],
  ["Working", (state) => state === "working"],
  ["Done", (state) => state === "done"],
];

/**
 * The tray menu: Open Builder while every window is closed, each project under where it stands,
 * New project, Settings and Quit.
 */
export function trayMenu(
  feed: NotificationFeed | undefined,
  closed: boolean,
  actions: {
    openProject: (projectId: string) => void;
    newProject: () => void;
    openSettings: () => void;
    quit: () => void;
  },
): MenuItemConstructorOptions[] {
  const menu: MenuItemConstructorOptions[] = closed
    ? [
        { label: "Open Builder", click: actions.newProject },
        { type: "separator" },
      ]
    : [];
  const before = menu.length;
  for (const [label, holds] of SECTIONS) {
    const projects = (feed?.projects ?? []).filter(({ state }) => holds(state));
    if (projects.length === 0) continue;
    menu.push(
      { label, enabled: false },
      ...projects.map(({ projectId, title }) => ({
        id: projectId,
        label: title,
        click: () => actions.openProject(projectId),
      })),
    );
  }
  if (menu.length > before) menu.push({ type: "separator" });
  menu.push(
    { label: "New project", click: actions.newProject },
    { type: "separator" },
    { label: "Settings…", click: actions.openSettings },
    { type: "separator" },
    { label: "Quit Builder", click: actions.quit },
  );
  return menu;
}

/** How many projects need the person, of those they asked to hear about. */
export function trayCount(feed: NotificationFeed | undefined): number {
  return (feed ? wanted(feed) : []).filter(({ state }) => needsYou(state))
    .length;
}

/** The words shown when the pointer rests on the tray's icon. */
export function trayTitle(feed: NotificationFeed | undefined): string {
  const count = trayCount(feed);
  return count === 0 ? "Builder" : `Builder ● ${count}`;
}
