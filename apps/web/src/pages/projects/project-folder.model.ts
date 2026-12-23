import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AppFolderAdmissionRefusal,
  FolderImportRefusal,
} from "@corbits-builder/schemas/app-files";
import {
  NAMED_FROM_LENGTH,
  type AppFolderInspection,
  type AppFolderIsolation,
} from "@corbits-builder/schemas/project";
import type { createProject, importProjectFolder } from "../../api/projects.ts";
import { ApiFailure } from "../../api/types.ts";
import {
  folderName,
  type ProjectFolderRow,
} from "../../components/composer/project-folder.ts";
import { wording } from "../../config.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { appFolderInspectionQuery } from "../../queries/app-folders.ts";
import { keys } from "../../queries/keys.ts";
import { useServerFeatures } from "../../queries/server-features.ts";

const text = wording.projectFolder;

/** Where a new project will work: a picked folder, or with no path a new one. */
export type ProjectPlace = {
  path: string | null;
  /** Import the project file the folder holds rather than start afresh in it. */
  asProject: boolean;
  /** The mode the person chose for this project; undefined leaves it to their saved default. */
  isolation: AppFolderIsolation | undefined;
};

/** A refusal the server gave to a start, which looking at the folder beforehand did not find. */
export type StartRefusal = {
  message: string;
  /** It refuses the folder itself, not only the project file in it. */
  ofFolder: boolean;
};

/** What a failed start says of its folder; null when it failed for another reason. */
export function startRefusal(cause: unknown): StartRefusal | null {
  if (!(cause instanceof ApiFailure)) return null;
  const { code, message } = cause.detail;
  const ofFolder = AppFolderAdmissionRefusal.allows(code);
  return ofFolder || FolderImportRefusal.allows(code)
    ? { message, ofFolder }
    : null;
}

/** Where a new folder is made, once the server has said where the projects folder is. */
const newFolderLabel = (projectsFolder: AppFolderInspection | undefined) =>
  projectsFolder === undefined
    ? text.newFolder
    : text.newFolderIn(projectsFolder.path);

export type FolderReading = {
  picked: string | null;
  /** Whether a project file the folder holds is to be imported. */
  asProject: boolean;
  /** Undefined until the server has looked. */
  inspection: AppFolderInspection | undefined;
  /** The server could not be asked to look. */
  failed: boolean;
  refused: StartRefusal | null;
};

/** What the row says of a folder, and whether a project can start in it. */
export function readFolder({
  picked,
  asProject,
  inspection,
  failed,
  refused,
}: FolderReading): Pick<ProjectFolderRow, "label" | "notes" | "refusal"> & {
  offersImport: boolean;
  canStart: boolean;
} {
  let refusal = refused?.message ?? null;
  if (inspection?.refused !== undefined)
    refusal = text.folderRefusal(inspection.refused, inspection.found);
  else if (picked !== null && failed) refusal = text.notInspected;

  if (picked === null)
    return {
      label: newFolderLabel(inspection),
      notes: [],
      refusal,
      offersImport: false,
      canStart: refusal === null,
    };
  const offersImport =
    inspection?.project === true && refused?.ofFolder !== true;
  const notes: string[] = [];
  if (refusal === null) {
    if (offersImport && !asProject) notes.push(text.asProjectHint);
    if (inspection?.git === false) notes.push(text.noGit);
  }
  return {
    label: folderName(picked),
    notes,
    refusal,
    offersImport,
    // Starting before the server has looked could replace the documents the folder holds.
    canStart: refusal === null && inspection !== undefined,
  };
}

type StartRequest =
  | { via: "create"; payload: Parameters<typeof createProject>[0] }
  | { via: "import"; payload: Parameters<typeof importProjectFolder>[0] };

