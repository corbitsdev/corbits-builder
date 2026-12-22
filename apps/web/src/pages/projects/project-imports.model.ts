import { useState } from "react";
import { toast } from "sonner";
import type { ProjectImport } from "@corbits-builder/schemas/project-import";
import {
  DOCUMENT_LABELS,
  NON_APP_DOCUMENT_KINDS,
  type RepositoryImport,
  type SuggestedReason,
} from "@corbits-builder/schemas/repository-import";
import { wording } from "../../config.ts";
import { ApiFailure } from "../../api/types.ts";
import { importProject, readImportFile } from "../../api/projects.ts";
import {
  canPickDirectory,
  describeBytes,
  listedDirectory,
  pickDirectory,
  readDirectory,
  type PickedDirectory,
} from "../../api/repository.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { useServerFeatures } from "../../queries/server-features.ts";
import type {
  FolderReading,
  ImportReview,
  ProjectsViewProps,
} from "./projects.types.ts";

type PendingRepository = {
  picked: PickedDirectory;
  reading: RepositoryImport;
  choices: Map<string, SuggestedReason>;
  excluded: Set<string>;
};

const failure = (cause: unknown) =>
  cause instanceof ApiFailure ? cause.detail.message : String(cause);

export function folderReading({
  picked,
  reading: { report, file },
  choices,
  excluded,
}: PendingRepository): FolderReading {
  return {
    title: report.title,
    folderName: picked.name,
    code: report.app
      ? { files: report.app.files, size: describeBytes(report.app.bytes) }
      : null,
    found: NON_APP_DOCUMENT_KINDS.filter(
      (kind) => report.found[kind] !== undefined,
    ).map((kind) => DOCUMENT_LABELS[kind]),
    toWrite: NON_APP_DOCUMENT_KINDS.filter((kind) =>
      report.missing.includes(kind),
    ).map((kind) => DOCUMENT_LABELS[kind]),
    empty: file.documents.length === 0,
    warnings: report.warnings,
    leaveOut: [...choices].map(([path, reason]) => ({
      path,
      reason: wording.importProject.folderReasons[reason],
      leftOut: excluded.has(path),
    })),
  };
}

function useRepositoryImport(params: {
  setActivity: (activity: ProjectsViewProps["activity"]) => void;
  clearFileImport: () => void;
  importFile: (
    name: string,
    body: ProjectImport,
    withApprovals: boolean,
  ) => Promise<void>;
}): {
  folderImport: ProjectsViewProps["folderImport"];
  review: ImportReview | null;
} {
  const { setActivity, clearFileImport, importFile } = params;
  // Unknown until the server answers, so the desktop app does not offer the copy and then drop it.
  const takesFolders = useServerFeatures().data?.appFolder;
  const [pendingRepository, setPendingRepository] =
    useState<PendingRepository | null>(null);

  const loadFolder = async (
    folder: PickedDirectory,
    initialExcluded: Set<string>,
    initialChoices: PendingRepository["choices"],
  ) => {
    setActivity("importing");
    try {
      let excluded = initialExcluded;
      let choices = initialChoices;
      for (;;) {
        const reading = await readDirectory(folder, excluded);
        const nextChoices = new Map(choices);
        const fresh: string[] = [];
        for (const { path, reason } of reading.report.suggested) {
          if (!choices.has(path)) fresh.push(path);
          nextChoices.set(path, reason);
        }
        if (fresh.length === 0) {
          setPendingRepository({
            picked: folder,
            reading,
            choices: nextChoices,
            excluded,
          });
          return;
        }
        excluded = new Set([...excluded, ...fresh]);
        choices = nextChoices;
      }
    } catch (cause) {
      toast.error(failure(cause));
    } finally {
      setActivity("idle");
    }
  };

  return {
    folderImport:
      desktopBridge === undefined || takesFolders === false
        ? {
            onPick: canPickDirectory()
              ? () =>
                  void (async () => {
                    const folder = await pickDirectory();
                    if (!folder) return;
                    clearFileImport();
                    await loadFolder(folder, new Set(), new Map());
                  })()
              : null,
            onFiles: (files: readonly File[]) => {
              const folder = listedDirectory(files);
              if (!folder) return;
              clearFileImport();
              void loadFolder(folder, new Set(), new Map());
            },
          }
        : null,
    review:
      pendingRepository === null
        ? null
        : {
            source: "folder",
            reading: folderReading(pendingRepository),
            onLeaveOut: (path: string, leftOut: boolean) => {
              const next = new Set(pendingRepository.excluded);
              if (leftOut) next.add(path);
              else next.delete(path);
              void loadFolder(
                pendingRepository.picked,
                next,
                pendingRepository.choices,
              );
            },
            onImport: () =>
              void importFile(
                pendingRepository.picked.name,
                { file: pendingRepository.reading.file, omitted: [] },
                false,
              ),
            onCancel: () => setPendingRepository(null),
          },
  };
}

