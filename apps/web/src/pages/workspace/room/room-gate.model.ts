import { useEffect, useEffectEvent, useRef } from "react";
import {
  useMutation,
  usePrefetchQuery,
  useQuery,
  type QueryObserverResult,
} from "@tanstack/react-query";
import { type } from "arktype";
import { ProductApiError } from "../../../client/index.ts";
import { wording, type SettingsTab } from "../../../config.ts";
import { getProject, startProjectCoordinator } from "../../../api/projects.ts";
import { refusalBody } from "../../../api/transport.ts";
import { humanFaultWithCode } from "../../../lib/human-fault.ts";
import { keys } from "../../../queries/keys.ts";
import { useModelCatalog } from "../../model-catalog.ts";
import { needsModelSetup } from "../../model-setup.model.ts";
import type { MenuProject } from "../../project-menu.model.ts";
import { acceptedMaterialsQuery } from "../prompt/composer.model.ts";
import { openDecisionsQuery } from "../approvals/decisions.model.ts";
import { useLiveAppPresence } from "../app/live-app.model.ts";
import {
  keptRoom,
  loadProjectRoom,
  roomSnapshotReady,
  type RoomSnapshot,
} from "../pane/load-room.ts";
import { projectActivityQuery } from "../project-activity.ts";
import { useSavedRunSteps } from "../chat/run-preview.ts";

const MODEL_CHOICE_REFUSALS: ReadonlySet<string> = new Set([
  "model_provider_missing",
  "model_profile_required",
]);

const ModelRefusalBody = type({ code: "string", message: "string" });

// The server's own sentence for a project with no model to run on, which only the person can settle.
async function modelRefusal(
  cause: unknown,
): Promise<{ code: string; message: string } | undefined> {
  if (!(cause instanceof ProductApiError) || cause.response.status !== 409)
    return undefined;
  const parsed = ModelRefusalBody(await refusalBody(cause));
  if (parsed instanceof type.errors) return undefined;
  if (!MODEL_CHOICE_REFUSALS.has(parsed.code)) return undefined;
  return parsed;
}

type ModelNeeded = { code: string; message: string };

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
  onOpenSettings: (tab?: SettingsTab) => void;
  onNewProject: () => void;
  /** The opening sentence the project was started with. It is not a stored
   *  artifact but the first conversation message, sent here once the
   *  coordinator binds. */
  openingMessage?: string;
};

/** The room's first read in hand, and how its coordinator's start went. */
type LoadedRoom = {
  status: string;
  runTenantId: string | undefined;
  /** Null events means no coordinator is bound yet (the server's 409). */
  snapshot: RoomSnapshot;
  start: {
    fault: string | null;
    modelNeeded: ModelNeeded | null;
    providerMissing: boolean;
    retry: () => Promise<void>;
  };
  refetchProject: () => Promise<QueryObserverResult>;
};

export type ReadyRoomProps = StageWorkspaceProps & LoadedRoom;

async function attemptStartCoordinator(
  projectId: string,
): Promise<{ ok: true } | { needed: ModelNeeded } | { fault: string }> {
  try {
    await startProjectCoordinator(projectId);
    return { ok: true };
  } catch (cause) {
    const needed = await modelRefusal(cause);
    if (needed !== undefined) return { needed };
    return {
      fault: await humanFaultWithCode(
        cause,
        wording.message.coordinatorNotStarted,
      ),
    };
  }
}

