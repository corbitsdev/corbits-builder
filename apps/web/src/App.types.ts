import type { ReactNode } from "react";
import type { ShellHeaderViewProps } from "./components/shell-header/shell-header.types.ts";
import type { WorkspaceSidebarViewProps } from "./components/workspace-sidebar/workspace-sidebar.types.ts";

/** Whether the server is answering. */
export type ServerHealth = { state: "answering" | "notAnswering" };

export type AppViewProps = {
  /** The place on screen; an open project fills the canvas. Null when the address names none. */
  current: "newProject" | "library" | "project" | "settings" | null;
  /** A project's room is on the page, and its own sidebar stands where the workspace's would. */
  roomOpen: boolean;
  /** The sidebar beside a page outside a project's room. */
  sidebar: WorkspaceSidebarViewProps;
  /**
   * The header over every page, all but its marked button and the page's slot on the selected tab,
   * which the shell keeps.
   */
  header: Omit<ShellHeaderViewProps, "current" | "tabActionsRef">;
  server: ServerHealth;
  /** Why setting up the workspace did not finish. */
  setupFault: string | null;
  /** The page on screen. */
  page: ReactNode;
};

export type BootViewProps = {
  /** How the wait is going: just begun, taking long, or held up by a server that is not answering. */
  wait: "starting" | "slow" | "offline";
};
