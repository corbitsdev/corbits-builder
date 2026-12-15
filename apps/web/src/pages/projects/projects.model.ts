import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type AttachmentItem, useAttachments } from "@corbits/react-ui";
import { toast } from "sonner";
import { wording, type SettingsTab } from "../../config.ts";
import { attachMaterials } from "../../api/artifacts.ts";
import { ApiFailure, type ProjectSummary } from "../../api/types.ts";
import { createProject } from "../../api/projects.ts";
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

export type ProjectsProps = {
  onOpen: (projectId: string, openingMessage?: string) => void;
  onChanged: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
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

const failure = (cause: unknown) =>
  cause instanceof ApiFailure ? cause.detail.message : String(cause);

async function uploadStagedMaterials(
  projectId: string,
  attachments: readonly AttachmentItem[],
): Promise<void> {
  const files = attachments.flatMap((item) =>
    item.file === undefined ? [] : [item.file],
  );
  if (files.length === 0) return;
  try {
    await attachMaterials(projectId, files);
  } catch (cause) {
    toast.error(failure(cause));
  }
}

function useStagedAttachments() {
  const [files, setFiles] = useState<readonly AttachmentItem[]>([]);
  const intake = useAttachments({ attachments: files });
  const addFiles = (picked: ArrayLike<File>) => {
    if (picked.length === 0) return;
    const { accepted } = intake.add(picked);
    if (accepted.length > 0) setFiles((current) => [...current, ...accepted]);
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
};

function useProjectStart(params: ProjectStartParams) {
  const shownStart = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      shownStart.current = null;
    },
    [],
  );
  const leaveStart = () => {
    shownStart.current = null;
    params.setIdea("");
    params.clearAttachments();
    params.setActivity("idle");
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
    const staged = params.attachments;
    try {
      const created = await createProject({
        problemStatement: opening,
        ...(params.profile === undefined ? {} : { profile: params.profile }),
      });
      await uploadStagedMaterials(created.projectId, staged);
      moveUnsent(STARTING_KEY, composerKey(created.projectId));
      params.onChanged();
      if (shownStart.current !== shown) return;
      params.setIdea("");
      params.clearAttachments();
      params.onOpen(created.projectId, opening);
    } catch (cause) {
      toast.error(failure(cause));
      if (shownStart.current !== shown)
        params.setIdea((now) => (now === "" ? opening : now));
    } finally {
      if (shownStart.current === shown) {
        shownStart.current = null;
        params.setActivity("idle");
      }
    }
  };
  return { start, leaveStart };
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
  const { start, leaveStart } = useProjectStart({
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
        onHome: leaveStart,
        onPreferences: () => {
          leaveStart();
          props.onOpenSettings("preferences");
        },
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
