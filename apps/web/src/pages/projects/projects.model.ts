import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  type AttachmentItem,
  type AttachmentRejection,
  useAttachments,
} from "@corbits/react-ui";
import { toast } from "sonner";
import { wording } from "../../config.ts";
import { attachMaterials } from "../../api/artifacts.ts";
import { ProductApiError, refusalBody } from "../../api/transport.ts";
import {
  ApiFailure,
  parseRefusal,
  type ProjectSummary,
} from "../../api/types.ts";
import { sendMessage } from "../../api/conversation.ts";
import {
  createProject,
  importProjectFolder,
  setProjectIsolation,
} from "../../api/projects.ts";
import { distinctlyNamed } from "../../lib/distinct-names.ts";
import { humanFault } from "../../lib/human-fault.ts";
import { useSidebar } from "../../lib/sidebar-setting.ts";
import { composerKey, moveUnsent, useUnsent } from "../../lib/unsent.ts";
import { useNewProjectProfiles } from "./new-project-profiles.model.ts";
import { useProjectImports } from "./project-imports.model.ts";
import {
  openingFor,
  startRefusal,
  startRequest,
  useProjectFolder,
  type ProjectPlace,
  type StartRefusal,
} from "./project-folder.model.ts";
import type { AddProviderDialogProps } from "../model-catalog.ts";
import type { ProjectsViewProps } from "./projects.types.ts";
import { useProjectCovers } from "./project-cover.model.ts";
import { libraryProject } from "./project-library.model.ts";
import type { ProjectMenuHost } from "../project-menu.model.ts";
import type { NoticeAction } from "../../lib/notice.ts";

/** A project on its way: created on the server, not yet there to open. */
export type StartingProject = {
  /** Leaves the start for the prompt; the project is still created, and keeps its tab. */
  leave: () => void;
} & ({ step: "creating" } | { step: "created"; projectId: string });

export type ProjectsProps = {
  onOpen: (projectId: string, openingMessage?: string) => void;
  /**
   * The start on screen as it begins, and null once it ends or is left. Stable, as a state setter
   * is: the page reports through it as it goes away.
   */
  onStarting: (start: StartingProject | null) => void;
  /** A project the page started now exists, whether or not the person waited for it. */
  onCreated: (projectId: string) => void;
  onChanged: () => void;
  /** No model provider holds a usable key, so a project cannot start yet. */
  needsProvider: boolean;
  /** Every project the person can see; the ones last worked on show as cards under the prompt. */
  projects: readonly ProjectSummary[];
  /** Opens the Projects page, where every project is. */
  onOpenLibrary: () => void;
  /** A recent card's menu failed to change its project. */
  onError: (cause: unknown) => void;
  onNotice: (
    message: string,
    complete?: boolean,
    action?: NoticeAction,
  ) => void;
};

/** How many of the projects last worked on show as cards under the prompt. */
const RECENT_CARDS = 3;

// Kept apart from every project's own box, since the project does not exist yet; a start that
// fails leaves it here for the next.
const STARTING_KEY = "unsent:composer:starting";

// Matches the server's /materials upload limits so oversized picks are refused before creating a project.
export const HOME_ATTACH_LIMITS = {
  maxFiles: 1000,
  maxFileBytes: 120 * 1024 * 1024,
  maxTotalBytes: 120 * 1024 * 1024,
} as const;

export async function failure(cause: unknown): Promise<string> {
  if (cause instanceof ApiFailure) return cause.detail.message;
  if (cause instanceof ProductApiError) {
    const { code, message } = parseRefusal(await refusalBody(cause));
    if (message !== undefined && message.trim().length > 0) return message;
    if (code !== undefined) {
      const mapped = wording.attach.fault[code] ?? wording.fault.refused[code];
      if (mapped !== undefined) return mapped;
    }
    return humanFault(cause, wording.newProject.createFailed);
  }
  return humanFault(cause, wording.newProject.createFailed);
}

function rejectionText(
  rejection: AttachmentRejection<File>,
  limits: { maxFiles: number; maxFileBytes: number },
): string {
  if (rejection.reason === "too-many")
    return wording.attach.tooMany(limits.maxFiles);
  if (rejection.reason === "too-large")
    return wording.attach.tooLarge(rejection.file.name, limits.maxFileBytes);
  return wording.attach.duplicate(rejection.file.name);
}

export function stagedFilesLimitError(
  files: readonly Pick<File, "name" | "size">[],
  limits: {
    maxFiles: number;
    maxFileBytes: number;
    maxTotalBytes: number;
  } = HOME_ATTACH_LIMITS,
): string | null {
  if (files.length > limits.maxFiles)
    return wording.attach.tooMany(limits.maxFiles);
  let total = 0;
  for (const file of files) {
    if (file.size > limits.maxFileBytes)
      return wording.attach.tooLarge(file.name, limits.maxFileBytes);
    total += file.size;
    if (total > limits.maxTotalBytes)
      return wording.attach.tooLargeTotal(limits.maxTotalBytes);
  }
  return null;
}

