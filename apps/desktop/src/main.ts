import { mkdirSync } from "node:fs";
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
  type OpenDialogOptions,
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
import { FOLDER_CHANNEL } from "./folder.ts";
import { fileLog } from "./app-log.ts";
import {
  bunExecutable,
  commandLogFile,
  interfaceOverride,
} from "./environment.ts";
import { keptChoice } from "./background/kept-choice.ts";
import { allowsPermission, isAppURL, opensExternally } from "./navigation.ts";
import { installNotifications } from "./notifications/notifications.ts";
import {
  cmdQ,
  isOnQuit,
  ON_QUIT_CHANNEL,
  type OnQuit,
} from "./background/on-quit.ts";
import { startSidecar, type Sidecar } from "./sidecar.ts";
import { appWindows } from "./background/tray-panel.ts";
import { WINDOW_RADIUS_SWITCH, windowCornerRadius } from "./window-corner.ts";

// Unpackaged, dist/main.js sits in apps/desktop and the server runs from the repository's source
// tree. A packaged app ships the server's tree and a bun binary in its resources folder
// (electron-builder.yml, scripts/stage-server.ts).
const SERVER_ROOT = app.isPackaged
  ? join(process.resourcesPath, "server")
  : fileURLToPath(new URL("../../../", import.meta.url));
const BUNDLED_BUN = app.isPackaged
  ? join(SERVER_ROOT, "bin", process.platform === "win32" ? "bun.exe" : "bun")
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

// These choices are the app's own, so they stay in the app's folder: the server's data folder is
// not the app's to write.
const keptAppIcon = keptChoice({
  file: () => join(app.getPath("userData"), "app-icon.json"),
  key: "icon",
  isChoice: isAppIcon,
  fallback: DEFAULT_APP_ICON,
  name: "The app icon",
  log,
});
const keptOnQuit = keptChoice({
  file: () => join(app.getPath("userData"), "on-quit.json"),
  key: "onQuit",
  isChoice: isOnQuit,
  fallback: "ask",
  name: "The choice for Cmd+Q",
  log,
});

/** The server this app started, from the moment it spawns; unset for a server someone else runs. */
let sidecar: Sidecar | undefined;
/** The origin the windows load, kept while the server restarts so same-origin links stay in the app. */
let origin: string | undefined;
let quitting = false;
let appIcon: AppIcon = DEFAULT_APP_ICON;
let onQuit: OnQuit = "ask";
/** The window the person last used, which a tray's menu acts on while another app is in front. */
let lastUsed: BrowserWindow | undefined;

// An installed app has no console, so its output goes to a file as well:
// %APPDATA%\@corbits-builder\desktop\logs on Windows. Chromium's own log (renderer and GPU errors)
// goes beside it, and BUILDER_DEBUG=1 adds the server's record of each agent command.
const logsFolder = () => join(app.getPath("userData"), "logs");
const writeLogFile = fileLog({
  folder: logsFolder,
  name: "desktop",
  maxBytes: 5 * 1024 * 1024,
  keep: 3,
});
mkdirSync(logsFolder(), { recursive: true });
app.commandLine.appendSwitch("enable-logging", "file");
app.commandLine.appendSwitch("log-file", join(logsFolder(), "chromium.log"));

function log(line: string): void {
  writeLogFile(line);
  process.stdout.write(`${line}\n`);
}

/** The picked icon in the system's appearance, as the Dock draws its own icons. */
function appIconImage(): NativeImage {
  const variant = nativeTheme.shouldUseDarkColors ? "-dark" : "";
  return nativeImage.createFromPath(join(ICONS, `${appIcon}${variant}.png`));
}

/** The tray's item: a glyph in the macOS menu bar, the app's icon on Windows and Linux. */
function trayIcon(): NativeImage {
  if (process.platform === "darwin")
    // macOS tints a glyph named "Template" for a light or a dark menu bar.
    return nativeImage.createFromPath(join(ICONS, "trayTemplate.png"));
  if (process.platform !== "win32")
    return appIconImage().resize({ width: 32, height: 32 });
  // The light drawing, because the dark one fades into a dark taskbar. The crop is the square
  // inside the empty border, the same in all three 512px icons, so that the item fills its space
  // like other Windows tray icons. Windows scales 32px, the size at 200%, to the display.
  return nativeImage
    .createFromPath(join(ICONS, `${appIcon}.png`))
    .crop({ x: 50, y: 46, width: 412, height: 412 })
    .resize({ width: 32 });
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
  await keptAppIcon.write(icon);
});

