import {
  app as electronApp,
  BrowserWindow,
  ipcMain,
  screen,
  type Tray,
} from "electron";
import { TRAY_PANEL_CHANNEL } from "./commands.ts";
import { dress, MATERIALS, type Material } from "./glass.ts";
import { panelPosition, panelRequest } from "./tray-panel-rules.ts";

const WIDTH = 360;
/** The height until the page has measured itself. */
const FIRST_HEIGHT = 320;
/** The corner of a menu on macOS 26, in points. */
const RADIUS = 16;
/** How long after the panel closed a press on the tray item still counts as the press that closed it. */
const SAME_PRESS_MS = 200;

let panel: BrowserWindow | undefined;
/** Which look the panel has. While one is being chosen, keys 1 to 5 in the open panel switch it. */
let material: Material = "glass";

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
    console.info(`Tray panel material: ${material}`);
    dress(window, material, RADIUS);
  });
  void load(window, url);
  return window;
}

/** Makes a click on the macOS menu bar item show and hide the panel. */
export function installTrayPanel(
  tray: Tray,
  app: {
    origin: () => string | undefined;
    preload: string;
    openBuilder: () => void;
    openProject: (projectId: string) => void;
    newProject: () => void;
    openSettings: () => void;
    quit: () => void;
  },
): void {
  let hiddenAt = 0;
  let closing = false;

  const hide = () => {
    if (!panel?.isVisible()) return;
    hiddenAt = Date.now();
    panel.hide();
  };

  const open = (): BrowserWindow | undefined => {
    const origin = app.origin();
    if (origin === undefined) return undefined;
    const created = createPanel(`${origin}/?view=tray`, app.preload);
    created.on("blur", hide);
    created.on("closed", () => {
      panel = undefined;
    });
    created.webContents.on("before-input-event", (_event, input) => {
      if (input.type !== "keyDown") return;
      if (input.key === "Escape") hide();
      const picked = MATERIALS[Number(input.key) - 1];
      if (picked === undefined) return;
      // A material cannot be taken off a window, so the panel is made again with the other one.
      material = picked;
      created.once("closed", show);
      created.destroy();
    });
    return created;
  };

  const show = () => {
    panel ??= open();
    if (panel === undefined) return;
    const item = tray.getBounds();
    const { workArea } = screen.getDisplayNearestPoint({
      x: Math.round(item.x + item.width / 2),
      y: item.y,
    });
    const { width, height } = panel.getBounds();
    const { x, y } = panelPosition(item, { width, height }, workArea);
    panel.setBounds({ x, y, width, height });
    panel.show();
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

  ipcMain.on(TRAY_PANEL_CHANNEL, (event, message: unknown) => {
    if (panel === undefined || event.sender !== panel.webContents) return;
    const request = panelRequest(message);
    if (request === undefined) return;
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