function useStagedAttachments() {
  const [files, setFiles] = useState<readonly AttachmentItem[]>([]);
  const intake = useAttachments({
    attachments: files,
    maxFiles: HOME_ATTACH_LIMITS.maxFiles,
    maxFileBytes: HOME_ATTACH_LIMITS.maxFileBytes,
  });
  const addFiles = async (picked: ArrayLike<File>) => {
    if (picked.length === 0) return;
    const named = await distinctlyNamed(files, Array.from(picked));
    const { accepted: taken, rejected } = intake.add(named);
    let total = files.reduce((sum, item) => sum + item.size, 0);
    const fitting = taken.filter((item) => {
      if (total + item.size > HOME_ATTACH_LIMITS.maxTotalBytes) return false;
      total += item.size;
      return true;
    });
    const refused = rejected[0];
    if (refused !== undefined)
      toast.error(rejectionText(refused, HOME_ATTACH_LIMITS));
    else if (fitting.length < taken.length)
      toast.error(
        wording.attach.tooLargeTotal(HOME_ATTACH_LIMITS.maxTotalBytes),
      );
    if (fitting.length > 0) setFiles((current) => [...current, ...fitting]);
  };
  const removeFile = (id: string) => {
    setFiles((current) => current.filter((item) => item.id !== id));
  };
  const clearFiles = () => {
    setFiles([]);
  };
  return {
    files,
    clearFiles,
    view: { files, onAdd: addFiles, onRemove: removeFile },
  };
}

/** A project that was made and whose files then failed to upload; the next start goes on with it. */
type UnsentProject = {
  projectId: string;
  /** The folder picked for it. A start with another folder is another project. */
  path: string | null;
  isolation: ProjectPlace["isolation"];
  /** Its folder's code is to be read before the opening. */
  analyze: boolean;
  /** The opening it already has, if it was made with one. */
  told: string | null;
};

type ProjectStartParams = {
  idea: string;
  setIdea: React.Dispatch<React.SetStateAction<string>>;
  attachments: readonly AttachmentItem[];
  clearAttachments: () => void;
  activity: ProjectsViewProps["activity"];
  setActivity: (activity: ProjectsViewProps["activity"]) => void;
  profile: string | undefined;
  place: ProjectPlace;
  canStart: boolean;
  onRefused: (refusal: StartRefusal) => void;
  /** Goes back to a new folder and the default mode, once these are the started project's. */
  resetPlace: () => void;
  unsent: UnsentProject | null;
  setUnsent: (unsent: UnsentProject | null) => void;
  needsProvider: boolean;
  onConnectProvider: () => void;
  onChanged: () => void;
  onOpen: (projectId: string, openingMessage?: string) => void;
  onStarting: ProjectsProps["onStarting"];
  onCreated: ProjectsProps["onCreated"];
};

function useProjectStart(params: ProjectStartParams) {
  const shownStart = useRef<symbol | null>(null);
  const { onStarting } = params;
  useEffect(
    () => () => {
      if (shownStart.current === null) return;
      shownStart.current = null;
      onStarting(null);
    },
    [onStarting],
  );
  const leave = () => {
    shownStart.current = null;
    params.setUnsent(null);
    params.setIdea("");
    params.clearAttachments();
    params.resetPlace();
    params.setActivity("idle");
    params.onStarting(null);
  };
  const start = async () => {
    if (params.activity !== "idle" || shownStart.current !== null) return;
    if (params.needsProvider) {
      params.onConnectProvider();
      return;
    }
    if (params.idea.trim().length === 0) {
      toast.error(wording.message.projectEmpty);
      return;
    }
    if (!params.canStart) return;
    const stagedFiles = params.attachments.flatMap((item) =>
      item.file === undefined ? [] : [item.file],
    );
    const limitError = stagedFilesLimitError(stagedFiles);
    if (limitError !== null) {
      toast.error(limitError);
      return;
    }
    const shown = Symbol("start");
    shownStart.current = shown;
    const glide =
      typeof document.startViewTransition === "function" &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (glide)
      document.startViewTransition(() =>
        flushSync(() => params.setActivity("starting")),
      );
    else params.setActivity("starting");
    const opening = params.idea.trim();
    const hasStagedFiles = stagedFiles.length > 0;
    const { path, isolation, analyze } = params.place;
    let made = params.unsent?.path === path ? params.unsent : null;
    params.onStarting(
      made === null
        ? { step: "creating", leave }
        : { step: "created", projectId: made.projectId, leave },
    );
    try {
      if (made === null) {
        const request = startRequest({
          opening,
          hasFiles: hasStagedFiles,
          profile: params.profile,
          place: params.place,
        });
        const { projectId: created } =
          request.via === "import"
            ? await importProjectFolder(request.payload)
            : await createProject(request.payload);
        made = {
          projectId: created,
          path,
          isolation,
          analyze,
          told: request.payload.problemStatement === undefined ? null : opening,
        };
        params.onCreated(created);
        if (shownStart.current === shown)
          params.onStarting({ step: "created", projectId: created, leave });
      } else if (isolation !== undefined && made.isolation !== isolation) {
        await setProjectIsolation(made.projectId, isolation);
        made = { ...made, isolation };
      }
      const { projectId } = made;
      const { told } = made;
      // Only the first opening carries the request to read the code.
      const untold =
        told === null
          ? openingFor(opening, made)
          : told === opening
            ? undefined
            : opening;
      if (hasStagedFiles) await attachMaterials(projectId, stagedFiles, untold);
      else if (untold !== undefined) await sendMessage(projectId, untold);
      moveUnsent(STARTING_KEY, composerKey(projectId));
      params.onChanged();
      if (shownStart.current !== shown) return;
      params.setUnsent(null);
      params.setIdea("");
      params.clearAttachments();
      params.resetPlace();
      params.onOpen(projectId, opening);
    } catch (cause) {
      if (made !== null) params.onChanged();
      const gone =
        cause instanceof ProductApiError && cause.response.status === 404;
      if (shownStart.current === shown) params.setUnsent(gone ? null : made);
      const refusal = startRefusal(cause);
      // The row it is said in shows this start's folder only until the person leaves the start.
      if (refusal !== null && shownStart.current === shown)
        params.onRefused(refusal);
      else toast.error(await failure(cause));
      if (shownStart.current !== shown)
        params.setIdea((now) => (now === "" ? opening : now));
    } finally {
      if (shownStart.current === shown) {
        shownStart.current = null;
        params.setActivity("idle");
        params.onStarting(null);
      }
    }
  };
  return { start };
}

