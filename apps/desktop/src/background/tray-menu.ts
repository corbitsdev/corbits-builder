import type { MenuItemConstructorOptions } from "electron";
import {
  sections,
  type NotificationFeed,
  type ProjectStanding,
} from "@corbits-builder/schemas/notifications";

/** An open question that takes one of its options as the answer. */
export type Choice = NonNullable<ProjectStanding["choice"]>;

/** Sends an answer; resolves to whether it was sent, and what a failure looks like is the caller's to say. */
export type Answer = (
  projectId: string,
  choice: Choice,
  label: string,
) => Promise<boolean>;

/** What the native menu and the macOS panel both let the person do. */
export type TrayActions = {
  /** Brings Builder's window forward, or opens one when every window is closed. */
  openBuilder: () => void;
  openProject: (projectId: string) => void;
  newProject: () => void;
  openSettings: () => void;
  quit: () => void;
};

/** A menu is as wide as its longest row, so a long title or question ends in an ellipsis. */
function short(words: string, most: number): string {
  return words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words;
}

/** The tray's menu as a template, so a menu that did not change is not drawn again. */
export function trayMenu(
  feed: NotificationFeed | undefined,
  closed: boolean,
  actions: TrayActions & {
    answer: (projectId: string, choice: Choice, label: string) => void;
  },
): MenuItemConstructorOptions[] {
  const menu: MenuItemConstructorOptions[] = closed
    ? [
        { label: "Open Builder", click: actions.openBuilder },
        { type: "separator" },
      ]
    : [];
  const before = menu.length;
  for (const { label, rows } of sections(feed?.projects)) {
    menu.push(
      { label, enabled: false },
      ...rows.map(({ projectId, title, line, text, choice }) => {
        const open = () => actions.openProject(projectId);
        return {
          id: projectId,
          label: short(title, 48),
          ...(line !== undefined && { sublabel: short(line, 64) }),
          ...(choice === undefined
            ? { click: open }
            : {
                submenu: [
                  // The row's second line is cut short, and the person answers what they read.
                  { label: text ?? title, enabled: false },
                  ...choice.options.map((option) => ({
                    label: option.label,
                    click: () =>
                      actions.answer(projectId, choice, option.label),
                  })),
                  { type: "separator" as const },
                  { label: "Open project", click: open },
                ],
              }),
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

/** The words shown when the pointer rests on the tray's icon, for that count. */
export function trayTitle(count: number): string {
  return count === 0 ? "Builder" : `Builder ● ${count}`;
}
