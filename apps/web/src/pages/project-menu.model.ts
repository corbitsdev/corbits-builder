import { wording } from "../config.ts";
import {
  EXPORT_SECTIONS,
  type ExportSection,
  type ProjectView,
} from "@corbits-builder/schemas/project";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  archiveProject,
  cancelRemoval,
  changedBlockers,
  deleteProject,
  exportProject as exportProjectArchive,
  exportSections,
  getProject,
  renameProject,
  restoreProject,
  shipProject,
  startRemoval,
} from "../api/projects.ts";
import type { ProjectSummary } from "../api/types.ts";
import { downloadBlob } from "../lib/download.ts";
import { humanFaultWithCode } from "../lib/human-fault.ts";
import type { NoticeAction } from "../lib/notice.ts";
import { keys } from "../queries/keys.ts";
import type {
  DeleteDialogViewProps,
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
  /** Only while a removal is started. */
  removal?: ProjectSummary["removal"];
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
  /** The project was archived or deleted; a host showing it should leave. */
  onGone?: () => void;
  /** Opens the project, whose chat does the removal just started; absent where it is already open. */
  onRemovalStarted?: () => void;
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

export type DeleteDialogProps = {
  project: MenuProject;
  onClose: () => void;
  onDeleted: () => void;
  onStarted: () => void;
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

/**
 * Asks about deleting the project or cancels its started removal, from its menu and from its room.
 */
export function useProjectRemoval({
  project,
  onChanged,
  onError,
  onGone,
  onRemovalStarted,
}: Omit<ProjectMenuHost, "onNotice">): {
  /** Opens the dialog, which says what goes before anything is deleted. */
  onDelete: () => void;
  onCancel: () => void;
  /** A cancel is on its way. */
  busy: boolean;
  /** What the delete dialog needs while it is open. */
  dialog: DeleteDialogProps | null;
} {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const reread = () => {
    void queryClient.invalidateQueries({
      queryKey: keys.project.of(project.id),
    });
    onChanged();
  };
  const onDeleted = () => {
    setAsking(false);
    onGone?.();
    onChanged();
  };
  const cancel = useMutation({
    mutationFn: () => cancelRemoval(project.id),
    onSuccess: reread,
    onError,
  });
  return {
    onDelete: () => setAsking(true),
    onCancel: () => cancel.mutate(),
    busy: cancel.isPending,
    dialog: !asking
      ? null
      : {
          project,
          onClose: () => setAsking(false),
          onDeleted,
          onStarted: () => {
            setAsking(false);
            reread();
            onRemovalStarted?.();
          },
        },
  };
}

export function useProjectMenu({ onNotice, ...host }: ProjectMenuHost): {
  view: Omit<
    ProjectMenuViewProps,
    | "trigger"
    | "align"
    | "side"
    | "sideOffset"
    | "renameDialog"
    | "exportDialog"
    | "deleteDialog"
  >;
  /** What the rename dialog needs while it is open. */
  renameDialog: RenameDialogProps | null;
  /** What the export dialog needs while it is open. */
  exportDialog: ExportDialogProps | null;
  /** What the delete dialog needs while it is open. */
  deleteDialog: DeleteDialogProps | null;
} {
  const { project, onChanged, onError, onGone } = host;
  const [renaming, setRenaming] = useState(false);
  // Export asks which parts to put in the zip.
  const [exporting, setExporting] = useState(false);

  const removal = useProjectRemoval(host);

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
      onDelete: removal.onDelete,
      onCancelRemoval: project.removal === undefined ? null : removal.onCancel,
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
    deleteDialog: removal.dialog,
  };
}

/** What deleting a project removes and what stays, as the dialog says it. */
function deleteConsequences({
  appFolder,
}: Pick<ProjectView, "appFolder">): readonly string[] {
  const words = wording.deleteProject;
  if (appFolder === undefined) return [words.allGoes];
  const { shortPath, available } = appFolder;
  return [
    words.folderGoes,
    available ? words.folderStays(shortPath) : words.folderMissing(shortPath),
  ];
}

/** Reads what deleting the project leaves behind and what must be dealt with first. */
export function useDeleteDialog({
  project,
  onClose,
  onDeleted,
  onStarted,
}: DeleteDialogProps): DeleteDialogViewProps {
  const words = wording.deleteProject;
  const queryClient = useQueryClient();
  const queryKey = keys.project.of(project.id);
  const read = useQuery({
    queryKey,
    queryFn: ({ signal }) => getProject(project.id, signal),
    refetchOnMount: "always",
    retry: false,
  });
  const [failure, setFailure] = useState<string | null>(null);
  const blockers = read.data?.removal.blockers ?? [];
  const shown = blockers.map(({ key }) => key);
  const refused = async (cause: unknown, fallback: string) => {
    const changed = await changedBlockers(cause);
    if (changed !== undefined)
      queryClient.setQueryData<ProjectView>(
        queryKey,
        (view) =>
          view && {
            ...view,
            removal: { ...view.removal, blockers: [...changed] },
          },
      );
    setFailure(await humanFaultWithCode(cause, fallback));
  };
  const remove = useMutation({
    mutationFn: () => deleteProject(project.id, shown),
    onMutate: () => setFailure(null),
    onSuccess: onDeleted,
    onError: (cause) => refused(cause, words.failed),
  });
  const start = useMutation({
    mutationFn: () => startRemoval(project.id, shown),
    onMutate: () => setFailure(null),
    onSuccess: onStarted,
    onError: (cause) => refused(cause, words.startFailed),
  });
  // What was read before may be out of date, such as a folder moved since.
  const settled = read.isFetchedAfterMount;
  const known = settled && read.isSuccess;
  const stated = known ? blockers : [];
  const before = stated.filter((each) => each.preRemovalAction !== undefined);
  return {
    title: project.title,
    loading: !settled,
    consequences: known ? deleteConsequences(read.data) : [],
    before,
    cannotDo: stated.filter((each) => each.preRemovalAction === undefined),
    canDelete: known,
    deleting: remove.isPending,
    start:
      before.length === 0 || read.data?.removal.status === "removing"
        ? null
        : {
            restores: read.data?.status === "archived",
            starting: start.isPending,
            onStart: () => start.mutate(),
          },
    failure: settled && read.isError ? words.readFailed : failure,
    onDelete: () => remove.mutate(),
    onClose,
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
