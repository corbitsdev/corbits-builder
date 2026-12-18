import type { ReactElement, ReactNode } from "react";
import type { ViewMode } from "../../lib/library-view-setting.ts";
import type { LibraryFilter, LibraryProject } from "./project-cards.tsx";

export type ProjectLibraryViewProps = {
  /** Whether the projects have been read, are still being read, or could not be. */
  status: "loading" | "failed" | "ready";
  /** The filter pressed; null is All, every project that is not archived. */
  filter: LibraryFilter | null;
  onFilterChange: (filter: LibraryFilter | null) => void;
  /** How many projects each filter holds, shown once they have been read. */
  counts: Readonly<Record<LibraryFilter, number>>;
  /** The projects the filter leaves, in the order to show them. */
  projects: readonly LibraryProject[];
  layout: ViewMode;
  onLayoutChange: (layout: ViewMode) => void;
  onOpen: (projectId: string) => void;
  onNewProject: () => void;
  /** A card's cover has come within a screen of the viewport, which is when its mockup is worth reading. */
  onCoverNear: (projectId: string) => void;
  /** A card's options menu, opened by the trigger the page draws for it. */
  menu: (projectId: string, trigger: ReactElement) => ReactNode;
  focusAfterChange: { index: number } | null;
};
