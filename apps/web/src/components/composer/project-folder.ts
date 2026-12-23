import type { AppFolderIsolation } from "@corbits-builder/schemas/project";

/** How the project's coder runs its commands, as the row shows it and the person changes it. */
export type SandboxChoice = {
  isolation: AppFolderIsolation;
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

/** A project's own folder, which is set at creation, so only its mode can change. */
export type SettledFolder = { path: string; sandbox: SandboxChoice };

/** The row under the home page's prompt box: where a new project will work, and what holds there. */
export type ProjectFolderRow = {
  /** The folder's name, or where a new folder is made. */
  label: string;
  /** The folder's full path, shown on hover; null while it is still to be made. */
  path: string | null;
  /** Null until the server has said which mode a new project gets. */
  sandbox: SandboxChoice | null;
  /** The page is busy, so the row's controls wait. */
  disabled: boolean;
  /** Where else the project can work; null in a browser, which has no folder dialog to give a path. */
  choice: FolderChoice | null;
  /** The offer to import the project file the folder holds; null when it holds none. */
  asProject: { checked: boolean; onChange: (checked: boolean) => void } | null;
  /** The offer to convert the code in the folder to a project; null when it holds none, or a project file. */
  analyze: { checked: boolean; onChange: (checked: boolean) => void } | null;
  /** What the person should know about the folder before starting in it. */
  notes: readonly string[];
  /** Why no project can be made there. */
  refusal: string | null;
};

export const folderName = (path: string) =>
  path.split("/").findLast((part) => part !== "") ?? path;
