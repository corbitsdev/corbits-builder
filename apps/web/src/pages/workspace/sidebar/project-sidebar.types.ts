import type { FeedbackDialogViewProps } from "../../../components/feedback-dialog/feedback-dialog.types.ts";
import type { FilesListProps } from "./files-list.tsx";
import type { PlanTimelineProps } from "./plan-timeline.tsx";
import type { SidebarSectionsProps } from "./sidebar-sections.tsx";

export type ProjectSidebarViewProps = {
  /** Shown; hidden, the page takes the sidebar's room. */
  open: boolean;
  /** The window is too narrow for the sidebar beside the page, so the open sidebar lies over it. */
  drawer: boolean;
  /** Puts the open drawer away. */
  onDismiss: () => void;
  plan: PlanTimelineProps;
  /** The project's files; absent, there is no Files group. */
  files?: FilesListProps | undefined;
  /** The project's sections, each a card of its own under the files; absent, there are none. */
  sections?: SidebarSectionsProps | undefined;
  /** The technical feedback form for this project; absent while the project is still opening. */
  feedback?: FeedbackDialogViewProps | undefined;
};
