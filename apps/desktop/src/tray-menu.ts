import type { MenuItemConstructorOptions, NativeImage } from "electron";
import {
  needsYou,
  said,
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

/** A menu is as wide as its longest row, so a long title or question ends in an ellipsis. */
function short(words: string, most: number): string {
  return words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words;
}

/**
 * The tray menu: Open Builder while every window is closed, each project under where it stands
 * with what it says in a second line, New project, Settings and Quit. A project that needs the
 * person carries its mark where the system gave one.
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
  marks: Partial<Record<ProjectState, NativeImage>> = {},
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
      ...projects.map(({ projectId, title, state, text }) => {
        // Under "Done" the line would say Done again.
        const line = state === "done" ? undefined : said({ state, text });
        const mark = marks[state];
        return {
          id: projectId,
          label: short(title, 48),
          ...(line !== undefined && { sublabel: short(line, 64) }),
          ...(mark !== undefined && { icon: mark }),
          click: () => actions.openProject(projectId),
        };
      }),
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
