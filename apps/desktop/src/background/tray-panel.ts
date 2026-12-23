import {
  app as electronApp,
  BrowserWindow,
  ipcMain,
  screen,
  type Tray,
} from "electron";
import type { NotificationFeed } from "@corbits-builder/schemas/notifications";
import { TRAY_FEED_CHANNEL, TRAY_PANEL_CHANNEL } from "../commands.ts";
import { dress } from "./glass.ts";
import type { Answer, TrayActions } from "./tray-menu.ts";
import { panelPosition, panelRequest } from "./tray-panel-rules.ts";

const WIDTH = 360;
/** The height until the page has measured itself. */
const FIRST_HEIGHT = 320;
/**
 * An estimate of a menu's corner on macOS 26, in points, used on every release. Check it against a
 * capture of a system menu bar menu there. `windowCornerRadius` measures title bar windows instead.
 */
const RADIUS = 16;
/** How long after the panel closed a press on the tray item still counts as the press that closed it. */
const SAME_PRESS_MS = 200;

let panel: BrowserWindow | undefined;

/** Builder's own windows. The tray's panel is a window to Electron, but not to the person. */
export function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => window !== panel && !window.isDestroyed(),
  );
}

/** The one of Builder's own windows the person is in. */
export function focusedAppWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  return focused === null || focused === panel ? undefined : focused;
}

/** Shows the panel, when there is one, the feed the app holds; undefined once signed out. */
export function sendFeed(feed: NotificationFeed | undefined): void {
  panel?.webContents.send(TRAY_FEED_CHANNEL, feed);
}

async function load(window: BrowserWindow, url: string): Promise<void> {
  try {
    await window.loadURL(url);
  } catch {
    // The next click tries again with a new panel; an empty one would stay empty.
    if (!window.isDestroyed()) window.destroy();
  }
}

function createPanel(url: string, preload: string): BrowserWindow {
  const window = new BrowserWindow({
    // A macOS panel takes the keyboard without making Builder the active app, so the app's other
    // windows stay where they are.
    type: "panel",
    width: WIDTH,
    height: FIRST_HEIGHT,
    title: "Builder",
    show: false,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload,
    },
  });
  window.excludedFromShownWindowsMenu = true;
  window.setAlwaysOnTop(true, "pop-up-menu");
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    // Without this Electron turns Builder into an app with no Dock icon.
    skipTransformProcessType: true,
  });
  // The material goes behind the page once the page is there.
  window.webContents.once("did-finish-load", () => {
    dress(window, RADIUS);
  });
  void load(window, url);
  return window;
}

/** Makes a click on the macOS menu bar item show and hide the panel. */
export function installTrayPanel(
  tray: Tray,
  app: TrayActions & {
    origin: () => string | undefined;
    preload: string;
    /** Sends the panel the feed it starts with. */
    tellPanel: () => void;
    answer: Answer;
  },
): void {
  let hiddenAt = 0;
  let closing = false;

  const hide = () => {
    if (!panel?.isVisible()) return;
    hiddenAt = Date.now();
    panel.hide();
  };

  const reveal = (window: BrowserWindow) => {
    const item = tray.getBounds();
    const { workArea } = screen.getDisplayNearestPoint({
      x: Math.round(item.x + item.width / 2),
      y: item.y,
    });
    const { width, height } = window.getBounds();
    const { x, y } = panelPosition(item, { width, height }, workArea);
    window.setBounds({ x, y, width, height });
    window.show();
  };

  const open = (): BrowserWindow | undefined => {
    const origin = app.origin();
    if (origin === undefined) return undefined;
    const created = createPanel(`${origin}/?view=tray`, app.preload);
    // Shown any earlier, it would be an empty, transparent window.
    created.webContents.once("did-finish-load", () => {
      reveal(created);
    });
    created.on("blur", hide);
    created.on("closed", () => {
      panel = undefined;
    });
    created.webContents.on("before-input-event", (_event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") hide();
    });
    return created;
  };

  const show = () => {
    if (panel === undefined) panel = open();
    else if (!panel.webContents.isLoadingMainFrame()) reveal(panel);
  };

  // Otherwise the second of two quick clicks is reported as a double click and does nothing.
  tray.setIgnoreDoubleClickEvents(true);
  // A press on the item can take the focus from an open panel, which hides it before the click
  // arrives; the click would then open it again. So the press decides what its click does.
  tray.on("mouse-down", () => {
    closing =
      panel?.isVisible() === true || Date.now() - hiddenAt < SAME_PRESS_MS;
  });
  tray.on("click", () => {
    if (closing) hide();
    else show();
    closing = false;
  });

  ipcMain.handle(TRAY_PANEL_CHANNEL, (event, message: unknown) => {
    if (panel === undefined || event.sender !== panel.webContents) return;
    const request = panelRequest(message);
    if (request === undefined) return;
    if (request.do === "feed") {
      app.tellPanel();
      return;
    }
    if (request.do === "answer")
      return app.answer(request.projectId, request.choice, request.label);
    if (request.do === "resize") {
      panel.setBounds({ ...panel.getBounds(), height: request.height });
      return;
    }
    hide();
    if (request.do === "quit") {
      app.quit();
      return;
    }
    if (request.do === "open") app.openProject(request.projectId);
    else if (request.do === "show") app.openBuilder();
    else if (request.do === "new") app.newProject();
    else app.openSettings();
    // The panel left another app active, and the window just asked for belongs in front of it.
    electronApp.focus({ steal: true });
  });
}
