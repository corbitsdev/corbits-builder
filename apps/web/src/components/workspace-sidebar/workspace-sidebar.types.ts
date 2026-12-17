import type { FeedbackDialogViewProps } from "../feedback-dialog/feedback-dialog.types.ts";

export type WorkspaceSidebarViewProps = {
  /** Shown; hidden, the page takes the sidebar's room. */
  open: boolean;
  /** The window is narrow, so the open sidebar lies over the page. */
  drawer: boolean;
  /** The page on screen, whose row is marked. */
  current: "newProject" | "library" | null;
  /** No model is connected yet, so the sidebar offers to connect one. */
  needsProvider: boolean;
  /** The projects last worked on, latest first; empty, the list is not shown. */
  recent: readonly { id: string; title: string }[];
  /** Puts the open drawer away. */
  onDismiss: () => void;
  onNewProject: () => void;
  onConnectModel: () => void;
  onOpenProject: (projectId: string) => void;
  /** Opens the host's own feedback flow in place of the technical feedback form. */
  onFeedback?: () => void;
  /** The technical feedback form for the workspace. */
  feedback?: FeedbackDialogViewProps | undefined;
};
