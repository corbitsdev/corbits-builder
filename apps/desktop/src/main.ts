import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  session,
  shell,
  type MenuItemConstructorOptions,
  type NativeImage,
} from "electron";
import {
  APP_ICON_CHANNEL,
  DEFAULT_APP_ICON,
  isAppIcon,
  type AppIcon,
} from "./app-icon.ts";
import {
  COMMAND_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  type DesktopCommand,
} from "./commands.ts";
import { bunExecutable, interfaceOverride } from "./environment.ts";
import { allowsPermission, isAppURL, opensExternally } from "./navigation.ts";
import { installNotifications } from "./notifications.ts";
import { isOnQuit, ON_QUIT_CHANNEL, type OnQuit } from "./on-quit.ts";
import { readOnQuit, writeOnQuit } from "./on-quit-file.ts";
import { startSidecar, type Sidecar } from "./sidecar.ts";
import { WINDOW_RADIUS_SWITCH, windowCornerRadius } from "./window-corner.ts";

// Unpackaged, dist/main.js sits in apps/desktop and the server runs from the repository's source
// tree. A packaged app ships the server's tree and a bun binary in its resources folder
// (electron-builder.yml, scripts/stage-server.ts).
const SERVER_ROOT = app.isPackaged
  ? join(process.resourcesPath, "server")
  : fileURLToPath(new URL("../../../", import.meta.url));
const BUNDLED_BUN = app.isPackaged
  ? join(SERVER_ROOT, "bin", "bun")
  : undefined;
const PRELOAD = fileURLToPath(new URL("preload.cjs", import.meta.url));
const ICONS = fileURLToPath(new URL("../assets/icons/", import.meta.url));

// --neutral-50, the light page in the app (apps/web/src/styles.css), so a window opens on the
// page's own color rather than a white flash.
const PAGE_COLOR = "#fbf9f9";
// On macOS the shell's header is the title bar, --shell-header-height (44px) in
// apps/web/src/styles.css. The 14pt traffic lights are centred in its height and stand as far in
// from the window's left as from its top.
const TRAFFIC_LIGHT_INSET = (44 - 14) / 2;
const TRAFFIC_LIGHTS = { x: TRAFFIC_LIGHT_INSET, y: TRAFFIC_LIGHT_INSET };

/** The server this app started, from the moment it spawns; unset for a server someone else runs. */
let sidecar: Sidecar | undefined;
/** The origin the windows load, kept while the server restarts so same-origin links stay in the app. */
let origin: string | undefined;
let quitting = false;
let appIcon: AppIcon = DEFAULT_APP_ICON;
let onQuit: OnQuit = "ask";

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

// The pick is the app's own, so it stays in the app's folder: the server's data folder is not the
// app's to write.
function appIconFile(): string {
  return join(app.getPath("userData"), "app-icon.json");
}

function readAppIcon(): AppIcon {
  try {
    const stored: unknown = JSON.parse(readFileSync(appIconFile(), "utf8"));
    if (
      typeof stored === "object" &&
      stored !== null &&
      "icon" in stored &&
      isAppIcon(stored.icon)
    )
      return stored.icon;
  } catch {
    // Nothing picked yet.
  }
  return DEFAULT_APP_ICON;
}

/** The picked icon in the system's appearance, as the Dock draws its own icons. */
function appIconImage(): NativeImage {
  const variant = nativeTheme.shouldUseDarkColors ? "-dark" : "";
  return nativeImage.createFromPath(join(ICONS, `${appIcon}${variant}.png`));
}

function showAppIcon(): void {
  const image = appIconImage();
  if (process.platform === "darwin") app.dock?.setIcon(image);
  else
    for (const window of BrowserWindow.getAllWindows()) window.setIcon(image);
}

ipcMain.handle(APP_ICON_CHANNEL.get, () => appIcon);
ipcMain.handle(APP_ICON_CHANNEL.set, async (_event, icon: unknown) => {
  if (!isAppIcon(icon))
    throw new Error(`There is no app icon named ${String(icon)}.`);
  appIcon = icon;
  showAppIcon();
  try {
    await writeFile(appIconFile(), JSON.stringify({ icon }));
  } catch (cause) {
    // The icon still shows until the app quits.
    log(`The app icon could not be kept: ${String(cause)}`);
  }
});

function openWindow(url: string): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    // Below this the sidebar and a room beside it no longer both fit, and the prompt box with its
    // chat sheet open would cover most of what it is about.
    minWidth: 800,
    minHeight: 600,
    title: "Builder",
    // Windows and Linux show it on the window; macOS shows the Dock's.
    icon: appIconImage(),
    ...(process.platform === "darwin" && {
      titleBarStyle: "hiddenInset",
      backgroundColor: PAGE_COLOR,
      trafficLightPosition: TRAFFIC_LIGHTS,
    }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: PRELOAD,
      ...(process.platform === "darwin" && {
        additionalArguments: [
          `${WINDOW_RADIUS_SWITCH}${String(windowCornerRadius(process.getSystemVersion()))}`,
        ],
      }),
    },
  });
  void window.loadURL(url);
}

