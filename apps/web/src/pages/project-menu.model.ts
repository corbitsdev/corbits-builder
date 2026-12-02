/**
 * What a project's options menu does, matching the project operations the
 * hub offers: rename, export, the shipped mark, and archive. The hub has no
 * delete, so neither does the menu.
 */
import { wording } from "../config.ts";
import {
  EXPORT_SECTIONS,
  type ExportSection,
} from "@corbits-builder/schemas/project";
import { useEffect, useRef, useState } from "react";
import {
  archiveProject,
  exportProject as exportProjectArchive,
  exportProjectTrace,
  exportSections,
  renameProject,
  restoreProject,
  shipProject,
} from "../api/projects.ts";
import type { NoticeAction } from "../notice.ts";
import { usePreference } from "../queries/preferences.ts";
import { saveFile } from "../save-file.ts";
import type {
  ExportDialogViewProps,
  RenameDialogViewProps,
  ProjectMenuViewProps,
} from "./project-menu.view.tsx";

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
  saveFile(filename, archive);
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
  // Only one menu dialog can be open at a time.
  const [dialog, setDialog] = useState<"rename" | "export" | null>(null);
  const exportingTrace = useRef(false);

  const act = async (work: () => Promise<unknown>) => {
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
      setDialog((current) => {
        if (current === "export") return null;
        return current;
      });
    }
  };

  // Nothing in the project changes, so the host is told it was saved, not asked to read again.
  const exportTrace = async () => {
    if (exportingTrace.current) return;
    exportingTrace.current = true;
    try {
      const { filename, archive } = await exportProjectTrace(project.id);
      saveFile(filename, archive);
      onNotice?.(wording.exportTrace.saved, true);
    } catch (cause) {
      onError(cause);
    } finally {
      exportingTrace.current = false;
    }
  };
  // The trace export is offered only to a person who turned it on in Settings.
  let onExportTrace: (() => void) | null = null;
  if (usePreference("export_trace") === "yes")
    onExportTrace = () => void exportTrace();

  let renameDialog: RenameDialogProps | null = null;
  if (dialog === "rename") {
    renameDialog = {
      project,
      onClose: () => setDialog(null),
      onChanged,
      onError,
    };
  }
  let exportDialog: ExportDialogProps | null = null;
  if (dialog === "export") {
    exportDialog = {
      projectId: project.id,
      onClose: () => setDialog(null),
      onExport: (sections) => void runExport(sections),
    };
  }

  return {
    view: {
      archived: Boolean(project.archivedAt),
      shipped: Boolean(project.shippedAt),
      onRename: () => setDialog("rename"),
      onExport: () => setDialog("export"),
      onExportTrace,
      onToggleShipped: () =>
        void act(() => shipProject(project.id, !project.shippedAt)),
      onToggleArchived: () =>
        void act(async () => {
          if (project.archivedAt) return restoreProject(project.id);
          await archiveProject(project.id);
          onGone?.();
        }),
    },
    renameDialog,
    exportDialog,
  };
}

/** Reads which sections the project has; a failed check leaves the planning documents and says why. */
export function useExportDialog({
  projectId,
  onClose,
  onExport,
}: ExportDialogProps): ExportDialogViewProps {
  const [available, setAvailable] = useState<Set<ExportSection> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<ExportSection>>(() => new Set());
  useEffect(() => {
    let current = true;
    async function loadSections() {
      try {
        const sections = await exportSections(projectId);
        if (!current) return;
        setAvailable(sections);
        setChosen(new Set(sections));
      } catch (cause) {
        if (!current) return;
        const planning = new Set<ExportSection>(["planning"]);
        setFailure(
          wording.exportProject.sectionsFailed(
            cause instanceof Error ? cause.message : String(cause),
          ),
        );
        setAvailable(planning);
        setChosen(new Set(planning));
      }
    }
    void loadSections();
    return () => {
      current = false;
    };
  }, [projectId]);
  return {
    loading: available === null,
    failure,
    sections: EXPORT_SECTIONS.map((section) => ({
      section,
      available: available !== null && available.has(section),
      chosen: chosen.has(section),
    })),
    onChoose: (section, checked) =>
      setChosen((current) => {
        const next = new Set(current);
        if (checked) next.add(section);
        else next.delete(section);
        return next;
      }),
    onExport: () =>
      onExport(EXPORT_SECTIONS.filter((section) => chosen.has(section))),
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
  const [saving, setSaving] = useState(false);

  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      onChanged();
      return true;
    } catch (cause) {
      onError(cause);
      return false;
    }
  };

  // Edits are explicit: nothing is written until Save, which then closes
  // the dialog. Save is offered only once there is a change to keep.
  const nextTitle = name.trim();
  const dirty = nextTitle.length > 0 && nextTitle !== project.title;
  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const ok = await act(() => renameProject(project.id, nextTitle));
    setSaving(false);
    if (ok) onClose();
  };
  return {
    name,
    onNameChange: setName,
    canSave: dirty,
    saving,
    onSave: () => void save(),
    onClose,
  };
}
