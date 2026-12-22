import type { AppFolderIsolation } from "@corbits-builder/schemas/project";

/** How the project's coder runs its commands, as the row shows it and the person changes it. */
export type SandboxChoice = {
  /** Null while the default a new project would get is not known. */
  isolation: AppFolderIsolation | null;
  onChange: (isolation: AppFolderIsolation) => void;
  /** What switching to Sandboxed does, said under it in the menu; null where it does nothing more. */
  sandboxedHint: string | null;
};

/** The folder menu's other answers: the new folder a project gets by default, and the system's dialog. */
export type FolderChoice = {
  /** Where a new folder is made, as the row's label says it while none is picked. */
  newFolder: string;
  onNewFolder: () => void;
  onPick: () => void;
};

/** The row under a prompt box that says which folder the project works in, and what holds there. */
export type ProjectFolderRow = {
  /** The folder's name, or where a new folder is made. */
  label: string;
  /** The folder's full path, shown on hover; null while it is still to be made. */
  path: string | null;
  sandbox: SandboxChoice;
  /** The page is busy, so the row's controls wait. */
  disabled: boolean;
  /** Where else the project can work; null where there is none to choose, as in a room or a browser. */
  choice: FolderChoice | null;
  /** The offer to import the project file the folder holds; null when it holds none. */
  asProject: { checked: boolean; onChange: (checked: boolean) => void } | null;
  /** What the person should know about the folder before starting in it. */
  note: string | null;
  /** Why no project can be made there. */
  refusal: string | null;
};

export const folderName = (path: string) =>
  path.split("/").findLast((part) => part !== "") ?? path;

/** The row of a project that has its folder, which is set at creation: only the mode can change. */
export const settledFolder = (
  path: string,
  sandbox: SandboxChoice,
): ProjectFolderRow => ({
  label: folderName(path),
  path,
  sandbox,
  disabled: false,
  choice: null,
  asProject: null,
  note: null,
  refusal: null,
});
