import { useEffect, useEffectEvent } from "react";

/** The icons the desktop app can show, by the names its main process accepts. */
export const APP_ICONS = ["blueprint", "whiteout", "wireframe"] as const;

export type AppIcon = (typeof APP_ICONS)[number];

/** What the desktop app's menus can ask of the page, such as Settings… (Cmd+,). */
export type DesktopCommand = "openPreferences" | "newProject";

/** What the desktop app's preload adds to the page; each call is answered by its main process. */
type DesktopBridge = {
  appIcon: {
    get: () => Promise<AppIcon>;
    set: (icon: AppIcon) => Promise<void>;
  };
  /** What Cmd+Q does; only the macOS app has it. "ask" until the person has chosen. */
  onQuit?: {
    get: () => Promise<"ask" | "keep" | "quit">;
    set: (choice: "keep" | "quit") => Promise<void>;
  };
  onCommand: (listener: (command: DesktopCommand) => void) => () => void;
  followWorkspace: (tenantId: string | undefined) => void;
  onOpenProject: (listener: (projectId: string) => void) => () => void;
  /** What the menu bar's panel asks of the app; an app from before the panel has none. */
  tray?: {
    show: () => void;
    open: (projectId: string) => void;
    newProject: () => void;
    settings: () => void;
    quit: () => void;
    resize: (height: number) => void;
  };
};

declare global {
  interface Window {
    builderDesktop?: DesktopBridge;
  }
}

/** The desktop app's bridge; undefined in a browser. The preload adds it before the page's scripts run. */
export const desktopBridge: DesktopBridge | undefined =
  typeof window === "undefined" ? undefined : window.builderDesktop;

/** Runs `run` each time one of the desktop app's menus sends `command`; in a browser, never. */
export function useDesktopCommand(command: DesktopCommand, run: () => void) {
  const onCommand = useEffectEvent(run);
  useEffect(
    () =>
      desktopBridge?.onCommand((sent) => {
        if (sent === command) onCommand();
      }),
    [command],
  );
}
