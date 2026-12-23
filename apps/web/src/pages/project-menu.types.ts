import type { ReactElement, ReactNode } from "react";
import type {
  ExportSection,
  ProjectRemovalBlocker,
} from "@corbits-builder/schemas/project";

export type ProjectMenuViewProps = {
  /** The element that opens the menu: the rail row's ellipsis, the top bar's title. */
  trigger: ReactElement;
  align: "start" | "end";
  side: "bottom" | "right";
  sideOffset: number;
  /** An archived project refuses changes until it is restored, so it offers that instead of archiving. */
  archived: boolean;
  /** A shipped project offers to reopen rather than to mark it shipped. */
  shipped: boolean;
  onRename: () => void;
  onExport: () => void;
  onToggleShipped: () => void;
  onToggleArchived: () => void;
  onDelete: () => void;
  /** Deleting opens the dialog; a project ready to delete goes at once. */
  asksBeforeDelete: boolean;
  /** Null while no removal is started. */
  onCancelRemoval: (() => void) | null;
  /** The rename dialog while it is open, else null. */
  renameDialog: ReactNode;
  /** The export dialog while it is open, else null. */
  exportDialog: ReactNode;
  /** The dialog that confirms deleting, while it is open, else null. */
  deleteDialog: ReactNode;
};

/** Something to deal with before the project is deleted, in its plugin's words. */
type StatedBlocker = Pick<ProjectRemovalBlocker, "key" | "statement">;

export type DeleteDialogViewProps = {
  title: string;
  /** The project is still being read, so what goes with it is not known yet. */
  loading: boolean;
  /** What is deleted and what stays, a paragraph each; empty until the project is read. */
  consequences: readonly string[];
  /** What an action can clear before the project is deleted, and what none can. */
  before: readonly StatedBlocker[];
  cannotDo: readonly StatedBlocker[];
  /** Off until the project is read. */
  canDelete: boolean;
  deleting: boolean;
  /** Has Builder do the first list; null when nothing is on it, or it is being done. */
  start: {
    /** The project is archived, so starting restores it. */
    restores: boolean;
    starting: boolean;
    onStart: () => void;
  } | null;
  /** Why the project could not be read or deleted, or its removal not started. */
  failure: string | null;
  onDelete: () => void;
  onClose: () => void;
};

export type ExportDialogViewProps = {
  /** The project is still being asked what it has to export; nothing can be ticked yet. */
  loading: boolean;
  /** Why only the planning documents are offered. */
  failure: string | null;
  /** Every part an export can hold: whether the project has it, and whether it is ticked. */
  sections: readonly {
    section: ExportSection;
    available: boolean;
    chosen: boolean;
  }[];
  onChoose: (section: ExportSection, chosen: boolean) => void;
  onExport: () => void;
  onClose: () => void;
};

export type RenameDialogViewProps = {
  /** The name as typed; nothing is written until Save. */
  name: string;
  onNameChange: (name: string) => void;
  /** The typed name is one worth keeping: not blank, and not the saved one. */
  canSave: boolean;
  saving: boolean;
  onSave: () => void;
  onClose: () => void;
};
