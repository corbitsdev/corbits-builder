import { formatRelativeTime } from "@corbits/react-ui";
import { useState } from "react";
import {
  useLibraryView,
  writeLibraryView,
} from "../../lib/library-view-setting.ts";
import type { ProjectSummary } from "../../api/types.ts";
import type { NoticeAction } from "../../lib/notice.ts";
import { useProjectCovers } from "./project-cover.model.ts";
import type { ProjectMenuHost } from "../project-menu.model.ts";
import type { LibraryFilter, LibraryProject } from "./project-cards.tsx";
import type { ProjectLibraryViewProps } from "./project-library.types.ts";

export type ProjectLibraryProps = {
  projects: readonly ProjectSummary[];
  /** The list has been read at least once. */
  loaded: boolean;
  failed: boolean;
  onOpen: (projectId: string) => void;
  onNewProject: () => void;
  onChanged: () => void;
  onError: (cause: unknown) => void;
  onNotice: (
    message: string,
    complete?: boolean,
    action?: NoticeAction,
  ) => void;
};

type PendingFocus = {
  id: string;
  before: readonly ProjectSummary[];
  target: { index: number };
};

/** A project as its card shows it, with the cover read for it so far. */
export const libraryProject = (
  project: ProjectSummary,
  cover: LibraryProject["cover"],
): LibraryProject => ({
  id: project.id,
  title: project.title,
  stage: project.archivedAt ? "archived" : project.stage,
  lastActivityAt: project.lastActivityAt,
  lastActive: formatRelativeTime(project.lastActivityAt),
  removal: project.removal?.status,
  cover,
});

function statusOf(
  loaded: boolean,
  failed: boolean,
): ProjectLibraryViewProps["status"] {
  if (loaded) return "ready";
  return failed ? "failed" : "loading";
}

export function useProjectLibrary({
  projects,
  loaded,
  failed,
  onOpen,
  onNewProject,
  onChanged,
  onError,
  onNotice,
}: ProjectLibraryProps): {
  view: Omit<ProjectLibraryViewProps, "menu">;
  /** What the options menu of a listed project needs. */
  menuOf: (projectId: string) => ProjectMenuHost;
} {
  const [filter, setFilter] = useState<LibraryFilter | null>(null);
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null);
  const layout = useLibraryView();
  const sorted = projects.toSorted((a, b) =>
    b.lastActivityAt.localeCompare(a.lastActivityAt),
  );
  const visible = sorted.filter((project) => !project.archivedAt);
  const matching = (of: LibraryFilter) =>
    of === "archived"
      ? sorted.filter((project) => project.archivedAt)
      : visible.filter((project) => project.stage === of);
  const shown = filter === null ? visible : matching(filter);
  // A list's small swatch has no room for a page.
  const { covers, onNear } = useProjectCovers(
    shown.map((project) => project.id),
    layout === "grid",
  );

  // A menu action can take its card out of the filter; once the list has been read again, the
  // page is told where the card was, so focus can move to the card now in its place.
  const focusAfterChange =
    pendingFocus !== null &&
    pendingFocus.before !== projects &&
    !shown.some((project) => project.id === pendingFocus.id)
      ? pendingFocus.target
      : null;

  return {
    view: {
      status: statusOf(loaded, failed),
      filter,
      onFilterChange: (next) => {
        setPendingFocus(null);
        setFilter(next);
      },
      counts: {
        idea: matching("idea").length,
        building: matching("building").length,
        shipped: matching("shipped").length,
        archived: matching("archived").length,
      },
      projects: shown.map((project, index) =>
        libraryProject(project, covers[index]!),
      ),
      layout,
      onLayoutChange: writeLibraryView,
      onOpen,
      onNewProject,
      onCoverNear: onNear,
      focusAfterChange,
    },
    menuOf: (projectId) => {
      const index = shown.findIndex((project) => project.id === projectId);
      return {
        project: shown[index]!,
        onChanged: () => {
          setPendingFocus({
            id: projectId,
            before: projects,
            target: { index },
          });
          onChanged();
        },
        onError,
        onNotice,
        onRemovalStarted: () => onOpen(projectId),
      };
    },
  };
}
