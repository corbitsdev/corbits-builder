/// <reference lib="dom" />
import { contextBridge, ipcRenderer, webUtils } from "electron";
import { APP_ICON_CHANNEL } from "./app-icon.ts";
import { ON_QUIT_CHANNEL } from "./background/on-quit.ts";
import {
  COMMAND_CHANNEL,
  FOLLOW_WORKSPACE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  TRAY_FEED_CHANNEL,
  TRAY_PANEL_CHANNEL,
  type TrayPanelRequest,
} from "./commands.ts";
import { FOLDER_CHANNEL } from "./folder.ts";
import { NOTIFICATION_PERMISSION_CHANNEL } from "./notifications/permission-channel.ts";
import type { Choice } from "./background/tray-menu.ts";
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

const askTray = (request: TrayPanelRequest): Promise<unknown> =>
  ipcRenderer.invoke(TRAY_PANEL_CHANNEL, request);

// What the page may ask of the app, as calls the main process answers and checks; the page itself
// keeps no access to Electron.
contextBridge.exposeInMainWorld("builderDesktop", {
  appIcon: {
    get: (): Promise<unknown> => ipcRenderer.invoke(APP_ICON_CHANNEL.get),
    set: (icon: string): Promise<unknown> =>
      ipcRenderer.invoke(APP_ICON_CHANNEL.set, icon),
  },
  folder: {
    pick: (): Promise<unknown> => ipcRenderer.invoke(FOLDER_CHANNEL.pick),
    // Only a File the person dropped or picked has a path, so the page can't name one itself.
    pathOf: (dropped: File): string => webUtils.getPathForFile(dropped),
  },
  // Cmd+Q is the Mac's key for quitting, so only there is there a choice of what it does.
  ...(process.platform === "darwin" && {
    onQuit: {
      get: (): Promise<unknown> => ipcRenderer.invoke(ON_QUIT_CHANNEL.get),
      set: (choice: string): Promise<unknown> =>
        ipcRenderer.invoke(ON_QUIT_CHANNEL.set, choice),
    },
    notifications: {
      allowed: (): Promise<unknown> =>
        ipcRenderer.invoke(NOTIFICATION_PERMISSION_CHANNEL.allowed),
      openSettings: (): Promise<unknown> =>
        ipcRenderer.invoke(NOTIFICATION_PERMISSION_CHANNEL.openSettings),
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
    /** Calls the listener with the feed the app holds and each one after it; returns how to stop. */
    onFeed: (listener: (feed: unknown) => void): (() => void) => {
      const forward = (_event: unknown, feed: unknown) => listener(feed);
      ipcRenderer.on(TRAY_FEED_CHANNEL, forward);
      // Asked for here, since a feed sent when the page loads can arrive before it listens.
      void askTray({ do: "feed" });
      return () => {
        ipcRenderer.removeListener(TRAY_FEED_CHANNEL, forward);
      };
    },
    /** Resolves to whether the answer was sent. */
    answer: (
      projectId: string,
      choice: Choice,
      label: string,
    ): Promise<unknown> => askTray({ do: "answer", projectId, choice, label }),
    open: (projectId: string): void => void askTray({ do: "open", projectId }),
    show: (): void => void askTray({ do: "show" }),
    newProject: (): void => void askTray({ do: "new" }),
    settings: (): void => void askTray({ do: "settings" }),
    quit: (): void => void askTray({ do: "quit" }),
    resize: (height: number): void => void askTray({ do: "resize", height }),
  },
});
