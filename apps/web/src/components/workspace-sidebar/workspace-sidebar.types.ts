export type WorkspaceSidebarViewProps = {
  /** Collapsed, only the control that expands it again shows. */
  open: boolean;
  /** The window is narrow, so the open sidebar lies over the page. */
  drawer: boolean;
  /** The page on screen, whose row is marked. */
  current: "newProject" | "library" | null;
  /** No model is connected yet, so the sidebar offers to connect one. */
  needsProvider: boolean;
  /** The projects last worked on, latest first; empty, the list is not shown. */
  recent: readonly { id: string; title: string }[];
  onToggleSidebar: () => void;
  onNewProject: () => void;
  onConnectModel: () => void;
  onOpenProject: (projectId: string) => void;
  /** Opens Settings on its About tab when the version badge is clicked. */
  onAbout?: () => void;
  /** Opens or triggers the technical feedback flow when wired by the host. */
  onFeedback?: () => void;
};