function openNewWindow(): void {
  if (origin !== undefined) openWindow(origin);
}

/** Brings the window in front forward. None when every window is closed. */
function frontWindow(): BrowserWindow | undefined {
  const window =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (window?.isMinimized()) window.restore();
  window?.show();
  return window;
}

/** Shows a project in the window in front, or in a new one when every window is closed. */
function openProject(projectId: string): void {
  const window = frontWindow();
  if (window) window.webContents.send(OPEN_PROJECT_CHANNEL, projectId);
  else if (origin !== undefined)
    openWindow(`${origin}/project/${encodeURIComponent(projectId)}`);
}

/** Shows Settings the same way. */
function openSettings(): void {
  const window = frontWindow();
  if (window)
    window.webContents.send(
      COMMAND_CHANNEL,
      "openPreferences" satisfies DesktopCommand,
    );
  else if (origin !== undefined) openWindow(`${origin}/?view=settings`);
}

/** Starts a project the same way: a window opens where one starts. */
function newProject(): void {
  const window = frontWindow();
  if (window)
    window.webContents.send(
      COMMAND_CHANNEL,
      "newProject" satisfies DesktopCommand,
    );
  else openNewWindow();
}

async function launch(): Promise<void> {
  const started = startSidecar({
    bun: bunExecutable(BUNDLED_BUN),
    root: SERVER_ROOT,
    log,
    onExit: (detail) => {
      // A sidecar no longer current was stopped on purpose.
      if (sidecar !== started) return;
      sidecar = undefined;
      void serverStopped(detail);
    },
  });
  sidecar = started;
  let entryURL: URL;
  try {
    const ready = await started.ready;
    entryURL = ready.url;
    // Another process serves the data folder: the child only named it and exits on its own.
    if (!ready.owned) sidecar = undefined;
  } catch (cause) {
    sidecar = undefined;
    if (quitting) return;
    const { response } = await dialog.showMessageBox({
      type: "error",
      message: "Builder's server did not start",
      detail: cause instanceof Error ? cause.message : String(cause),
      buttons: ["Try Again", "Quit"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      await launch();
      return;
    }
    app.quit();
    return;
  }
  // The ready URL, local_token included, at the interface's origin when one is set.
  const ui = interfaceOverride(app.isPackaged);
  if (ui !== undefined) {
    entryURL.protocol = ui.protocol;
    entryURL.host = ui.host;
  }
  origin = entryURL.origin;
  const windows = BrowserWindow.getAllWindows();
  if (windows.length === 0) {
    openWindow(entryURL.href);
    return;
  }
  // After a restart the session cookie still holds: the server keeps its signing secret in the
  // data folder, so open windows only need to load again.
  for (const window of windows) window.webContents.reload();
}

async function serverStopped(detail: string): Promise<void> {
  if (quitting) return;
  const { response } = await dialog.showMessageBox({
    type: "error",
    message: "Builder's server stopped unexpectedly",
    detail,
    buttons: ["Restart", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await launch();
  else app.quit();
}

/** Asks the window in front, or else any open window, to run a command. */
function sendCommand(command: DesktopCommand): void {
  const target =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  target?.webContents.send(COMMAND_CHANNEL, command);
}

async function chooseOnQuit(choice: OnQuit): Promise<void> {
  onQuit = choice;
  // The app's menu names what Cmd+Q does.
  installMenu();
  try {
    await writeOnQuit(app.getPath("userData"), choice);
  } catch (cause) {
    // The choice still holds until the app quits.
    log(`The choice for Cmd+Q could not be kept: ${String(cause)}`);
  }
}

ipcMain.handle(ON_QUIT_CHANNEL.get, () => onQuit);
ipcMain.handle(ON_QUIT_CHANNEL.set, async (_event, choice: unknown) => {
  if (!isOnQuit(choice))
    throw new Error(`Cmd+Q has no choice named ${String(choice)}.`);
  await chooseOnQuit(choice);
});

/**
 * Cmd+Q on macOS. Builder asks once whether it stays in the menu bar, where its projects go on
 * working and it can still tell the person they are needed, then does what was chosen.
 */
async function quitOrKeep(): Promise<void> {
  // With no window left there is nothing to close: the person means to quit.
  if (BrowserWindow.getAllWindows().length === 0) {
    app.quit();
    return;
  }
  if (onQuit === "ask") {
    const { response } = await dialog.showMessageBox({
      type: "question",
      message: "Keep Builder running in the menu bar?",
      detail:
        "Your projects go on working, and Builder tells you when one needs you. You can change this in Settings.",
      buttons: ["Keep Running", "Quit", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 2) return;
    await chooseOnQuit(response === 0 ? "keep" : "quit");
  }
  if (onQuit === "quit") {
    app.quit();
    return;
  }
  for (const window of BrowserWindow.getAllWindows()) window.close();
}

function installMenu(): void {
  const mac = process.platform === "darwin";
  const settings: MenuItemConstructorOptions = {
    label: "Settings…",
    accelerator: "CmdOrCtrl+,",
    click: () => sendCommand("openPreferences"),
  };
  const appMenu: MenuItemConstructorOptions = {
    role: "appMenu",
    submenu: [
      { role: "about" },
      { type: "separator" },
      settings,
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      // The item says what Cmd+Q does; once it only closes the windows, Quit stands beside it.
      ...(onQuit === "keep"
        ? [
            {
              label: "Close to Menu Bar",
              accelerator: "Cmd+Q",
              click: () => void quitOrKeep(),
            },
            { label: "Quit Builder", click: () => app.quit() },
          ]
        : [
            {
              label: "Quit Builder",
              accelerator: "Cmd+Q",
              click: () => void quitOrKeep(),
            },
          ]),
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [appMenu] : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          accelerator: "CmdOrCtrl+N",
          click: openNewWindow,
        },
        ...(mac ? [] : [{ type: "separator" as const }, settings]),
        { type: "separator" },
        mac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function installPermissions(): void {
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin, details) =>
      allowsPermission(
        {
          permission,
          requestingUrl:
            requestingOrigin !== ""
              ? requestingOrigin
              : (details.securityOrigin ?? details.requestingUrl ?? ""),
          ...(details.embeddingOrigin === undefined
            ? {}
            : { embeddingOrigin: details.embeddingOrigin }),
          ...(details.mediaType === undefined
            ? {}
            : { mediaTypes: [details.mediaType] }),
          ...(details.fileAccessType === undefined
            ? {}
            : { fileAccessType: details.fileAccessType }),
        },
        origin,
      ),
  );
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const mediaTypes =
        "mediaTypes" in details ? details.mediaTypes : undefined;
      const fileAccessType =
        "fileAccessType" in details ? details.fileAccessType : undefined;
      callback(
        allowsPermission(
          {
            permission,
            requestingUrl: details.requestingUrl,
            ...(mediaTypes === undefined ? {} : { mediaTypes }),
            ...(fileAccessType === undefined ? {} : { fileAccessType }),
          },
          origin,
        ),
      );
    },
  );
}

// Only the windows' own origin loads in an app window. Every other address, such as a plugin's OAuth
// sign-in or a published page, opens in the system browser.
app.on("web-contents-created", (_event, contents) => {
  const allowed = (url: string) =>
    origin !== undefined && isAppURL(url, origin);
  contents.setWindowOpenHandler(({ url }) => {
    if (allowed(url)) openWindow(url);
    else if (opensExternally(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (allowed(url)) return;
    event.preventDefault();
    if (opensExternally(url)) void shell.openExternal(url);
  });
});

app.on("before-quit", () => {
  quitting = true;
});

// A server this app started stops with it, ready or still starting. Clearing the handle first lets
// the second will-quit through.
app.on("will-quit", (event) => {
  const stopping = sidecar;
  if (stopping === undefined) return;
  event.preventDefault();
  sidecar = undefined;
  void (async () => {
    await stopping.stop();
    app.quit();
  })();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.quit();
  });
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", openNewWindow);
  // macOS keeps the app running with no windows and opens one again from the Dock.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openNewWindow();
  });
  // Not a top-level await: Electron emits ready only once the ESM entry has finished evaluating.
  app.on("ready", () => {
    appIcon = readAppIcon();
    onQuit = readOnQuit(app.getPath("userData"));
    showAppIcon();
    nativeTheme.on("updated", showAppIcon);
    installPermissions();
    installMenu();
    installNotifications({
      origin: () => origin,
      // macOS tints a glyph named "Template" for a light or a dark menu bar.
      icon:
        process.platform === "darwin"
          ? nativeImage.createFromPath(join(ICONS, "trayTemplate.png"))
          : appIconImage(),
      openProject,
      newProject,
      openSettings,
      // Template glyphs take the menu's text color on macOS alone; elsewhere they would stay black.
      ...(process.platform === "darwin" && {
        marks: {
          question: nativeImage.createFromPath(
            join(ICONS, "markQuestionTemplate.png"),
          ),
          approval: nativeImage.createFromPath(
            join(ICONS, "markApprovalTemplate.png"),
          ),
          error: nativeImage.createFromPath(join(ICONS, "markError.png")),
        },
      }),
    });
    void launch();
  });
} else {
  app.quit();
}