export function useProjectImports(params: {
  profile: string | undefined;
  setActivity: (activity: ProjectsViewProps["activity"]) => void;
  onChanged: () => void;
  onOpen: (projectId: string) => void;
  /** Takes a dropped file that turns out to be no export. */
  onAttach: (files: readonly File[]) => void;
}) {
  const { profile, setActivity, onChanged, onOpen, onAttach } = params;
  const [pendingImport, setPendingImport] = useState<{
    name: string;
    body: ProjectImport;
  } | null>(null);

  const importFile = async (
    name: string,
    { file, omitted }: ProjectImport,
    withApprovals: boolean,
  ) => {
    setPendingImport(null);
    const importing = toast.loading(wording.importProject.importing(name));
    setActivity("importing");
    try {
      const created = await importProject({
        file: withApprovals
          ? file
          : {
              ...file,
              documents: file.documents.map((document) => ({
                ...document,
                approved: false,
              })),
            },
        ...(profile === undefined ? {} : { profile }),
      });
      toast.success(wording.importProject.imported(name), {
        id: importing,
        ...(omitted.length > 0
          ? { description: wording.importProject.omitted(omitted) }
          : {}),
      });
      onChanged();
      onOpen(created.projectId);
    } catch (cause) {
      toast.error(failure(cause), { id: importing });
    } finally {
      setActivity("idle");
    }
  };

  const reviewImport = async (name: string, body: ProjectImport) => {
    if (body.file.documents.some((document) => document.approved))
      setPendingImport({ name, body });
    else await importFile(name, body, true);
  };

  const readImport = async (
    file: File,
    onUnreadable: (cause: unknown) => void,
  ) => {
    let body: ProjectImport;
    // An export can take a while to read, and a start or a second import meanwhile would make
    // another project.
    setActivity("importing");
    try {
      body = await readImportFile(file);
    } catch (cause) {
      onUnreadable(cause);
      return;
    } finally {
      setActivity("idle");
    }
    await reviewImport(file.name, body);
  };

  const repo = useRepositoryImport({
    setActivity,
    clearFileImport: () => setPendingImport(null),
    importFile,
  });

  const approvals: ImportReview | null =
    pendingImport === null
      ? null
      : {
          source: "export",
          fileName: pendingImport.name,
          documents: pendingImport.body.file.documents
            .filter((document) => document.approved)
            .map((document) => document.title),
          onImport: (approve) =>
            void importFile(pendingImport.name, pendingImport.body, approve),
          onCancel: () => setPendingImport(null),
        };

  return {
    onImportFile: (file: File) =>
      void readImport(file, (cause) => toast.error(failure(cause))),
    onDropExport:
      desktopBridge === undefined
        ? null
        : (file: File) => void readImport(file, () => onAttach([file])),
    folderImport: repo.folderImport,
    importReview: approvals ?? repo.review,
  };
}
