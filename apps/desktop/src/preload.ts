/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from "electron";
import { APP_ICON_CHANNEL } from "./app-icon.ts";
import { ON_QUIT_CHANNEL } from "./on-quit.ts";
import {
  COMMAND_CHANNEL,
  FOLLOW_WORKSPACE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  TRAY_PANEL_CHANNEL,
  type TrayPanelRequest,
} from "./commands.ts";
import { WINDOW_RADIUS_SWITCH } from "./window-corner.ts";

// The window's corner radius, which main passes as an argument on macOS alone, where the window
// draws no title bar, so the page can sit its surfaces concentric with the window's corners.
const radius = process.argv
  .find((argument) => argument.startsWith(WINDOW_RADIUS_SWITCH))
  ?.slice(WINDOW_RADIUS_SWITCH.length);

// The page marks itself as the desktop app, so it can behave as a native app does where a web
// page should not, such as text that is not for selecting. On macOS the window draws no title bar,
// so the page's header stands in for it, the traffic lights at its start.
// The preload runs before <html> exists; the document turns interactive once it is parsed, before
// the page's scripts run.
document.addEventListener(
  "readystatechange",
  () => {
    const root = document.documentElement;
    root.dataset.shell = "desktop";
    if (radius === undefined) return;
    root.dataset.titleBar = "hidden-inset";
    root.style.setProperty("--window-radius", `${radius}px`);
  },
  { once: true },
);

const askTray = (request: TrayPanelRequest): void =>
  ipcRenderer.send(TRAY_PANEL_CHANNEL, request);

// What the page may ask of the app, as calls the main process answers and checks; the page itself
// keeps no access to Electron.
contextBridge.exposeInMainWorld("builderDesktop", {
  appIcon: {
    get: (): Promise<unknown> => ipcRenderer.invoke(APP_ICON_CHANNEL.get),
    set: (icon: string): Promise<unknown> =>
      ipcRenderer.invoke(APP_ICON_CHANNEL.set, icon),
  },
  // Cmd+Q is the Mac's key for quitting, so only there is there a choice of what it does.
  ...(process.platform === "darwin" && {
    onQuit: {
      get: (): Promise<unknown> => ipcRenderer.invoke(ON_QUIT_CHANNEL.get),
      set: (choice: string): Promise<unknown> =>
        ipcRenderer.invoke(ON_QUIT_CHANNEL.set, choice),
    },
  }),
  /** Calls the listener with each command the app's menus send; returns how to stop. */
  onCommand: (listener: (command: unknown) => void): (() => void) => {
    const forward = (_event: unknown, command: unknown) => listener(command);
    ipcRenderer.on(COMMAND_CHANNEL, forward);
    return () => {
      ipcRenderer.removeListener(COMMAND_CHANNEL, forward);
    };
  },
  /** Names the workspace the page has open, whose projects the tray and notifications tell of; none once signed out. */
  followWorkspace: (tenantId: string | undefined): void =>
    ipcRenderer.send(FOLLOW_WORKSPACE_CHANNEL, tenantId),
  /** Calls the listener with each project picked in the tray or a notification; returns how to stop. */
  onOpenProject: (listener: (projectId: string) => void): (() => void) => {
    const forward = (_event: unknown, projectId: string) => listener(projectId);
    ipcRenderer.on(OPEN_PROJECT_CHANNEL, forward);
    return () => {
      ipcRenderer.removeListener(OPEN_PROJECT_CHANNEL, forward);
    };
  },
  /** What the tray's panel can do; the app ignores these from any other window. */
  tray: {
    open: (projectId: string): void => askTray({ do: "open", projectId }),
    show: (): void => askTray({ do: "show" }),
    newProject: (): void => askTray({ do: "new" }),
    settings: (): void => askTray({ do: "settings" }),
    quit: (): void => askTray({ do: "quit" }),
    resize: (height: number): void => askTray({ do: "resize", height }),
  },
});
