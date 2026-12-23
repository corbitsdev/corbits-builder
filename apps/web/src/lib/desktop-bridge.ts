import { useEffect, useEffectEvent } from "react";
import type {
  ProjectStanding,
  Target,
} from "@corbits-builder/schemas/notifications";

/** The icons the desktop app can show, by the names its main process accepts. */
export const APP_ICONS = ["blueprint", "whiteout", "wireframe"] as const;

export type AppIcon = (typeof APP_ICONS)[number];

/** What the desktop app's menus can ask of the page, such as Settings… (Cmd+,). */
export type DesktopCommand = "openPreferences" | "newProject";

/** What Cmd+Q does in the macOS app; "ask" until the person has chosen. */
export type OnQuit = "ask" | "keep" | "quit";

/** What the desktop app's preload adds to the page; each call is answered by its main process. */
type DesktopBridge = {
  appIcon: {
    get: () => Promise<AppIcon>;
    set: (icon: AppIcon) => Promise<void>;
  };
  folder: {
    /** Asks the person for a folder on this machine: its path, or undefined when they cancel. */
    pick: () => Promise<string | undefined>;
    /** Where a folder dropped on the page is on this machine; empty for a file the page made. */
    pathOf: (dropped: File) => string;
  };
  /** Only the macOS app has it. */
  onQuit?: {
    get: () => Promise<OnQuit>;
    set: (choice: Exclude<OnQuit, "ask">) => Promise<void>;
  };
  onCommand: (listener: (command: DesktopCommand) => void) => () => void;
  /** For the app's own notifications; an app from before them has neither, and can load this page. */
  followWorkspace?: (tenantId: string | undefined) => void;
  onOpenProject?: (listener: (projectId: string) => void) => () => void;
  /** Shows one notification, so macOS asks the person to allow them; only the macOS app has it. */
  tryNotification?: () => void;
  /** What the menu bar's panel asks of the app; an app from before the panel has none. */
  tray?: {
    /** Tells of the open workspace's feed, now and at each change; undefined once signed out. */
    onFeed: (listener: Target) => () => void;
    /** Resolves to whether the answer was sent. */
    answer: (
      projectId: string,
      choice: NonNullable<ProjectStanding["choice"]>,
      label: string,
    ) => Promise<boolean>;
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