/** The request that starts a project from the prompt box. */
export function startRequest({
  opening,
  hasFiles,
  profile,
  place,
}: {
  opening: string;
  /** Files wait to be attached, and the opening goes with them. */
  hasFiles: boolean;
  profile: string | undefined;
  place: ProjectPlace;
}): StartRequest {
  const chosen = profile === undefined ? {} : { profile };
  const { path, asProject, isolation } = place;
  const mode = isolation === undefined ? {} : { isolation };
  if (path !== null && asProject)
    return {
      via: "import",
      payload: {
        appFolder: { path, ...mode },
        problemStatement: opening,
        ...chosen,
      },
    };
  return {
    via: "create",
    payload: {
      ...(hasFiles
        ? { nameFrom: opening.slice(0, NAMED_FROM_LENGTH) }
        : { problemStatement: opening }),
      ...(path === null && isolation === undefined
        ? {}
        : { appFolder: { ...(path === null ? {} : { path }), ...mode } }),
      ...chosen,
    },
  };
}

/**
 * The folder a new project will work in, as the row under the home page's prompt box has it. The
 * row is null where the server takes no folders.
 */
export function useProjectFolder({
  busy,
  resumes,
}: {
  busy: boolean;
  /** Whether a start with this folder goes on with a project that already has it. */
  resumes: (path: string | null) => boolean;
}) {
  const queryClient = useQueryClient();
  const takesFolders = useServerFeatures().data?.appFolder === true;
  const [picked, setPicked] = useState<string | null>(null);
  const [asProject, setAsProject] = useState(true);
  const [chosenIsolation, setChosenIsolation] =
    useState<AppFolderIsolation | null>(null);
  const [refused, setRefused] = useState<
    (StartRefusal & { at: number }) | null
  >(null);
  const inspection = useQuery({
    ...appFolderInspectionQuery(picked),
    enabled: takesFolders,
  });
  // The menu names the new folder while another is picked, so the projects folder is read apart. A
  // saved default refreshes this one, so the mode is read from it whichever folder is picked.
  const projectsFolder = useQuery({
    ...appFolderInspectionQuery(null),
    enabled: takesFolders,
  });
  const isolation = chosenIsolation ?? projectsFolder.data?.isolation;

  const choose = (path: string | null) => {
    // What was read of it before may no longer hold, and a pick is how the person asks again.
    void queryClient.resetQueries({
      queryKey: keys.appFolderInspection(path),
    });
    setPicked(path);
    setAsProject(true);
    setRefused(null);
  };
  const reading = readFolder({
    picked,
    asProject,
    inspection: inspection.data,
    failed: inspection.isError && inspection.data === undefined,
    // The folder was looked at again since, so that answer stands.
    refused:
      refused !== null && refused.at >= inspection.dataUpdatedAt
        ? refused
        : null,
  });
  // The project already holds the folder, so what a new one would find there does not apply.
  const resuming = resumes(picked);
  const offersImport = reading.offersImport && !resuming;
  const pick = desktopBridge?.folder.pick;
  const row: ProjectFolderRow = {
    label: reading.label,
    path: picked,
    sandbox:
      isolation === undefined
        ? null
        : { isolation, onChange: setChosenIsolation, sandboxedHint: null },
    disabled: busy,
    choice:
      pick === undefined
        ? null
        : {
            newFolder: newFolderLabel(projectsFolder.data),
            onNewFolder: () => choose(null),
            onPick: () =>
              void (async () => {
                const path = await pick();
                if (path !== undefined) choose(path);
              })(),
          },
    asProject: offersImport
      ? {
          checked: asProject,
          onChange: (checked) => {
            setAsProject(checked);
            setRefused(null);
          },
        }
      : null,
    notes: resuming ? [] : reading.notes,
    refusal: resuming ? null : reading.refusal,
  };
  const place: ProjectPlace = {
    path: picked,
    asProject: offersImport && asProject,
    isolation: chosenIsolation ?? undefined,
  };
  return {
    row: takesFolders ? row : null,
    canStart: !takesFolders || resuming || reading.canStart,
    place,
    /** Goes back to a new folder and the default mode, for another project. */
    reset: () => {
      choose(null);
      setChosenIsolation(null);
    },
    onRefused: (refusal: StartRefusal) =>
      setRefused({ ...refusal, at: Date.now() }),
    /** Picks a folder dropped on the page; null where one can't be picked. */
    onDropFolder:
      takesFolders && desktopBridge !== undefined
        ? (dropped: File) => {
            const path = desktopBridge?.folder.pathOf(dropped);
            if (path !== undefined && path !== "") choose(path);
          }
        : null,
  };
}
