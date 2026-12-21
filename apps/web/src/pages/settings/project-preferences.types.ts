import type { AppFolderIsolation } from "@corbits-builder/schemas/project";

export type ProjectPreferencesViewProps = {
  /** The saved settings as they stand; null until they are read. */
  settings: {
    /** The projects folder, the home folder written as ~. */
    root: string;
    /** Why no project can be made in that folder. */
    refusal: string | null;
    /** The mode a new project's coder runs in unless its creation says otherwise. */
    isolation: AppFolderIsolation;
  } | null;
  /** Why the settings could not be read. */
  fault: string | null;
  onRetryRead: () => void;
  saving: boolean;
  saveError: string | null;
  /** Asks for another projects folder; null in a browser, which has no folder dialog to give a path. */
  onChooseRoot: (() => void) | null;
  onChangeIsolation: (isolation: AppFolderIsolation) => void;
};
