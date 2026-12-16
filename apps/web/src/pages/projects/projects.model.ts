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
import { createProject } from "../../api/projects.ts";
import { distinctlyNamed } from "../../lib/distinct-names.ts";
import { humanFault } from "../../lib/human-fault.ts";
import { ROOM_NARROW_QUERY, useSidebar } from "../../lib/sidebar-setting.ts";
import { composerKey, moveUnsent, useUnsent } from "../../lib/unsent.ts";
import { useNewProjectProfiles } from "./new-project-profiles.model.ts";
import { useProjectImports } from "./project-imports.model.ts";
import type { AddProviderDialogProps } from "../model-catalog.ts";
import type { ProjectsViewProps } from "./projects.types.ts";
import { useCoverPages } from "./project-cover.model.ts";
import { libraryProject } from "./project-library.model.ts";
import type { ProjectMenuHost } from "../project-menu.model.ts";
import type { NoticeAction } from "../../lib/notice.ts";

/** A project on its way: created on the server, not yet there to open. */
export type StartingProject = {
  title: string;
  /** Leaves the start for the prompt; the project is still created, and keeps its tab. */
  leave: () => void;
};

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

type ProjectStartParams = {
  idea: string;
  setIdea: React.Dispatch<React.SetStateAction<string>>;
  attachments: readonly AttachmentItem[];
  clearAttachments: () => void;
  activity: ProjectsViewProps["activity"];
  setActivity: (activity: ProjectsViewProps["activity"]) => void;
  profile: string | undefined;
  needsProvider: boolean;
  onConnectProvider: () => void;
  onChanged: () => void;
  onOpen: (projectId: string, openingMessage?: string) => void;
  onStarting: ProjectsProps["onStarting"];
  onCreated: ProjectsProps["onCreated"];
};

function useProjectStart(params: ProjectStartParams) {
  const shownStart = useRef<symbol | null>(null);
  // A project whose files failed to upload; the next start goes on with it.
  const unsentProject = useRef<string | null>(null);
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
    unsentProject.current = null;
    params.setIdea("");
    params.clearAttachments();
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
    const firstLine = opening.split("\n")[0]?.trim() ?? "";
    const title = firstLine.length > 0 ? firstLine : opening;
    params.onStarting({ title, leave });
    const resumed = unsentProject.current;
    let projectId = resumed;
    try {
      projectId ??= (
        await createProject({
          ...(hasStagedFiles ? { title } : { problemStatement: opening }),
          ...(params.profile === undefined ? {} : { profile: params.profile }),
        })
      ).projectId;
      if (resumed === null) params.onCreated(projectId);
      if (hasStagedFiles)
        await attachMaterials(projectId, stagedFiles, opening);
      else if (resumed !== null) await sendMessage(projectId, opening);
      moveUnsent(STARTING_KEY, composerKey(projectId));
      params.onChanged();
      if (shownStart.current !== shown) return;
      unsentProject.current = null;
      params.setIdea("");
      params.clearAttachments();
      params.onOpen(projectId, opening);
    } catch (cause) {
      if (projectId !== null) params.onChanged();
      const gone =
        cause instanceof ProductApiError && cause.response.status === 404;
      if (shownStart.current === shown)
        unsentProject.current = gone ? null : projectId;
      toast.error(await failure(cause));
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
  const sidebar = useSidebar(ROOM_NARROW_QUERY);
  const [connecting, setConnecting] = useState(false);
  const profiles = useNewProjectProfiles();
  const [picked, setPicked] = useState<string>();
  const profile = picked ?? profiles.preferred;
  const recent = recentProjects(props.projects);
  const covers = useCoverPages(
    recent.map((project) => project.id),
    true,
  );
  const { start } = useProjectStart({
    idea,
    setIdea,
    attachments: staged.files,
    clearAttachments: staged.clearFiles,
    activity,
    setActivity,
    profile,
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
  });

  return {
    view: {
      activity,
      sidebar: {
        open: sidebar.open,
        drawer: sidebar.drawer,
        onToggleSidebar: sidebar.toggle,
      },
      idea,
      onIdeaChange: setIdea,
      attachments: staged.view,
      followUp,
      onFollowUpChange: setFollowUp,
      onStart: () => void start(),
      profiles: profiles.options,
      profile,
      onProfileChange: setPicked,
      recent: recent.map((project, index) =>
        libraryProject(project, covers.pages[index]!),
      ),
      onCoverNear: covers.onNear,
      onOpenLibrary:
        props.projects.length > recent.length ? props.onOpenLibrary : undefined,
      onOpenProject: (projectId) => props.onOpen(projectId),
      ...imports,
    },
    menuOf: (projectId) => ({
      project: recent.find((project) => project.id === projectId)!,
      onChanged: props.onChanged,
      onError: props.onError,
      onNotice: props.onNotice,
    }),
    providerDialog: {
      open: connecting,
      onOpenChange: setConnecting,
      onConnected: props.onChanged,
    },
  };
}
