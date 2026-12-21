/// <reference lib="dom" />
import { contextBridge, ipcRenderer, webUtils } from "electron";
import { APP_ICON_CHANNEL } from "./app-icon.ts";
import { COMMAND_CHANNEL } from "./commands.ts";
import { FOLDER_CHANNEL } from "./folder.ts";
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
  /** Calls the listener with each command the app's menu sends; returns how to stop. */
  onCommand: (listener: (command: unknown) => void): (() => void) => {
    const forward = (_event: unknown, command: unknown) => listener(command);
    ipcRenderer.on(COMMAND_CHANNEL, forward);
    return () => {
      ipcRenderer.removeListener(COMMAND_CHANNEL, forward);
    };
  },
});
