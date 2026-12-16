import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { bunExecutable, interfaceOverride } from "./environment.ts";
import { isAppURL, opensExternally } from "./navigation.ts";
import { startSidecar, type Sidecar } from "./sidecar.ts";
import { WINDOW_RADIUS_SWITCH, windowCornerRadius } from "./window-corner.ts";

// dist/main.js sits in apps/desktop; the server runs from the repository's source tree.
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PRELOAD = fileURLToPath(new URL("preload.cjs", import.meta.url));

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

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

function openWindow(url: string): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    // Below this the sidebar and a room beside it no longer both fit, and the prompt box with its
    // chat sheet open would cover most of what it is about.
    minWidth: 800,
    minHeight: 600,
    title: "Builder",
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

async function launch(): Promise<void> {
  const started = startSidecar({
    bun: bunExecutable(),
    root: REPO_ROOT,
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
  const ui = interfaceOverride();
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

function installMenu(): void {
  const mac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: "appMenu" } as const] : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          accelerator: "CmdOrCtrl+N",
          click: openNewWindow,
        },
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
    installMenu();
    void launch();
  });
} else {
  app.quit();
}
