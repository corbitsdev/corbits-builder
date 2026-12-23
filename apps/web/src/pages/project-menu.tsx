import type { ReactElement } from "react";
import {
  useDeleteDialog,
  useExportDialog,
  useRenameDialog,
  useProjectMenu,
  type DeleteDialogProps,
  type ExportDialogProps,
  type RenameDialogProps,
  type ProjectMenuHost,
} from "./project-menu.model.ts";
import {
  DeleteDialogView,
  ExportDialogView,
  RenameDialogView,
  ProjectMenuView,
} from "./project-menu.view.tsx";

type ProjectMenuProps = ProjectMenuHost & {
  /** The element that opens the menu: the rail row's ellipsis, the top bar's title. */
  trigger: ReactElement;
  align?: "start" | "end";
  /** Which side of the trigger it opens on: below it, or beside it to the right. */
  side?: "bottom" | "right";
  /** How far it opens from the trigger, along that side and across it. */
  sideOffset?: number;
};

export function ProjectMenu({
  trigger,
  align = "end",
  side = "bottom",
  sideOffset = 4,
  ...host
}: ProjectMenuProps) {
  const { view, renameDialog, exportDialog, deleteDialog } =
    useProjectMenu(host);
  return (
    <ProjectMenuView
      {...view}
      trigger={trigger}
      align={align}
      side={side}
      sideOffset={sideOffset}
      renameDialog={
        renameDialog === null ? null : <RenameDialog {...renameDialog} />
      }
      exportDialog={
        exportDialog === null ? null : <ExportDialog {...exportDialog} />
      }
      deleteDialog={
        deleteDialog === null ? null : <DeleteDialog {...deleteDialog} />
      }
    />
  );
}

function ExportDialog(props: ExportDialogProps) {
  return <ExportDialogView {...useExportDialog(props)} />;
}

/** The dialog that asks before a project is deleted, for its menu and its room. */
export function DeleteDialog(props: DeleteDialogProps) {
  return <DeleteDialogView {...useDeleteDialog(props)} />;
}

function RenameDialog(props: RenameDialogProps) {
  return <RenameDialogView {...useRenameDialog(props)} />;
}
