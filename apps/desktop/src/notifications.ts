import {
  app as electronApp,
  BrowserWindow,
  ipcMain,
  Menu,
  Notification,
  session,
  Tray,
  type NativeImage,
} from "electron";
import {
  place,
  type NotificationFeed,
  type ProjectState,
} from "@corbits-builder/schemas/notifications";
import { FOLLOW_WORKSPACE_CHANNEL } from "./commands.ts";
import { followFeed } from "./feed.ts";
import { trayCount, trayMenu, trayTitle } from "./tray-menu.ts";

/** The menu bar item and the system's notifications, drawn from the feed of the workspace the page has open. */
export function installNotifications(app: {
  origin: () => string | undefined;
  icon: NativeImage;
  openProject: (projectId: string) => void;
  newProject: () => void;
  openSettings: () => void;
  /** The mark a menu row carries for a project that needs the person. */
  marks?: Partial<Record<ProjectState, NativeImage>>;
}): void {
  const mac = process.platform === "darwin";
  const actions = { ...app, quit: () => electronApp.quit() };
  let drawn: string | undefined;
  let latest: NotificationFeed | undefined;
  let stop: (() => void) | undefined;

  // The macOS menu bar takes a glyph in its own size; the other trays take the app's icon.
  const tray = new Tray(
    mac ? app.icon : app.icon.resize({ width: 32, height: 32 }),
  );
  // Windows opens a tray menu on the right button only.
  if (process.platform === "win32")
    tray.on("click", () => tray.popUpContextMenu());
  const drawTray = () => {
    const closed = BrowserWindow.getAllWindows().every((window) =>
      window.isDestroyed(),
    );
    const menu = trayMenu(latest, closed, actions, app.marks);
    const count = trayCount(latest);
    // A click is lost when its menu is replaced at that moment, and on Linux a tooltip
    // replaces the menu too, so only a changed tray is drawn.
    const drawing = JSON.stringify([menu, count]);
    if (drawing === drawn) return;
    drawn = drawing;
    tray.setContextMenu(Menu.buildFromTemplate(menu));
    // Beside the glyph the menu bar shows the count alone.
    if (mac) tray.setTitle(count === 0 ? "" : String(count));
    else tray.setToolTip(trayTitle(latest));
  };
  drawTray();
  // "Open Builder" is in the menu only while every window is closed.
  electronApp.on("browser-window-created", (_event, window) => {
    drawTray();
    window.on("closed", drawTray);
  });

  const sync = place(
    ({ title, body, projectId }) => {
      const shown = new Notification({ title, body });
      shown.on("click", () => app.openProject(projectId));
      shown.show();
      return shown;
    },
    (shown) => shown.close(),
  );

  ipcMain.on(FOLLOW_WORKSPACE_CHANNEL, (_event, tenantId: unknown) => {
    const origin = app.origin();
    stop?.();
    stop = undefined;
    if (typeof tenantId !== "string" || origin === undefined) {
      // Signed out: a workspace the person left must not stay on show.
      latest = undefined;
      drawTray();
      sync(undefined);
      return;
    }
    const url = `${origin}/api/tenants/${encodeURIComponent(tenantId)}/notifications`;
    stop = followFeed({
      fetch: (address, init) => session.defaultSession.fetch(address, init),
      url,
      onFeed: (feed) => {
        latest = feed;
        drawTray();
        // The server may not have heard yet that a window is being looked at.
        const here = feed.here || BrowserWindow.getFocusedWindow() !== null;
        sync(
          feed.preferences.where.includes("computer")
            ? { ...feed, here }
            : undefined,
        );
      },
    });
  });
}