// The page gets the path the person chose and nothing else, never a way to name one itself.
ipcMain.handle(FOLDER_CHANNEL.pick, async (event) => {
  const options: OpenDialogOptions = {
    properties: ["openDirectory", "createDirectory"],
  };
  const window = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePaths } = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  if (canceled) return undefined;
  return filePaths[0];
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

app.on("browser-window-focus", (_event, window) => {
  // Not the tray's panel: its commands are for one of Builder's own windows.
  if (appWindows().includes(window)) lastUsed = window;
});

/** Brings the last used window forward, or else any open one. None when every window is closed. */
function frontWindow(): BrowserWindow | undefined {
  const window = lastUsed?.isDestroyed() === false ? lastUsed : appWindows()[0];
  if (window?.isMinimized()) window.restore();
  window?.show();
  return window;
}

/** Shows a project in the last used window, or in a new one when every window is closed. */
function openProject(projectId: string): void {
  const window = frontWindow();
  if (window) window.webContents.send(OPEN_PROJECT_CHANNEL, projectId);
  else if (origin !== undefined)
    openWindow(`${origin}/project/${encodeURIComponent(projectId)}`);
}

/** Asks the last used window to run a command, or opens a new one at the path when every window is closed. */
function sendCommand(command: DesktopCommand, path: string): void {
  const window = frontWindow();
  if (window) window.webContents.send(COMMAND_CHANNEL, command);
  else if (origin !== undefined) openWindow(`${origin}${path}`);
}

function openSettings(): void {
  sendCommand("openPreferences", "/?view=settings&tab=preferences");
}

/** Shows the New project page, which is also what a new window opens on. */
function newProject(): void {
  sendCommand("newProject", "");
}

async function launch(): Promise<void> {
  const commandLog = commandLogFile(logsFolder());
  const started = startSidecar({
    bun: bunExecutable(BUNDLED_BUN),
    root: SERVER_ROOT,
    log,
    extraEnvironment:
      commandLog === undefined ? {} : { BUILDER_COMMAND_LOG: commandLog },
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
  // After a restart the session cookie still holds: the server keeps its signing secret in the
  // data folder, so open windows, and the tray's panel, only need to load again.
  for (const window of BrowserWindow.getAllWindows())
    window.webContents.reload();
  if (appWindows().length === 0) openWindow(entryURL.href);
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

async function chooseOnQuit(choice: OnQuit): Promise<void> {
  onQuit = choice;
  installMenu();
  await keptOnQuit.write(choice);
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
  const does = () => cmdQ(onQuit, appWindows().length);
  if (does() === "ask") {
    const { response } = await dialog.showMessageBox({
      type: "question",
      icon: appIconImage(),
      message: "Keep Builder running in the menu bar?",
      detail:
        "Your projects go on working, and Builder tells you when one needs you. You can change this in Settings.",
      buttons: ["Keep Running", "Quit", "Cancel"],
      // Return quits, as Cmd+Q did before there was a choice.
      defaultId: 1,
      cancelId: 2,
    });
    if (response === 2) return;
    await chooseOnQuit(response === 0 ? "keep" : "quit");
  }
  if (does() === "quit") app.quit();
  else for (const window of appWindows()) window.close();
}

function installMenu(): void {
  const mac = process.platform === "darwin";
  const settings: MenuItemConstructorOptions = {
    label: "Settings…",
    accelerator: "CmdOrCtrl+,",
    click: openSettings,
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
      {
        label: onQuit === "keep" ? "Close to Menu Bar" : "Quit Builder",
        accelerator: "Cmd+Q",
        click: () => void quitOrKeep(),
      },
      ...(onQuit === "keep"
        ? [{ label: "Quit Builder", click: () => app.quit() }]
        : []),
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
    if (appWindows().length === 0) openNewWindow();
  });
  // Not a top-level await: Electron emits ready only once the ESM entry has finished evaluating.
  app.on("ready", () => {
    appIcon = keptAppIcon.read();
    onQuit = keptOnQuit.read();
    showAppIcon();
    nativeTheme.on("updated", showAppIcon);
    installPermissions();
    installMenu();
    installNotifications({
      origin: () => origin,
      icon: trayIcon(),
      preload: PRELOAD,
      openBuilder: () => {
        if (frontWindow() === undefined) openNewWindow();
      },
      openProject,
      newProject,
      openSettings,
    });
    void launch();
  });
} else {
  app.quit();
}
