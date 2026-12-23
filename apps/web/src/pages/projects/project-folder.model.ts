import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EXISTING_CODE_LEAD } from "@corbits-builder/schemas/conversation";
import {
  AppFolderAdmissionRefusal,
  FolderImportRefusal,
} from "@corbits-builder/schemas/app-files";
import {
  NAMED_FROM_LENGTH,
  type AppFolderHolder,
  type AppFolderInspection,
  type AppFolderIsolation,
} from "@corbits-builder/schemas/project";
import {
  inspectAppFolder,
  restoreProject,
  type createProject,
  type importProjectFolder,
} from "../../api/projects.ts";
import { ApiFailure } from "../../api/types.ts";
import {
  folderName,
  type ProjectFolderRow,
} from "../../components/composer/project-folder.ts";
import { wording } from "../../config.ts";
import { humanFaultWithCode } from "../../lib/human-fault.ts";
import { addUnsent, composerKey } from "../../lib/unsent.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { appFolderInspectionQuery } from "../../queries/app-folders.ts";
import { keys } from "../../queries/keys.ts";
import { useServerFeatures } from "../../queries/server-features.ts";
import type { ExistingProject, RefusedFolder } from "./projects.types.ts";

const text = wording.projectFolder;
const { serverError, unreachable } = wording.fault.status;

/** Where a new project will work: a picked folder, or with no path a new one. */
export type ProjectPlace = {
  path: string | null;
  /** Import the project file the folder holds rather than start afresh in it. */
  asProject: boolean;
  /** Convert the folder: have its code read, and its brief and requirements written, before the opening. */
  analyze: boolean;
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

/**
 * What keeps the page from switching to a picked folder. One that could not be inspected is switched to
 * all the same, and its row says why.
 */
async function lookAt(
  path: string,
): Promise<Pick<AppFolderInspection, "holder" | "refused">> {
  try {
    return await inspectAppFolder({ path });
  } catch {
    return {};
  }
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
  offersAnalysis: boolean;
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
      offersAnalysis: false,
      canStart: refusal === null,
    };
  const offersImport =
    inspection?.project === true && refused?.ofFolder !== true;
  const notes: string[] = [];
  // A folder without files has nothing to read, and one with a project file has its documents.
  const offersAnalysis =
    refusal === null && inspection?.files === true && !inspection.project;
  if (refusal === null) {
    if (offersImport && !asProject) notes.push(text.asProjectHint);
    if (inspection?.git === false) notes.push(text.noGit);
  }
  return {
    label: folderName(picked),
    notes,
    refusal,
    offersImport,
    offersAnalysis,
    // Starting before the server has looked could replace the documents the folder holds.
    canStart: refusal === null && inspection !== undefined,
  };
}

type StartRequest =
  | { via: "create"; payload: Parameters<typeof createProject>[0] }
  | { via: "import"; payload: Parameters<typeof importProjectFolder>[0] };

/** The opening as the coordinator gets it, after Builder's request to read the folder's code first. */
export const openingFor = (
  opening: string,
  { analyze }: Pick<ProjectPlace, "analyze">,
) => (analyze ? `${EXISTING_CODE_LEAD}\n\n${opening}` : opening);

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
        : { problemStatement: openingFor(opening, place) }),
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
  idea,
  onChanged,
  onOpen,
}: {
  busy: boolean;
  /** What is typed in the prompt box, which goes along to the project that has the folder. */
  idea: string;
  onChanged: () => void;
  onOpen: (projectId: string) => void;
  /** Whether a start with this folder goes on with a project that already has it. */
  resumes: (path: string | null) => boolean;
}) {
  const queryClient = useQueryClient();
  const takesFolders = useServerFeatures().data?.appFolder === true;
  const [picked, setPicked] = useState<string | null>(null);
  const [asProject, setAsProject] = useState(true);
  const [analyze, setAnalyze] = useState(true);
  // A pick is looked at before the page switches to it, and nothing starts or is picked meanwhile.
  const [inspecting, setInspecting] = useState(false);
  const [existing, setExisting] = useState<AppFolderHolder | null>(null);
  const [homeRefused, setHomeRefused] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreFault, setRestoreFault] = useState<string | null>(null);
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
    setAnalyze(true);
    setRefused(null);
  };
  const choosePicked = async (path: string) => {
    if (resumes(path)) return choose(path);
    setInspecting(true);
    const { holder, refused } = await lookAt(path);
    setInspecting(false);
    if (refused === "home_or_ancestor") return setHomeRefused(true);
    if (holder === undefined) return choose(path);
    setRestoreFault(null);
    setExisting(holder);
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
  const offersAnalysis = reading.offersAnalysis && !resuming;
  const goTo = async ({ projectId, title, archived }: AppFolderHolder) => {
    if (archived) {
      setRestoring(true);
      setRestoreFault(null);
      try {
        await restoreProject(projectId);
      } catch (cause) {
        setRestoreFault(
          text.existing.restoreFailed(
            title,
            cause instanceof TypeError
              ? unreachable
              : await humanFaultWithCode(cause, serverError),
          ),
        );
        return;
      } finally {
        setRestoring(false);
      }
      onChanged();
    }
    setExisting(null);
    addUnsent(composerKey(projectId), idea.trim());
    onOpen(projectId);
  };
  const pick = desktopBridge?.folder.pick;
  const row: ProjectFolderRow = {
    label: reading.label,
    path: picked,
    sandbox:
      isolation === undefined
        ? null
        : { isolation, onChange: setChosenIsolation, sandboxedHint: null },
    disabled: busy || inspecting,
    choice:
      pick === undefined
        ? null
        : {
            newFolder: newFolderLabel(projectsFolder.data),
            onNewFolder: () => choose(null),
            onPick: () =>
              void (async () => {
                const path = await pick();
                if (path !== undefined) await choosePicked(path);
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
    analyze: offersAnalysis ? { checked: analyze, onChange: setAnalyze } : null,
    notes: resuming ? [] : reading.notes,
    refusal: resuming ? null : reading.refusal,
  };
  const existingProject: ExistingProject | null =
    existing === null
      ? null
      : {
          ...existing,
          restoring,
          fault: restoreFault,
          onConfirm: () => void goTo(existing),
          onCancel: () => setExisting(null),
        };
  const refusedFolder: RefusedFolder | null = homeRefused
    ? {
        reason: text.folderRefusal("home_or_ancestor"),
        onClose: () => setHomeRefused(false),
      }
    : null;
  const place: ProjectPlace = {
    path: picked,
    asProject: offersImport && asProject,
    analyze: offersAnalysis && analyze,
    isolation: chosenIsolation ?? undefined,
  };
  return {
    row: takesFolders ? row : null,
    /** The offer to go to the project that holds the picked folder; null while there is none. */
    existing: existingProject,
    refusedFolder,
    canStart: !takesFolders || (!inspecting && (resuming || reading.canStart)),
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
      takesFolders && !inspecting && desktopBridge !== undefined
        ? (dropped: File) => {
            const path = desktopBridge?.folder.pathOf(dropped);
            if (path !== undefined && path !== "") void choosePicked(path);
          }
        : null,
  };
}
