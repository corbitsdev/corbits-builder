import type { Feedback } from "../feedback-dialog/feedback-dialog.types.ts";

export type WorkspaceSidebarViewProps = {
  /** Shown; hidden, the page takes the sidebar's room. */
  open: boolean;
  /** The window is narrow, so the open sidebar lies over the page. */
  drawer: boolean;
  /** No model is connected yet, so the sidebar offers to connect one. */
  needsProvider: boolean;
  /** The projects last worked on, latest first; empty, the list is not shown. */
  recent: readonly { id: string; title: string }[];
  /** Puts the open drawer away. */
  onDismiss: () => void;
  onNewProject: () => void;
  onConnectModel: () => void;
  onOpenProject: (projectId: string) => void;
  /** The technical feedback form for the workspace. */
  feedback?: Feedback | undefined;
};