function useCoordinatorStart(params: {
  projectId: string;
  confirmed: string | undefined;
  hasRoomData: boolean;
  refetchRoom: () => Promise<QueryObserverResult>;
}): LoadedRoom["start"] {
  const { projectId, confirmed, hasRoomData, refetchRoom } = params;
  const startMutation = useMutation({
    networkMode: "always",
    mutationFn: async (id: string) => ({
      projectId: id,
      outcome: await attemptStartCoordinator(id),
    }),
    onSuccess: async ({ outcome }) => {
      if ("ok" in outcome) await refetchRoom();
    },
  });
  let fault: string | null = null;
  let modelNeeded: ModelNeeded | null = null;
  if (startMutation.data?.projectId === projectId) {
    const { outcome } = startMutation.data;
    if ("needed" in outcome) modelNeeded = outcome.needed;
    else if ("fault" in outcome) fault = outcome.fault;
  }
  // Only a missing provider is settled by connecting one; a profile choice needs Settings.
  const providerMissing = modelNeeded?.code === "model_provider_missing";
  const retry = async () => {
    startMutation.reset();
    await startMutation.mutateAsync(projectId);
  };
  // Opening an active project starts its coordinator when it is not running; a running one is
  // left alone. A project archived while open drops the conversation it can no longer read.
  const onRoomConfirmed = useEffectEvent(() => {
    if (confirmed === "active") startMutation.mutate(projectId);
    else if (confirmed === "archived" && hasRoomData) void refetchRoom();
  });
  useEffect(() => {
    onRoomConfirmed();
  }, [projectId, confirmed]);
  const catalog = useModelCatalog();
  const providerConnected =
    catalog.data !== undefined && !needsModelSetup(catalog.data.providers);
  // However the provider gets connected (Enable AI, Settings, another tab, the server), the
  // shared catalog read sees it and the refused start is tried again. Only on that change: a server
  // that still refuses would otherwise retry on every refusal.
  const retryOnProviderConnected = useEffectEvent(() => {
    if (!providerConnected || !providerMissing) return;
    startMutation.mutate(projectId);
  });
  useEffect(() => {
    retryOnProviderConnected();
  }, [providerConnected]);

  return { fault, modelNeeded, providerMissing, retry };
}

/**
 * Reads the project and its room, and starts its coordinator, while the room shows its loading
 * or fault state; the room is ready only with a loaded snapshot.
 */
export function useRoomGate({
  projectId,
  listedArchived,
}: StageWorkspaceProps):
  | { state: "loading" }
  | { state: "failed"; onRetry: () => void }
  | { state: "ready"; room: LoadedRoom } {
  // An archived project has no coordinator or conversation to read, so the room waits on its lifecycle.
  const projectRead = useQuery({
    queryKey: keys.project.of(projectId),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    queryFn: () => getProject(projectId),
  });
  // The saved copy paints the room at once. The project list learns of an archive first, so it
  // wins while the read catches up.
  const project = projectRead.data;
  const status = listedArchived ? "archived" : project?.status;
  // A saved status may predate an archive, so only a read made since opening starts or stops work.
  const confirmed = projectRead.isFetchedAfterMount ? status : undefined;
  const archived = status === "archived";
  const listedBefore = useRef(listedArchived);
  const { refetch: refetchProject } = projectRead;
  useEffect(() => {
    if (listedBefore.current === listedArchived) return;
    listedBefore.current = listedArchived;
    void refetchProject();
  }, [listedArchived, refetchProject]);
  const room = useQuery({
    queryKey: keys.projectRoom.of(projectId),
    enabled: status !== undefined,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    meta: { persist: keptRoom },
    queryFn: ({ client }) => loadProjectRoom(projectId, client, !archived),
  });
  const start = useCoordinatorStart({
    projectId,
    confirmed,
    hasRoomData: room.data !== undefined,
    refetchRoom: room.refetch,
  });
  // The room's other reads start with it, so the ready room mounts with them in hand.
  usePrefetchQuery(projectActivityQuery(projectId));
  usePrefetchQuery(acceptedMaterialsQuery(projectId));
  // A prefetch cannot wait on the project's status, so this read observes the decisions instead.
  useQuery(openDecisionsQuery(projectId, status === "active"));
  useLiveAppPresence(projectId);
  // The coordinator's saved calls give its replies their steps back, so the room waits on them
  // rather than drawing its rows twice.
  const coordinatorSteps = useSavedRunSteps(
    project?.tenantId,
    archived ? null : (room.data?.conversation.runId ?? null),
  );

  if (status === undefined) {
    if (projectRead.isError)
      return { state: "failed", onRetry: () => void projectRead.refetch() };
    return { state: "loading" };
  }
  const snapshot = room.data;
  if (!roomSnapshotReady(projectId, snapshot) || coordinatorSteps.pending) {
    if (room.isError)
      return { state: "failed", onRetry: () => void room.refetch() };
    return { state: "loading" };
  }
  return {
    state: "ready",
    room: {
      status,
      // Each project is its own tenant beneath the workspace, and its runs live there.
      runTenantId: project?.tenantId,
      snapshot,
      start,
      refetchProject: projectRead.refetch,
    },
  };
}
