import type { ReactNode } from "react";
import type { WorkspaceSidebarViewProps } from "./components/workspace-sidebar/workspace-sidebar.types.ts";

/** Whether the server is answering. */
export type ServerHealth = { state: "answering" | "notAnswering" };

export type AppViewProps = {
  /**
   * The place on screen: its sidebar row is marked, and an open project fills
   * the canvas. Null when the address names none of them.
   */
  current: "newProject" | "library" | "project" | "settings" | null;
  /** A project's room is on the page, and its own sidebar stands where the workspace's would. */
  roomOpen: boolean;
  /** The sidebar outside a project, all but its marked row, which the shell keeps. */
  sidebar: Omit<WorkspaceSidebarViewProps, "current"> & {
    /** The Projects link in the corner of the pages without a sidebar. */
    onProjects: () => void;
    /** The Settings link in the new project page's corner. */
    onSettings: () => void;
  };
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
