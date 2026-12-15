import { useState } from "react";
import { toast } from "sonner";
import type { ProjectImport } from "@corbits-builder/schemas/project-import";
import {
  DOCUMENT_LABELS,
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
import type { FolderReading, ProjectsViewProps } from "./projects.types.ts";

type PendingRepository = {
  picked: PickedDirectory;
  reading: RepositoryImport;
  choices: Map<string, SuggestedReason>;
  excluded: Set<string>;
};

const failure = (cause: unknown) =>
  cause instanceof ApiFailure ? cause.detail.message : String(cause);

function repositoryChoices(
  previous: PendingRepository["choices"],
  { report }: RepositoryImport,
): PendingRepository["choices"] {
  const choices = new Map(previous);
  for (const { path, reason } of report.suggested) choices.set(path, reason);
  return choices;
}

const isDocumentLabelKey = (
  kind: string,
): kind is keyof typeof DOCUMENT_LABELS => Object.hasOwn(DOCUMENT_LABELS, kind);

const documentNames = (kinds: readonly string[]) =>
  kinds.flatMap((kind) =>
    kind !== "app" && isDocumentLabelKey(kind) ? [DOCUMENT_LABELS[kind]] : [],
  );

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
    found: documentNames(file.documents.map((document) => document.kind)),
    toWrite: documentNames(report.missing),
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
}) {
  const { setActivity, clearFileImport, importFile } = params;
  const [pendingRepository, setPendingRepository] =
    useState<PendingRepository | null>(null);

  const readFolder = async (
    folder: PickedDirectory,
    excluded: Set<string>,
    choices: PendingRepository["choices"],
  ) => {
    const reading = await readDirectory(folder, excluded);
    const next = repositoryChoices(choices, reading);
    const fresh = reading.report.suggested
      .map(({ path }) => path)
      .filter((path) => !choices.has(path));
    if (fresh.length > 0)
      return readFolder(folder, new Set([...excluded, ...fresh]), next);
    setPendingRepository({ picked: folder, reading, choices: next, excluded });
  };

  const runFolderRead = async (run: () => Promise<void>) => {
    setActivity("importing");
    try {
      await run();
    } catch (cause) {
      toast.error(failure(cause));
    } finally {
      setActivity("idle");
    }
  };

  const chooseFolder = async (folder: PickedDirectory | undefined) => {
    if (!folder) return;
    clearFileImport();
    await runFolderRead(() => readFolder(folder, new Set(), new Map()));
  };

  const pickFolder = async () => chooseFolder(await pickDirectory());

  const leaveOut = async (path: string, leftOut: boolean) => {
    if (!pendingRepository) return;
    const next = new Set(pendingRepository.excluded);
    if (leftOut) next.add(path);
    else next.delete(path);
    await runFolderRead(() =>
      readFolder(pendingRepository.picked, next, pendingRepository.choices),
    );
  };

  return {
    onPickFolder: canPickDirectory() ? () => void pickFolder() : null,
    onImportFolderFiles: (files: readonly File[]) =>
      void chooseFolder(listedDirectory(files)),
    folder:
      pendingRepository === null
        ? null
        : {
            reading: folderReading(pendingRepository),
            onLeaveOut: (path: string, leftOut: boolean) =>
              void leaveOut(path, leftOut),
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
}) {
  const { profile, setActivity, onChanged, onOpen } = params;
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

  const chooseImport = async (file: File) => {
    try {
      const body = await readImportFile(file);
      if (body.file.documents.some((document) => document.approved))
        setPendingImport({ name: file.name, body });
      else await importFile(file.name, body, true);
    } catch (cause) {
      toast.error(failure(cause));
    }
  };

  const repo = useRepositoryImport({
    setActivity,
    clearFileImport: () => setPendingImport(null),
    importFile,
  });

  return {
    onImportFile: (file: File) => void chooseImport(file),
    ...repo,
    approvals:
      pendingImport === null
        ? null
        : {
            fileName: pendingImport.name,
            documents: pendingImport.body.file.documents
              .filter((document) => document.approved)
              .map((document) => document.title),
            onImport: (approve: boolean) =>
              void importFile(pendingImport.name, pendingImport.body, approve),
            onCancel: () => setPendingImport(null),
          },
  };
}
