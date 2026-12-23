import type { ReactElement, ReactNode } from "react";
import type { AttachmentItem, PromptInputModelOption } from "@corbits/react-ui";
import type { ProjectFolderRow } from "../../components/composer/project-folder.ts";
import type { AppFolderHolder } from "@corbits-builder/schemas/project";
import type { LibraryProject } from "./project-cards.tsx";

export type StartingRoomProps = {
  title: string;
  opening: string;
  status: string;
  draft: { value: string; onValueChange: (value: string) => void };
  sidebar: {
    open: boolean;
    drawer: boolean;
    onDismiss: () => void;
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

export type ImportReview =
  /** An export that marks documents approved, their titles, and whether the person keeps that. */
  | {
      source: "export";
      fileName: string;
      documents: readonly string[];
      onImport: (approve: boolean) => void;
      onCancel: () => void;
    }
  | {
      source: "folder";
      reading: FolderReading;
      onLeaveOut: (path: string, leftOut: boolean) => void;
      onImport: () => void;
      onCancel: () => void;
    };

/** The project that works in a folder the person picked, which the page offers to go to instead. */
export type ExistingProject = AppFolderHolder & {
  restoring: boolean;
  /** Why it was not restored. */
  fault: string | null;
  /** Opens it, once restored if it is archived. */
  onConfirm: () => void;
  onCancel: () => void;
};

/** A folder the person picked that no project can ever work in, so the page keeps the one it had. */
export type RefusedFolder = { reason: string; onClose: () => void };

export type ProjectsViewProps = {
  /** What the page is busy with; the prompt, its folder and both imports wait until it is idle. */
  activity: "idle" | "starting" | "importing";
  /** The sidebar as the person keeps it, for the room a starting project opens into. */
  sidebar: {
    open: boolean;
    drawer: boolean;
    onDismiss: () => void;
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
  /** Whether a project can start where the folder row says; the idea is still needed. */
  canStart: boolean;
  /** The folder the new project works in; null where the server takes no folders. */
  projectFolder: ProjectFolderRow | null;
  existingProject: ExistingProject | null;
  refusedFolder: RefusedFolder | null;
  /** Dropping a folder on the prompt box picks it; null where a folder can't be picked. */
  onDropFolder: ((folder: File) => void) | null;
  /** Dropping what may be an export on the prompt box imports it; null in a browser. */
  onDropExport: ((file: File) => void) | null;
  /** The model profiles a project can start on; the picker is absent when there are none. */
  profiles: readonly PromptInputModelOption[];
  profile: string | undefined;
  onProfileChange: (profile: string) => void;
  /** The projects last worked on, latest first, as their cards show them; empty, none are listed. */
  recent: readonly LibraryProject[];
  /** A recent card's cover has come near the screen, so it is read now. */
  onCoverNear: (projectId: string) => void;
  /** Opens the Projects page, which also holds the archived projects the recent cards leave out. */
  onOpenLibrary: () => void;
  onOpenProject: (projectId: string) => void;
  /** A recent card's options menu, opened by the trigger given. */
  menu: (projectId: string, trigger: ReactElement) => ReactNode;
  /** The room placeholder shown while a new project is starting. */
  renderStarting: (props: StartingRoomProps) => ReactNode;
  onImportFile: (file: File) => void;
  /** Importing a copy of a folder; null where a project can work in the folder itself. */
  folderImport: {
    /** Opens the browser's own folder picker; null where it has none, and the page lists a folder's files instead. */
    onPick: (() => void) | null;
    onFiles: (files: readonly File[]) => void;
  } | null;
  /** A chosen import, read and waiting on the person's go-ahead. */
  importReview: ImportReview | null;
};
