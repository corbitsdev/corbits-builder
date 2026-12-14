import type { ReactElement, ReactNode } from "react";
import type { ExportSection } from "@corbits-builder/schemas/project";

export type ProjectMenuViewProps = {
  /** The element that opens the menu: the rail row's ellipsis, the top bar's title. */
  trigger: ReactElement;
  align: "start" | "end";
  side: "bottom" | "right";
  sideOffset: number;
  /** An archived project refuses every change until it is unarchived, so it offers only that. */
  archived: boolean;
  /** A shipped project offers to reopen rather than to mark it shipped. */
  shipped: boolean;
  onRename: () => void;
  onExport: () => void;
  onToggleShipped: () => void;
  onToggleArchived: () => void;
  /** The rename dialog while it is open, else null. */
  renameDialog: ReactNode;
  /** The export dialog while it is open, else null. */
  exportDialog: ReactNode;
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
