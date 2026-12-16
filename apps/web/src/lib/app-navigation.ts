import { formatRelativeTime } from "@corbits/react-ui";
import type { ModelProvider } from "@corbits-builder/schemas/models";
import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { wording } from "../config.ts";
import {
  clearWorkspaceTenant,
  ensureWorkspace,
  getServerSession,
  signOutServer,
  type ServerUser,
} from "../api/auth.ts";
import { subscribeUnauthorized } from "../api/transport.ts";
import { ApiFailure, type ProjectSummary } from "../api/types.ts";
import { clearQueryCache, queryClient } from "../queries/client.ts";
import { keys } from "../queries/keys.ts";
import type { ServerAuthState } from "./first-run.ts";
import { humanFault } from "./human-fault.ts";
import {
  inviteInUrl,
  projectInUrl,
  settingsInUrl,
  subscribeToHistory,
  subscribeToSettings,
  writeProjectUrl,
} from "./routes.ts";
import type { AppViewProps } from "../App.view.tsx";

/** How often the home fold is re-read when nothing nudges it. */
export const FOLD_POLL_MS = 30_000;

export const NO_PROJECTS: ProjectSummary[] = [];

/** How many of the projects last worked on are listed outside a project. */
const RECENT_PROJECTS = 5;

export const NO_PROVIDERS: ModelProvider[] = [];

/** What the home fold rests on; `refresh` re-reads all of it at once. */
export const FOLD_READS = [keys.modelCatalog, keys.projects] as const;

export type View = "projects" | "library" | "project" | "invite";

const VIEWS: View[] = ["projects", "library", "project", "invite"];

/** Each view's place in the shell. An invitation is a screen of its own, so it has none. */
export const PLACES: Record<View, AppViewProps["current"]> = {
  projects: "newProject",
  library: "library",
  project: "project",
  invite: null,
};

/** The projects still being worked on, the latest first, as many as are listed, each with when. */
export const recentProjects = (projects: readonly ProjectSummary[]) =>
  projects
    .filter((project) => project.archivedAt === null)
    .toSorted((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
    .slice(0, RECENT_PROJECTS)
    .map(({ id, title, lastActivityAt }) => ({
      id,
      title,
      lastActive: formatRelativeTime(lastActivityAt),
    }));

/** Deep link, so a screen can be opened directly: `/?view=library`. */
export function initialView(): View {
  if (inviteInUrl()) return "invite";
  if (projectInUrl()) return "project";
  const requested = new URLSearchParams(window.location.search).get("view");
  return VIEWS.includes(requested as View) ? (requested as View) : "projects";
}

/**
 * The view on screen. The path decides whether a project is open (or an
 * invitation is on screen), so Back leaves it and Forward returns.
 */
export function viewOnScreen(
  shownView: View,
  urlProject: string | null,
  urlInvite: string | null,
): View {
  if (urlInvite !== null) return "invite";
  if (urlProject) return "project";
  return shownView === "project" ? "projects" : shownView;
}

/** The HTTP status a failed read answered with, when it was answered at all. */
export function httpStatusOf(failure: Error | null): number | undefined {
  if (failure instanceof ApiFailure) return failure.httpStatus;
  if (
    failure instanceof Error &&
    "response" in failure &&
    failure.response instanceof Response
  )
    return failure.response.status;
  return undefined;
}

export function isServerOffline(
  sessionReadFailed: boolean,
  readFailure: Error | null,
  signedOutByHost: boolean,
  readStatus: number | undefined,
): boolean {
  return (
    sessionReadFailed ||
    (readFailure !== null &&
      !signedOutByHost &&
      (readStatus === undefined || readStatus >= 500))
  );
}

/** Manages browser-history-synced view state, whether Settings is open over it, and Back/Forward transitions. */
export function useAppNavigation(args: { onResetErrors: () => void }) {
  const { onResetErrors } = args;
  const [shownView, setShownView] = useState<View>(initialView);
  const urlProject = useSyncExternalStore(subscribeToHistory, projectInUrl);
  const urlInvite = useSyncExternalStore(subscribeToHistory, inviteInUrl);
  const settingsOpen = useSyncExternalStore(subscribeToSettings, settingsInUrl);
  const view = viewOnScreen(shownView, urlProject, urlInvite);

  const onReset = useEffectEvent(onResetErrors);

  useEffect(
    () =>
      subscribeToHistory(() => {
        setShownView(initialView());
        onReset();
      }),
    [],
  );

  const setView = (next: View, selectedProject: string | null) => {
    onResetErrors();
    writeProjectUrl(next === "project" ? selectedProject : null);
    setShownView(next);
  };

  return {
    view,
    urlProject,
    urlInvite,
    settingsOpen,
    setShownView,
    navigate: setView,
  };
}

function useSignedInEffects(args: {
  auth: ServerAuthState;
  refresh: () => Promise<void>;
  setUser: (user: ServerUser | null) => void;
  onSetupError: (message: string) => void;
}) {
  const { auth, refresh, setUser, onSetupError } = args;
  const runRefresh = useEffectEvent(refresh);
  const updateUser = useEffectEvent(setUser);
  const reportSetupError = useEffectEvent(onSetupError);

  useEffect(() => {
    if (auth !== "signed-out") return;
    clearWorkspaceTenant();
    void clearQueryCache();
  }, [auth]);

  useEffect(() => {
    if (auth !== "signed-in") return;
    let cancelled = false;
    const readUser = async () => {
      try {
        const session = await getServerSession();
        if (!cancelled) updateUser(session?.user ?? null);
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof ApiFailure && cause.detail.retryable) return;
        toast.error(humanFault(cause, wording.auth.accountUnreadable));
      }
    };
    void readUser();
    return () => {
      cancelled = true;
    };
  }, [auth]);

  useEffect(() => {
    if (auth !== "signed-in") return;
    let cancelled = false;
    const setUpWorkspace = async () => {
      try {
        await ensureWorkspace();
        if (!cancelled) await runRefresh();
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof Error && httpStatusOf(cause) === 401) return;
        reportSetupError(humanFault(cause, wording.workspace.setupFailed));
      }
    };
    void setUpWorkspace();
    return () => {
      cancelled = true;
    };
  }, [auth]);
}

