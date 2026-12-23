import { useEffect, useRef } from "react";
import {
  usePrefetchQuery,
  useQuery,
  type QueryObserverResult,
} from "@tanstack/react-query";
import type { ProjectConversation } from "@corbits-builder/schemas/conversation";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { ProjectView } from "@corbits-builder/schemas/project";
import { readProjectPlan } from "../../../api/artifacts.ts";
import { mePrincipals } from "../../../api/auth.ts";
import { readProjectConversation } from "../../../api/conversation.ts";
import { getProject } from "../../../api/projects.ts";
import type { ProjectArtifact } from "../../../api/types.ts";
import { keys } from "../../../queries/keys.ts";
import { projectArtifactsQuery } from "../../../queries/project-artifacts.ts";
import { useModelCatalog } from "../../model-catalog.ts";
import { needsModelSetup } from "../../model-setup.model.ts";
import type { MenuProject } from "../../project-menu.model.ts";
import { useLiveAppPresence } from "../app/live-app.model.ts";
import { acceptedMaterialsQuery } from "../prompt/composer.model.ts";

export type StageWorkspaceProps = {
  /** The open project's id. */
  projectId: string;
  projectTitle: string;
  /** Whether the project list shows it archived, so an archive or restore made elsewhere is read again. */
  listedArchived?: boolean;
  onChanged: () => void;
  /** The project as its options menu reads it; absent until the project list has it. */
  menuProject?: MenuProject;
  onProjectError: (cause: unknown) => void;
  onNewProject: () => void;
  /** The opening sentence the project was started with, shown while the first conversation read lands. */
  openingMessage?: string;
};

/** The decoupled Core-native room state once project and conversation are loaded. */
export type LoadedRoom = {
  status: string;
  /** The folder on this machine the project works in; absent for a project Builder keeps itself. */
  appFolder?: ProjectView["appFolder"];
  /** Where deleting the project stands; absent until the project itself is read. */
  removal?: ProjectView["removal"] | undefined;
  /** Whether the person may change the project, once their role is read. */
  mayChange: boolean;
  runTenantId: string | undefined;
  conversation: ProjectConversation;
  plan: PlanView;
  artifacts: readonly ProjectArtifact[];
  providerMissing: boolean;
  refetchProject: () => Promise<QueryObserverResult>;
};

export type ReadyRoomProps = StageWorkspaceProps & LoadedRoom;

const EMPTY_PLAN: PlanView = {
  steps: [],
  updatedAt: null,
  screens: [],
  asked: [],
};

const EMPTY_ARTIFACTS: readonly ProjectArtifact[] = [];

/**
 * Reads the project and its decoupled conversation, plan, and artifact queries.
 * Ready as soon as project metadata and conversation load; slow or failed plan/artifact
 * reads never block messages, questions, or pendingDocumentApproval.
 */
export function useRoomGate({
  projectId,
  listedArchived,
}: StageWorkspaceProps):
  | { state: "loading" }
  | { state: "failed"; onRetry: () => void }
  | { state: "ready"; room: LoadedRoom } {
  const projectRead = useQuery({
    queryKey: keys.project.of(projectId),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => getProject(projectId, signal),
  });

  const project = projectRead.data;
  const status = listedArchived ? "archived" : project?.status;
  const listedBefore = useRef(listedArchived);
  const { refetch: refetchProject } = projectRead;
  useEffect(() => {
    if (listedBefore.current === listedArchived) return;
    listedBefore.current = listedArchived;
    void refetchProject();
  }, [listedArchived, refetchProject]);

  const conversationRead = useQuery({
    queryKey: keys.conversation.of(projectId),
    enabled: status !== undefined,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => readProjectConversation(projectId, signal),
  });

  const planRead = useQuery({
    queryKey: keys.plan.of(projectId),
    enabled: status !== undefined,
    retry: false,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => readProjectPlan(projectId, signal),
  });

  const artifactsRead = useQuery({
    ...projectArtifactsQuery(projectId),
    enabled: status !== undefined,
  });

  const catalog = useModelCatalog();
  const providerMissing =
    status !== "archived" &&
    catalog.data !== undefined &&
    needsModelSetup(catalog.data.providers);

  const principalsRead = useQuery({
    queryKey: ["mePrincipals"] as const,
    enabled: status === "active" && project?.tenantId !== undefined,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => mePrincipals(undefined, signal),
    meta: { persist: false },
  });
  const mine = principalsRead.data?.data.find(
    (principal) => principal.tenantId === project?.tenantId,
  );
  const canWrite =
    principalsRead.data !== undefined &&
    (mine === undefined ||
      mine.roles.length === 0 ||
      mine.roles.some((role) => role.name !== "member"));
  const keepLiveAppEnabled =
    status === "active" &&
    catalog.data !== undefined &&
    !providerMissing &&
    conversationRead.data !== undefined &&
    canWrite;

  usePrefetchQuery(acceptedMaterialsQuery(projectId));
  useLiveAppPresence(projectId, keepLiveAppEnabled);

  if (status === undefined) {
    if (projectRead.isError)
      return { state: "failed", onRetry: () => void projectRead.refetch() };
    return { state: "loading" };
  }
  if (conversationRead.data === undefined) {
    if (conversationRead.isError)
      return {
        state: "failed",
        onRetry: () => void conversationRead.refetch(),
      };
    return { state: "loading" };
  }

  return {
    state: "ready",
    room: {
      status,
      appFolder: project?.appFolder,
      removal: project?.removal,
      mayChange: canWrite,
      runTenantId: project?.tenantId,
      conversation: conversationRead.data,
      plan: planRead.data ?? EMPTY_PLAN,
      artifacts: artifactsRead.data?.artifacts ?? EMPTY_ARTIFACTS,
      providerMissing,
      refetchProject: projectRead.refetch,
    },
  };
}
