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

/** The tray menu: each project under where it stands, then New project and Quit. */
export function trayMenu(
  feed: NotificationFeed | undefined,
  actions: {
    openProject: (projectId: string) => void;
    newProject: () => void;
    quit: () => void;
  },
): MenuItemConstructorOptions[] {
  const menu: MenuItemConstructorOptions[] = [];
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
  if (menu.length > 0) menu.push({ type: "separator" });
  menu.push(
    { label: "New project", click: actions.newProject },
    { type: "separator" },
    { label: "Quit Builder", click: actions.quit },
  );
  return menu;
}

/**
 * The tray's words (the whole item on macOS; elsewhere the icon's hover text), with a count of the
 * projects that need the person, of those they asked to hear about.
 */
export function trayTitle(feed: NotificationFeed | undefined): string {
  const count = (feed ? wanted(feed) : []).filter(({ state }) =>
    needsYou(state),
  ).length;
  return count === 0 ? "Builder" : `Builder ● ${count}`;
}
