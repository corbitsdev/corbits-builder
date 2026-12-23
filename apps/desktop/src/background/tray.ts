import { app as electronApp, Menu, Tray, type NativeImage } from "electron";
import {
  waiting,
  type NotificationFeed,
  type Target,
} from "@corbits-builder/schemas/notifications";
import {
  trayMenu,
  trayTitle,
  type Answer,
  type Choice,
  type TrayActions,
} from "./tray-menu.ts";
import { appWindows, installTrayPanel, sendFeed } from "./tray-panel.ts";

/**
 * The tray's item as a target of the feed: the count, the menu of the projects by where they
 * stand, and on macOS the panel a click opens.
 */
export function trayTarget(
  app: Omit<TrayActions, "quit"> & {
    origin: () => string | undefined;
    icon: NativeImage;
    preload: string;
    answer: Answer;
  },
): Target {
  const mac = process.platform === "darwin";
  const actions = {
    ...app,
    answer: async (projectId: string, choice: Choice, label: string) => {
      // The menu has closed, so the question is shown where it can still be answered.
      if (!(await app.answer(projectId, choice, label)))
        app.openProject(projectId);
    },
    quit: () => electronApp.quit(),
  };
  let drawn: string | undefined;
  /** What it was last told. Unset at launch: no page has yet named a workspace or said there is none. */
  let told: { feed: NotificationFeed | undefined } | undefined;

  // The macOS menu bar takes a glyph in its own size; the other trays take the app's icon.
  const tray = new Tray(
    mac ? app.icon : app.icon.resize({ width: 32, height: 32 }),
  );
  // Only macOS keeps the app running with every window closed, so only there is Builder to open.
  const currentMenu = () =>
    trayMenu(told?.feed, mac && appWindows().length === 0, actions);
  /** Beside the glyph the macOS menu bar shows the count alone. */
  const drawTitle = () => {
    const count = waiting(told?.feed);
    const title = count === 0 ? "" : String(count);
    if (title === drawn) return;
    drawn = title;
    tray.setTitle(title);
  };
  const drawMenu = () => {
    const menu = currentMenu();
    const count = waiting(told?.feed);
    // A click is lost when its menu is replaced at that moment, and on Linux a tooltip
    // replaces the menu too, so only a changed tray is drawn.
    // The question ids are compared too: a click answers the question its menu was drawn for,
    // and the next question can look the same.
    const questions = (told?.feed?.projects ?? []).map(
      ({ choice }) => choice?.questionId,
    );
    const drawing = JSON.stringify([menu, count, questions]);
    if (drawing === drawn) return;
    drawn = drawing;
    tray.setContextMenu(Menu.buildFromTemplate(menu));
    tray.setToolTip(trayTitle(count));
  };
  const draw = mac ? drawTitle : drawMenu;
  draw();
  // Windows opens the menu on a right click and leaves a double-click to the app.
  if (process.platform === "win32") tray.on("double-click", app.openBuilder);
  if (mac) {
    installTrayPanel(tray, {
      ...actions,
      answer: app.answer,
      // Not told yet is not signed out, so a panel that opens then hears nothing.
      tellPanel: () => {
        if (told) sendFeed(told.feed);
      },
    });
    // macOS opens a menu that is set on the item on the left click too, which is the panel's, so
    // the menu is only popped up. It keeps Quit in reach when the panel's page does not load.
    tray.on("right-click", () =>
      tray.popUpContextMenu(Menu.buildFromTemplate(currentMenu())),
    );
  }

  return (feed) => {
    told = { feed };
    draw();
    sendFeed(feed);
  };
}
