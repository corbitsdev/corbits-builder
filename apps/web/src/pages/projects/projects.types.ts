import type { ReactElement, ReactNode } from "react";
import type { AttachmentItem, PromptInputModelOption } from "@corbits/react-ui";
import type { MarkWays } from "../../components/sidebar-header/sidebar-header.tsx";
import type { LibraryProject } from "./project-cards.tsx";

export type StartingRoomProps = {
  title: string;
  opening: string;
  status: string;
  draft: { value: string; onValueChange: (value: string) => void };
  sidebar: MarkWays & {
    open: boolean;
    drawer: boolean;
    onToggleSidebar: () => void;
  };
};

/** A folder read as a project, in the words the page shows before importing it. */
export type FolderReading = {
  /** The project's title as the folder gives it. */
  title: string;
  folderName: string;
  /** The code that would be filed as the app; null when the folder has none. */
  code: { files: number; size: string } | null;
  /** The names of the documents found in the folder. */
  found: readonly string[];
  /** The names of the documents still to write. */
  toWrite: readonly string[];
  /** Neither code nor documents were found, so there is nothing to import. */
  empty: boolean;
  warnings: readonly string[];
  /** Files the reading suggests leaving out, each with why, and whether it is left out. */
  leaveOut: readonly { path: string; reason: string; leftOut: boolean }[];
};

export type ProjectsViewProps = {
  /** What the page is busy with; the prompt and both imports wait until it is idle. */
  activity: "idle" | "starting" | "importing";
  /**
   * The sidebar as the person keeps it, for the room a starting project opens into. Leaving from
   * its menu lets the project finish without opening it.
   */
  sidebar: MarkWays & {
    open: boolean;
    drawer: boolean;
    onToggleSidebar: () => void;
  };
  /** The idea in the prompt box. */
  idea: string;
  onIdeaChange: (idea: string) => void;
  /** Files staged to attach to the new project as soon as it starts. */
  attachments: {
    files: readonly AttachmentItem[];
    onAdd: (files: ArrayLike<File>) => void;
    onRemove: (id: string) => void;
  };
  /** What is typed into the room's box while the project starts, for the room to send. */
  followUp: string;
  onFollowUpChange: (followUp: string) => void;
  onStart: () => void;
  /** The model profiles a project can start on; the picker is absent when there are none. */
  profiles: readonly PromptInputModelOption[];
  profile: string | undefined;
  onProfileChange: (profile: string) => void;
  /** The projects last worked on, latest first, as their cards show them; empty, none are listed. */
  recent: readonly LibraryProject[];
  /** A recent card's cover has come near the screen, so its mockup is read now. */
  onCoverNear: (projectId: string) => void;
  /** Opens the Projects page; absent when the recent cards already show every project. */
  onOpenLibrary: (() => void) | undefined;
  onOpenProject: (projectId: string) => void;
  /** A recent card's options menu, opened by the trigger given. */
  menu: (projectId: string, trigger: ReactElement) => ReactNode;
  /** The room placeholder shown while a new project is starting. */
  renderStarting: (props: StartingRoomProps) => ReactNode;
  onImportFile: (file: File) => void;
  /** Opens the browser's own folder picker; null where it has none, and the page lists a folder's files instead. */
  onPickFolder: (() => void) | null;
  onImportFolderFiles: (files: readonly File[]) => void;
  /** A chosen project file that marks documents approved, their titles, and the person's answer. */
  approvals: {
    fileName: string;
    documents: readonly string[];
    onImport: (approve: boolean) => void;
    onCancel: () => void;
  } | null;
  /** A chosen folder, read and waiting on the person's go-ahead. */
  folder: {
    reading: FolderReading;
    onLeaveOut: (path: string, leftOut: boolean) => void;
    onImport: () => void;
    onCancel: () => void;
  } | null;
};
