import { wording } from "../config.ts";
import {
  EXPORT_SECTIONS,
  type ExportSection,
} from "@corbits-builder/schemas/project";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  archiveProject,
  exportProject as exportProjectArchive,
  exportSections,
  renameProject,
  restoreProject,
  shipProject,
} from "../api/projects.ts";
import { downloadBlob } from "../lib/download.ts";
import type { NoticeAction } from "../lib/notice.ts";
import { keys } from "../queries/keys.ts";
import type {
  ExportDialogViewProps,
  ProjectMenuViewProps,
  RenameDialogViewProps,
} from "./project-menu.types.ts";

/** What the menu needs of a project: the summaries (rail, top bar) both have it. */
export type MenuProject = {
  id: string;
  title: string;
  archivedAt: string | null;
  shippedAt: string | null;
  createdAt?: string;
};

/** What a host gives the menu to act with: the project, and where each outcome goes. */
export type ProjectMenuHost = {
  project: MenuProject;
  onChanged: () => void;
  onError: (cause: unknown) => void;
  onNotice?: (
    message: string,
    complete?: boolean,
    action?: NoticeAction,
  ) => void;
  /** The project was archived; a host showing it should leave. */
  onGone?: () => void;
};

export type RenameDialogProps = {
  project: MenuProject;
  onClose: () => void;
  onChanged: () => void;
  onError: (cause: unknown) => void;
};

export type ExportDialogProps = {
  projectId: string;
  onClose: () => void;
  onExport: (sections: ExportSection[]) => void;
};

/**
 * Saves the project zip of the given sections, named after the project, and returns the note on
 * which app version its build carries, when it has one.
 */
async function exportProject(
  project: MenuProject,
  sections: readonly ExportSection[],
) {
  const { filename, archive, note } = await exportProjectArchive(
    project.id,
    sections,
  );
  downloadBlob(archive, filename);
  return note;
}

export function useProjectMenu({
  project,
  onChanged,
  onError,
  onNotice,
  onGone,
}: ProjectMenuHost): {
  view: Omit<
    ProjectMenuViewProps,
    | "trigger"
    | "align"
    | "side"
    | "sideOffset"
    | "renameDialog"
    | "exportDialog"
  >;
  /** What the rename dialog needs while it is open. */
  renameDialog: RenameDialogProps | null;
  /** What the export dialog needs while it is open. */
  exportDialog: ExportDialogProps | null;
} {
  const [renaming, setRenaming] = useState(false);
  // Export asks which parts to put in the zip.
  const [exporting, setExporting] = useState(false);

  const act = async (work: () => Promise<void>) => {
    try {
      await work();
      onChanged();
    } catch (cause) {
      onError(cause);
    }
  };

  const runExport = async (sections: ExportSection[]) => {
    try {
      await act(async () => {
        const note = await exportProject(project, sections);
        if (note !== undefined) onNotice?.(note, true);
      });
    } finally {
      setExporting(false);
    }
  };

  return {
    view: {
      archived: Boolean(project.archivedAt),
      shipped: Boolean(project.shippedAt),
      onRename: () => setRenaming(true),
      onExport: () => setExporting(true),
      onToggleShipped: () =>
        void act(() => shipProject(project.id, !project.shippedAt)),
      onToggleArchived: () =>
        void act(async () => {
          if (project.archivedAt) return restoreProject(project.id);
          await archiveProject(project.id);
          onGone?.();
        }),
    },
    renameDialog: renaming
      ? {
          project,
          onClose: () => setRenaming(false),
          onChanged,
          onError,
        }
      : null,
    exportDialog: exporting
      ? {
          projectId: project.id,
          onClose: () => setExporting(false),
          onExport: (sections) => void runExport(sections),
        }
      : null,
  };
}

const PLANNING_ONLY: readonly ExportSection[] = ["planning"];

/** Reads which sections the project has; a failed check leaves the planning documents and says why. */
export function useExportDialog({
  projectId,
  onClose,
  onExport,
}: ExportDialogProps): ExportDialogViewProps {
  const sectionsQuery = useQuery({
    queryKey: keys.exportSections(projectId),
    queryFn: async (): Promise<ExportSection[]> => [
      ...(await exportSections(projectId)),
    ],
    meta: { persist: false },
    retry: false,
  });
  const [overrides, setOverrides] = useState<Map<ExportSection, boolean>>(
    () => new Map(),
  );
  const available = sectionsQuery.isPending
    ? null
    : sectionsQuery.isError || !Array.isArray(sectionsQuery.data)
      ? PLANNING_ONLY
      : sectionsQuery.data;
  const failure = sectionsQuery.isError
    ? wording.exportProject.sectionsFailed(
        sectionsQuery.error instanceof Error
          ? sectionsQuery.error.message
          : String(sectionsQuery.error),
      )
    : null;
  const isChosen = (section: ExportSection) =>
    available !== null &&
    available.includes(section) &&
    (overrides.get(section) ?? true);

  return {
    loading: available === null,
    failure,
    sections: EXPORT_SECTIONS.map((section) => ({
      section,
      available: available !== null && available.includes(section),
      chosen: isChosen(section),
    })),
    onChoose: (section, checked) =>
      setOverrides((current) => new Map(current).set(section, checked)),
    onExport: () => onExport(EXPORT_SECTIONS.filter(isChosen)),
    onClose,
  };
}

export function useRenameDialog({
  project,
  onClose,
  onChanged,
  onError,
}: RenameDialogProps): RenameDialogViewProps {
  const [name, setName] = useState(project.title);
  const rename = useMutation({
    mutationFn: (title: string) => renameProject(project.id, title),
    onSuccess: () => {
      onChanged();
      onClose();
    },
    onError: (cause) => {
      onError(cause);
    },
  });

  // Edits are explicit: nothing is written until Save, which then closes
  // the dialog. Save is offered only once there is a change to keep.
  const nextTitle = name.trim();
  const dirty = nextTitle.length > 0 && nextTitle !== project.title;
  const save = () => {
    if (!dirty || rename.isPending) return;
    rename.mutate(nextTitle);
  };
  return {
    name,
    onNameChange: setName,
    canSave: dirty,
    saving: rename.isPending,
    onSave: save,
    onClose,
  };
}
