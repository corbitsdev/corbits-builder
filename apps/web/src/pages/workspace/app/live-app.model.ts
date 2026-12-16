import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LiveApp } from "@corbits-builder/schemas/artifact";
import {
  downloadApp,
  keepLiveApp,
  readAcceptance,
  readLiveApp,
} from "../../../api/artifacts.ts";
import { ApiFailure } from "../../../api/types.ts";
import { keys } from "../../../queries/keys.ts";
import { wording } from "../../../config.ts";
import type { AppState, LiveAppViewProps } from "./live-app.types.ts";
import { useFileGroup, ZIP_TYPE } from "../documents/pane-file.ts";

const POLL_MS = 10_000;
const STARTING_POLL_MS = 2_000;
// Well inside the server's one-minute grace, so a slow request never lets the app stop.
const PRESENCE_MS = 15_000;
const text = wording.liveApp;

/** While the project is open and writable, the server keeps its app running; it stops a minute after the page closes. */
export function useLiveAppPresence(projectId: string, enabled = true) {
  const client = useQueryClient();
  useQuery({
    queryKey: keys.liveApp.presence(projectId),
    enabled,
    queryFn: async ({ signal }) => {
      const state = await keepLiveApp(projectId, signal);
      client.setQueryData(keys.liveApp.of(projectId), state);
      return state;
    },
    refetchInterval: (query) => {
      if (!enabled) return false;
      const error = query.state.error;
      if (
        error instanceof ApiFailure &&
        (error.httpStatus === 403 || error.httpStatus === 409)
      ) {
        return false;
      }
      return PRESENCE_MS;
    },
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    retry: false,
    meta: { persist: false },
  });
}

function startingVersion(app: LiveApp): string | undefined {
  if (app.version !== undefined) return text.filedVersion(app.version);
  if (app.commit !== undefined) return text.savedWork(app.commit);
  return undefined;
}

/** How an app that is not running stands, as far as the server has said. */
function notRunning(
  app: LiveApp | undefined,
  unavailable: boolean,
  refused: string | undefined,
  requestError: string | undefined,
): AppState {
  if (unavailable) return { state: "unavailable" };
  if (refused !== undefined) return { state: "refused", reason: refused };
  if (requestError !== undefined && app === undefined)
    return { state: "error", reason: requestError };
  if (app === undefined) return { state: "loading" };
  if (app.state === "failed")
    return { state: "failed", error: app.error, log: app.log };
  if (app.state === "not_built" || app.state === "stopped")
    return { state: app.state };
  return {
    state: "starting",
    phase: app.phase ?? "starting",
    version: startingVersion(app),
    log: app.log,
  };
}

/** How the server runs the app, read more often while it is not yet running; shared by whoever shows it. */
export const liveAppQuery = (projectId: string) =>
  queryOptions({
    queryKey: keys.liveApp.of(projectId),
    queryFn: ({ signal }) => readLiveApp(projectId, signal),
    refetchInterval: (query) => {
      if (query.state.error !== null) return false;
      const state = query.state.data?.state;
      if (state === "stopped" || state === "failed" || state === "not_built")
        return false;
      return state === "running" ? POLL_MS : STARTING_POLL_MS;
    },
    refetchOnWindowFocus: false,
    retry: false,
  });

export function useLiveApp(projectId: string): LiveAppViewProps {
  const app = useQuery(liveAppQuery(projectId));
  const data = app.data;
  // The Builder's working copy of the plan's acceptance checklist, read from its workspace: the
  // filed plan is approved by its hash, so the ticks never become a version of it.
  const checklist = useQuery({
    queryKey: keys.acceptance.of(projectId),
    queryFn: ({ signal }) => readAcceptance(projectId, signal),
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const refusal = app.error instanceof ApiFailure ? app.error : undefined;
  const unavailable = refusal?.detail.code === "live_app_unavailable";
  const refused =
    refusal === undefined || unavailable ? undefined : refusal.message;
  const requestError =
    app.error === null || refusal !== undefined
      ? undefined
      : app.error instanceof Error && app.error.message.trim() !== ""
        ? app.error.message
        : text.readFailed;
  // A 5xx or an unreadable reply can be a passing gateway fault, so only a 4xx stops cached playback.
  const refusedNow =
    refusal?.httpStatus !== undefined && refusal.httpStatus < 500;
  const state: AppState =
    data?.state === "running" && data.url !== undefined && !refusedNow
      ? { state: "running", url: data.url, revision: data.revision }
      : notRunning(data, unavailable, refused, requestError);
  // The app version downloadApp names, as the zip the server names after the project. The builder's
  // workspace is filed on download, so its current code downloads mid-build too.
  const files = useFileGroup(
    data?.source === undefined
      ? null
      : {
          type: ZIP_TYPE,
          download: text.download,
          share: text.share,
          key: projectId,
          prepare: "intent",
          build: async () => {
            const { filename, archive, note, current } =
              await downloadApp(projectId);
            return {
              file: new File([archive], filename, { type: ZIP_TYPE }),
              note,
              stale: !current,
            };
          },
        },
  );
  return {
    app: state,
    demoLogin: data?.demoLogin,
    checklist: checklist.data ?? null,
    files,
    onRetry: () => {
      void app.refetch();
    },
  };
}
