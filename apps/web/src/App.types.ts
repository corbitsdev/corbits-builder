import type { ReactNode } from "react";
import type { ShellHeaderViewProps } from "./components/shell-header/shell-header.types.ts";
import type { WorkspaceSidebarViewProps } from "./components/workspace-sidebar/workspace-sidebar.types.ts";

/** Whether the server is answering. */
export type ServerHealth = { state: "answering" | "notAnswering" };

export type AppViewProps = {
  /**
   * The place on screen: its sidebar row is marked, and an open project fills
   * the canvas. Null when the address names none of them.
   */
  current: "newProject" | "library" | "project" | null;
  /** A project's room is on the page, and its own sidebar stands where the workspace's would. */
  roomOpen: boolean;
  /** The sidebar outside a project, all but its marked row, which the shell keeps. */
  sidebar: Omit<WorkspaceSidebarViewProps, "current">;
  /**
   * The header over every page, all but its marked button and the page's slot on the selected tab,
   * which the shell keeps; the shell shows the sidebar's toggle only where the page has a sidebar.
   */
  header: Omit<
    ShellHeaderViewProps,
    "current" | "tabActionsRef" | "sidebarToggle"
  > & {
    sidebarToggle: NonNullable<ShellHeaderViewProps["sidebarToggle"]>;
  };
  server: ServerHealth;
  /** Why setting up the workspace did not finish. */
  setupFault: string | null;
  /** The page on screen. */
  page: ReactNode;
  /** Settings is open over the page; its button in the header is marked. */
  settingsOpen: boolean;
};

export type BootViewProps = {
  /** How the wait is going: just begun, taking long, or held up by a server that is not answering. */
  wait: "starting" | "slow" | "offline";
};