/** Manages server auth session, signed-out cache clearing, active user loading, and workspace setup. */
export function useAppAuth(args: {
  refresh: () => Promise<void>;
  onSignedOut: () => void;
  onSetupError: (message: string) => void;
}) {
  const { refresh, onSignedOut, onSetupError } = args;
  const [auth, setAuth] = useState<ServerAuthState>("unknown");
  const [user, setUser] = useState<ServerUser | null>(null);
  const [sessionReadFailed, setSessionReadFailed] = useState(false);
  const handleSignedOut = useEffectEvent(() => {
    clearWorkspaceTenant();
    setAuth("signed-out");
    onSignedOut();
    setUser(null);
    void clearQueryCache();
  });

  useEffect(() => subscribeUnauthorized(handleSignedOut), []);

  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        const failure = event.query.state.error;
        if (!(failure instanceof Error)) return;
        const status = httpStatusOf(failure);
        const key = event.query.queryKey[0];
        const isFoldForbidden =
          status === 403 &&
          (key === keys.modelCatalog[0] || key === keys.projects[0]);
        if (status !== 401 && !isFoldForbidden) return;
        handleSignedOut();
      }),
    [],
  );

  useEffect(() => {
    const readSession = async () => {
      try {
        const session = await getServerSession();
        setAuth(session ? "signed-in" : "signed-out");
      } catch (cause) {
        if (!(cause instanceof ApiFailure)) throw cause;
        setSessionReadFailed(true);
      }
    };
    void readSession();
  }, []);

  useSignedInEffects({ auth, refresh, setUser, onSetupError });

  const signOut = async () => {
    try {
      await signOutServer();
    } catch (cause) {
      toast.error(humanFault(cause, wording.auth.signOutFailed));
    }
    await clearQueryCache();
    setUser(null);
    onSignedOut();
    setAuth("signed-out");
  };

  return {
    auth,
    setAuth,
    activeUser: auth === "signed-in" ? user : null,
    setUser,
    sessionReadFailed,
    signOut,
  };
}