type ProjectsModelResult = {
  view: Omit<ProjectsViewProps, "menu" | "renderStarting">;
  /** What the options menu of a recent card needs. */
  menuOf: (projectId: string) => ProjectMenuHost;
  /** The dialog the page's offer to connect a provider opens. */
  providerDialog: AddProviderDialogProps;
};

const recentProjects = (projects: readonly ProjectSummary[]) =>
  projects
    .filter((project) => project.archivedAt === null)
    .toSorted((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
    .slice(0, RECENT_CARDS);

export function useProjects(props: ProjectsProps): ProjectsModelResult {
  const [idea, setIdea] = useState("");
  const staged = useStagedAttachments();
  const [followUp, setFollowUp] = useUnsent(STARTING_KEY);
  const [activity, setActivity] =
    useState<ProjectsViewProps["activity"]>("idle");
  const sidebar = useSidebar();
  const [connecting, setConnecting] = useState(false);
  const profiles = useNewProjectProfiles();
  const [picked, setPicked] = useState<string>();
  const profile = picked ?? profiles.preferred;
  const recent = recentProjects(props.projects);
  const { covers, onNear } = useProjectCovers(
    recent.map((project) => project.id),
    true,
  );
  const [unsent, setUnsent] = useState<UnsentProject | null>(null);
  const folder = useProjectFolder({
    busy: activity !== "idle",
    idea,
    onChanged: props.onChanged,
    onOpen: props.onOpen,
    resumes: (path) => unsent !== null && unsent.path === path,
  });
  const { start } = useProjectStart({
    idea,
    setIdea,
    attachments: staged.files,
    clearAttachments: staged.clearFiles,
    activity,
    setActivity,
    profile,
    place: folder.place,
    canStart: folder.canStart,
    onRefused: folder.onRefused,
    resetPlace: folder.reset,
    unsent,
    setUnsent,
    needsProvider: props.needsProvider,
    onConnectProvider: () => setConnecting(true),
    onChanged: props.onChanged,
    onOpen: props.onOpen,
    onStarting: props.onStarting,
    onCreated: props.onCreated,
  });
  const imports = useProjectImports({
    profile,
    setActivity,
    onChanged: props.onChanged,
    onOpen: props.onOpen,
    onAttach: (files) => void staged.view.onAdd(files),
  });

  return {
    view: {
      activity,
      sidebar: {
        open: sidebar.open,
        drawer: sidebar.drawer,
        onDismiss: sidebar.leave,
      },
      idea,
      onIdeaChange: setIdea,
      attachments: staged.view,
      followUp,
      onFollowUpChange: setFollowUp,
      onStart: () => void start(),
      canStart: folder.canStart,
      projectFolder: folder.row,
      existingProject: folder.existing,
      refusedFolder: folder.refusedFolder,
      onDropFolder: folder.onDropFolder,
      profiles: profiles.options,
      profile,
      onProfileChange: setPicked,
      recent: recent.map((project, index) =>
        libraryProject(project, covers[index]!),
      ),
      onCoverNear: onNear,
      onOpenLibrary: props.onOpenLibrary,
      onOpenProject: (projectId) => props.onOpen(projectId),
      ...imports,
    },
    menuOf: (projectId) => ({
      project: recent.find((project) => project.id === projectId)!,
      onChanged: props.onChanged,
      onError: props.onError,
      onNotice: props.onNotice,
      onRemovalStarted: () => props.onOpen(projectId),
    }),
    providerDialog: {
      open: connecting,
      onOpenChange: setConnecting,
      onConnected: props.onChanged,
    },
  };
}
