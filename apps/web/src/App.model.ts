/**
 * What the app shell does: the session, which screen is on, the project list
 * and moving between projects.
 *
 * The view state flows down; every mutation goes back through the API and
 * then a refresh, so what the interface shows is what the hub durably holds
 * rather than an optimistic guess.
 */
import { formatRelativeTime } from "@corbits/react-ui";
import { ProductApiError } from "@corbits-builder/client";
import type { ModelProvider } from "@corbits-builder/schemas/models";
import { useQuery } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { toast } from "sonner";
import { productName, wording, type SettingsTab } from "./config.ts";
import { notify } from "./notice.ts";
import {
  ensureWorkspace,
  getHubSession,
  signOutHub,
  workspaceTenantId,
  type HubUser,
} from "./api/auth.ts";
import { listProjects } from "./api/projects.ts";
import { productClient } from "./api/transport.ts";
import { ApiFailure, type ProjectSummary } from "./api/types.ts";
import { queryClient } from "./queries/client.ts";
import { keys } from "./queries/keys.ts";
import { firstRunScreen, type HubAuthState } from "./first-run.ts";
import {
  modelSetupDeferred,
  needsModelSetup,
} from "./pages/model-setup.model.ts";
import type { ProjectLibraryProps } from "./pages/project-library.model.ts";
import type { ProjectsProps } from "./pages/projects.model.ts";
import type { SettingsProps } from "./pages/settings/settings.model.ts";
import { humanFault, responseCode } from "./human-fault.ts";
import type { StageWorkspace } from "./pages/workspace/room/index.tsx";
import {
  inviteInUrl,
  projectInUrl,
  subscribeToHistory,
  writeProjectUrl,
} from "./routes.ts";
import { useSidebar } from "./sidebar-setting.ts";
import { workspacesQuery } from "./queries/workspaces.ts";
import { singleFlight } from "./single-flight.ts";
import type {
  AppViewProps,
  BootViewProps,
  ProjectLoadFailureProps,
} from "./App.view.tsx";

/** The page on screen, with what its component takes. */
export type ShellPage =
  | { name: "newProject"; props: ProjectsProps }
  | { name: "library"; props: ProjectLibraryProps }
  | { name: "project"; props: ComponentProps<typeof StageWorkspace> }
  | { name: "noProject" }
  | { name: "projectLoadFailure"; props: ProjectLoadFailureProps }
  | { name: "settings"; props: SettingsProps };

/** The full screen the app shows, with what that screen takes. */
export type AppScreen =
  | { screen: "boot"; offline: boolean }
  | { screen: "auth"; onSignedIn: () => void }
  | { screen: "modelSetup"; onConnected: () => void; onLater: () => void }
  | { screen: "invite"; invitationId: string }
  | {
      screen: "shell";
      view: Omit<AppViewProps, "page">;
      /** Null when the address names no page. */
      page: ShellPage | null;
    };

/** How often the home fold is re-read when nothing nudges it. */
const FOLD_POLL_MS = 30_000;

const NO_PROJECTS: ProjectSummary[] = [];

/** How many of the projects last worked on are listed outside a project. */
const RECENT_PROJECTS = 5;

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
const NO_PROVIDERS: ModelProvider[] = [];

const readProjects = singleFlight(async () => ({
  projects: await listProjects("all"),
}));

/** What the home fold rests on; `refresh` re-reads all of it at once. */
const FOLD_READS = [keys.modelCatalog, keys.projects, keys.workspaces] as const;

/**
 * Where you are. A project is not a separate destination from its
 * conversation: you open a project and you are in it, with a way back to
 * the list. "projects" is the New project page; "library" lists every
 * project. An invitation link is its own screen, reachable from the
 * invitation's URL.
 */
type View = "projects" | "library" | "project" | "settings" | "invite";

const VIEWS: View[] = ["projects", "library", "project", "settings", "invite"];

/** Each view's place in the shell. An invitation is a screen of its own, so it has none. */
const PLACES: Record<View, AppViewProps["current"]> = {
  projects: "newProject",
  library: "library",
  project: "project",
  settings: "settings",
  invite: null,
};

/** Deep link, so a screen can be opened directly: `/?view=settings`. */
function initialView(): View {
  if (inviteInUrl()) return "invite";
  const requested = new URLSearchParams(window.location.search).get("view");
  if (requested === "settings") return "settings";
  if (projectInUrl()) return "project";
  return VIEWS.includes(requested as View) ? (requested as View) : "projects";
}

/**
 * The view on screen. The path decides whether a project is open (or an
 * invitation is on screen), so Back leaves it and Forward returns.
 */
function viewOnScreen(
  shownView: View,
  urlProject: string | null,
  urlInvite: string | null,
): View {
  if (urlInvite !== null) return "invite";
  // Settings opened over a project wins over the project still in the path.
  if (shownView === "settings") return "settings";
  if (urlProject) return "project";
  return shownView === "project" ? "projects" : shownView;
}

/** The HTTP status a failed read answered with, when it was answered at all. */
function httpStatusOf(failure: Error | null): number | undefined {
  if (failure instanceof ApiFailure) return failure.httpStatus;
  if (
    failure instanceof Error &&
    "response" in failure &&
    failure.response instanceof Response
  )
    return failure.response.status;
  return undefined;
}

/** How the boot screen's wait is going; after a while it admits to taking long. */
export function useBoot(offline: boolean): BootViewProps {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, []);
  if (offline) return { wait: "offline" };
  return { wait: slow ? "slow" : "starting" };
}

function settingsBackLabel(
  from: "projects" | "library" | "project",
  openProjectTitle: string | undefined,
): string {
  if (from === "project")
    return openProjectTitle ?? wording.shell.untitledProject;
  if (from === "library") return wording.shell.projects;
  return wording.shell.newProject;
}

function isHubOffline(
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

function writeSettingsUrl(tab?: SettingsTab, focusId?: string): void {
  if (typeof window === "undefined" || tab === undefined) return;
  const url = new URL(window.location.href);
  url.searchParams.set("view", "settings");
  url.searchParams.set("tab", tab);
  if (focusId !== undefined) url.searchParams.set("focus", focusId);
  else url.searchParams.delete("focus");
  window.history.replaceState(window.history.state, "", url);
}

export function useApp(): AppScreen {
  const [shownView, setShownView] = useState<View>(initialView);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>(
    undefined,
  );
  const [focusPreference, setFocusPreference] = useState<string | undefined>(
    undefined,
  );
  const [focusSeq, setFocusSeq] = useState(0);
  const [user, setUser] = useState<HubUser | null>(null);
  const [settledMissId, setSettledMissId] = useState<string | null>(null);
  const [missResetSeq, setMissResetSeq] = useState(0);
  const recheckedListFor = useRef<{ id: string; seq: number } | null>(null);
  const urlProject = useSyncExternalStore(subscribeToHistory, projectInUrl);
  const urlInvite = useSyncExternalStore(subscribeToHistory, inviteInUrl);
  const view = viewOnScreen(shownView, urlProject, urlInvite);
  // Back and Forward re-read the screen from the address, Settings included.
  useEffect(
    () =>
      subscribeToHistory(() => {
        setShownView(initialView());
        setSettledMissId(null);
        setMissResetSeq((seq) => seq + 1);
      }),
    [],
  );
  const setView = (next: View) => {
    setError(null);
    setSettledMissId(null);
    setMissResetSeq((seq) => seq + 1);
    writeProjectUrl(next === "project" ? selected : null);
    setShownView(next);
  };
  // Settings stands alone, so its Back returns to the page it was opened from.
  const [settingsFrom, setSettingsFrom] = useState<
    "projects" | "library" | "project"
  >(() => (projectInUrl() ? "project" : "projects"));
  const openSettings = (tab?: SettingsTab, focusId?: string) => {
    if (view !== "settings" && view !== "invite") setSettingsFrom(view);
    setView("settings");
    writeSettingsUrl(tab, focusId);
    setSettingsTab(tab);
    setFocusPreference(focusId);
    if (tab !== undefined || focusId !== undefined) {
      setFocusSeq((seq) => seq + 1);
    }
  };
  const closeSettings = () => {
    const url = new URL(window.location.href);
    for (const key of ["view", "tab", "focus"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
    setSettingsTab(undefined);
    setFocusPreference(undefined);
  };
  const leaveSettings = () => {
    closeSettings();
    setView(settingsFrom);
  };
  const navigate = (next: View) => {
    if (next === "settings") {
      openSettings();
      return;
    }
    // The header's mark leaves Settings too, and a reload should not open it again.
    if (view === "settings") closeSettings();
    setView(next);
  };

  const sidebar = useSidebar();
  const [auth, setAuth] = useState<HubAuthState>("unknown");
  const [sessionReadFailed, setSessionReadFailed] = useState(false);

  // A refused read says nothing about what there is, so each query keeps what
  // it last read.
  const providersRead = useQuery({
    queryKey: keys.modelCatalog,
    queryFn: async () =>
      productClient().modelCatalog(await workspaceTenantId()),
    refetchInterval: FOLD_POLL_MS,
    // A signed-out read is a 401, and treating that as "no key" would flash
    // the project list before the real catalog answer.
    enabled: auth === "signed-in",
  });
  const projectsRead = useQuery({
    queryKey: keys.projects,
    queryFn: readProjects,
    refetchInterval: FOLD_POLL_MS,
    enabled: auth === "signed-in",
  });
  // The open workspace's name heads the sidebar outside a project.
  const workspacesRead = useQuery({
    ...workspacesQuery,
    enabled: auth === "signed-in",
  });
  const projects = projectsRead.data?.projects ?? NO_PROJECTS;
  const providers = providersRead.data?.providers ?? NO_PROVIDERS;
  const [chosen, setSelected] = useState<string | null>(projectInUrl);
  const [error, setError] = useState<string | null>(null);
  // A fold read that failed. A 401/403 means the session cookie no longer
  // holds: that is "not signed in", not "not answering". Only a dropped
  // connection or a real server error is offline: the hub going away is a
  // visible state, not a blank screen.
  const readFailure = providersRead.error ?? projectsRead.error ?? null;
  const readStatus = httpStatusOf(readFailure);
  const signedOutByHost = readStatus === 401 || readStatus === 403;
  // Nothing is decided until the hub has answered. Rendering the app shell
  // while the list is still empty and correcting a moment later is how a
  // first launch flashes the wrong screen — open the most recent project.
  let selected: string | null = null;
  if (auth !== "signed-out") {
    selected = urlProject ?? chosen ?? projects[0]?.id ?? null;
  }
  // Auth and "no coordinator yet" are not a dead hub. Only a dropped
  // connection or a 5xx is offline.
  const offline = isHubOffline(
    sessionReadFailed,
    readFailure,
    signedOutByHost,
    readStatus,
  );
  // A failed refresh keeps its last data, so only a read that never answered
  // hides the shell.
  const nothingToShow =
    (providersRead.isError && providersRead.data === undefined) ||
    (projectsRead.isError && projectsRead.data === undefined);
  // A 401 or 403 on a fold read means the session cookie no longer holds;
  // transition auth cleanly so signing back in re-runs workspace setup.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        const key = event.query.queryKey[0];
        if (key !== keys.modelCatalog[0] && key !== keys.projects[0]) return;
        const failure = event.query.state.error;
        if (!(failure instanceof Error)) return;
        const status = httpStatusOf(failure);
        if (status !== 401 && status !== 403) return;
        setAuth("signed-out");
        setSelected(null);
        setUser(null);
        queryClient.clear();
      }),
    [],
  );
  // Query keys are not scoped to a person, so the cache belongs to whoever was
  // signed in. Clearing it also saves the empty cache over the stored one.
  useEffect(() => {
    if (auth !== "signed-out") return;
    queryClient.clear();
  }, [auth]);
  const [setupLater, setSetupLater] = useState(modelSetupDeferred);
  let activeUser: HubUser | null = null;
  if (auth === "signed-in") activeUser = user;
  useEffect(() => {
    if (auth !== "signed-in") return;
    let cancelled = false;
    const readUser = async () => {
      try {
        const session = await getHubSession();
        if (!cancelled) setUser(session?.user ?? null);
      } catch (cause) {
        if (cancelled) return;
        // A hub that is down or unreachable is the loading screen's to show, never a toast.
        if (cause instanceof ApiFailure && cause.detail.retryable) return;
        toast.error(humanFault(cause, wording.auth.accountUnreadable));
      }
    };
    void readUser();
    return () => {
      cancelled = true;
    };
  }, [auth]);
  const signOut = async () => {
    try {
      await signOutHub();
    } catch (cause) {
      // The session is ended locally either way; the person hears the hub kept it.
      toast.error(humanFault(cause, wording.auth.signOutFailed));
    }
    setUser(null);
    setSelected(null);
    setAuth("signed-out");
  };

  // Re-reads everything the fold rests on: the first read, every write that
  // may have changed the list, and the conversation's own nudges.
  const refresh = useCallback(async () => {
    await Promise.all(
      FOLD_READS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey, exact: true }),
      ),
    );
  }, []);

  useEffect(() => {
    const readSession = async () => {
      try {
        const session = await getHubSession();
        setAuth(session ? "signed-in" : "signed-out");
      } catch (cause) {
        if (!(cause instanceof ApiFailure)) throw cause;
        setSessionReadFailed(true);
      }
    };
    void readSession();
  }, []);

  // The workspace tenant is created the first time this session signs in; the
  // fold reads below all scope themselves with it, so they wait for it.
  useEffect(() => {
    if (auth !== "signed-in") return;
    const setUpWorkspace = async () => {
      try {
        await ensureWorkspace();
        await refresh();
      } catch (cause) {
        setError(humanFault(cause, wording.workspace.setupFailed));
      }
    };
    void setUpWorkspace();
  }, [auth, refresh]);

  // The summary of the open project, from the list read; null when none or
  // not found (a deep link to a project this workspace does not hold).
  const openProjectSummary =
    projects.find((project) => project.id === selected) ?? null;
  // The list on screen can predate the project: home read it, then the
  // project was created, then its path opened. That read is not proof the
  // project is missing. Read the list once more before saying it could not
  // be opened. The poll would get there; the person should not wait for it.
  const {
    isSuccess: projectsLoaded,
    isFetching: projectsFetching,
    refetch: refetchProjects,
  } = projectsRead;
  useEffect(() => {
    if (view !== "project" || selected === null) return;
    if (projects.some((project) => project.id === selected)) return;
    if (!projectsLoaded || projectsFetching) return;
    if (
      recheckedListFor.current?.id === selected &&
      recheckedListFor.current.seq === missResetSeq
    )
      return;
    recheckedListFor.current = { id: selected, seq: missResetSeq };
    const id = selected;
    const recheck = async () => {
      try {
        await refetchProjects();
      } finally {
        setSettledMissId(id);
      }
    };
    void recheck();
  }, [
    view,
    selected,
    missResetSeq,
    projects,
    projectsLoaded,
    projectsFetching,
    refetchProjects,
  ]);

  const openProject = (projectId: string, openingMessage?: string) => {
    setSettledMissId(null);
    setMissResetSeq((seq) => seq + 1);
    writeProjectUrl(projectId);
    setSelected(projectId);
    setShownView("project");
    if (openingMessage !== undefined)
      setOpening({ projectId, text: openingMessage });
  };
  // The composer's opening sentence, handed to the workspace to show until the
  // conversation records it. It belongs to the project it started, so switching
  // to another project never carries it over.
  const [opening, setOpening] = useState<{
    projectId: string;
    text: string;
  } | null>(null);
  const openingMessage =
    opening !== null && opening.projectId === selected
      ? opening.text
      : undefined;

  const reportRefusal = async (cause: ProductApiError) => {
    const code = await responseCode(cause);
    const refused =
      code === undefined ? undefined : wording.library.refused[code];
    toast.error(refused ?? humanFault(cause, wording.library.actionFailed));
    void refresh();
  };
  const reportProjectError = (cause: unknown) => {
    if (cause instanceof ApiFailure) toast.error(cause.detail.message);
    else if (cause instanceof ProductApiError) void reportRefusal(cause);
    else void refresh();
  };

  const screen = firstRunScreen({ auth });
  if (screen === "boot") return { screen: "boot", offline };
  if (screen === "auth")
    return { screen: "auth", onSignedIn: () => setAuth("signed-in") };

  // No model credential yet: ask on its own screen, before the project list.
  // A refused read stays on the shell, which already says the hub is down.
  const modelCatalogUnsettled =
    !setupLater && view !== "invite" && providersRead.isPending;
  if (modelCatalogUnsettled || (offline && nothingToShow))
    return { screen: "boot", offline };
  if (
    view !== "invite" &&
    providersRead.data !== undefined &&
    needsModelSetup(providers) &&
    !setupLater
  )
    return {
      screen: "modelSetup",
      onConnected: () => void refresh(),
      onLater: () => setSetupLater(true),
    };

  if (view === "invite" && urlInvite !== null)
    return { screen: "invite", invitationId: urlInvite };

  const page = (): ShellPage | null => {
    if (view === "projects")
      return {
        name: "newProject",
        props: {
          onOpen: openProject,
          onChanged: refresh,
          onOpenSettings: openSettings,
          needsProvider:
            providersRead.data !== undefined && needsModelSetup(providers),
          projects,
          onOpenLibrary: () => navigate("library"),
          onError: reportProjectError,
          onNotice: notify,
        },
      };
    if (view === "library")
      return {
        name: "library",
        props: {
          projects,
          loaded: projectsRead.data !== undefined,
          failed: projectsRead.isError,
          onOpen: (projectId) => openProject(projectId),
          onNewProject: () => navigate("projects"),
          onChanged: () => void refresh(),
          onError: reportProjectError,
          onNotice: notify,
        },
      };
    if (view === "settings")
      return {
        name: "settings",
        props: {
          onChanged: refresh,
          user: activeUser,
          onUserChanged: setUser,
          onSignOut: signOut,
          ...(settingsTab !== undefined ? { requestedTab: settingsTab } : {}),
          ...(focusPreference !== undefined ? { focusPreference } : {}),
          focusSeq,
          back: {
            to: settingsBackLabel(settingsFrom, openProjectSummary?.title),
            onBack: leaveSettings,
          },
        },
      };
    if (view !== "project") return null;
    if (selected === null) return { name: "noProject" };
    if (settledMissId === selected && openProjectSummary === null)
      return {
        name: "projectLoadFailure",
        props: {
          detail: wording.projectLoadFailure.notListed,
          onRetry: () => {
            setSettledMissId(null);
            setMissResetSeq((seq) => seq + 1);
            void refresh();
          },
          onBackToProjects: () => navigate("projects"),
        },
      };
    return {
      name: "project",
      props: {
        projectId: selected,
        // A project just started may not be listed yet; its first words stand for its name
        // until it is, as they did while it started.
        projectTitle:
          openProjectSummary?.title ??
          openingMessage?.trim() ??
          wording.shell.untitledProject,
        ...(openProjectSummary === null
          ? {}
          : {
              listedArchived: openProjectSummary.archivedAt !== null,
              menuProject: openProjectSummary,
            }),
        onChanged: refresh,
        onProjectError: reportProjectError,
        onOpenSettings: openSettings,
        onNewProject: () => navigate("projects"),
        ...(openingMessage !== undefined ? { openingMessage } : {}),
      },
    };
  };

  const shown = page();
  return {
    screen: "shell",
    view: {
      current: PLACES[view],
      roomOpen: shown?.name === "project",
      sidebar: {
        name:
          workspacesRead.data?.list.find(
            (workspace) => workspace.id === workspacesRead.data.openId,
          )?.name ?? productName,
        open: sidebar.open,
        drawer: sidebar.drawer,
        needsProvider:
          providersRead.data !== undefined && needsModelSetup(providers),
        recent: recentProjects(projects),
        onToggleSidebar: sidebar.toggle,
        onNewProject: () => {
          sidebar.leave();
          navigate("projects");
        },
        // Back to the first-run screen that connects a model.
        onConnectModel: () => {
          sidebar.leave();
          setSetupLater(false);
        },
        onOpenProject: (projectId) => {
          sidebar.leave();
          openProject(projectId);
        },
        onProjects: () => {
          sidebar.leave();
          navigate("library");
        },
        onSettings: () => {
          sidebar.leave();
          openSettings();
        },
        onPreferences: () => {
          sidebar.leave();
          openSettings("preferences");
        },
      },
      hub: { state: offline ? "notAnswering" : "answering" },
      setupFault: error,
    },
    page: shown,
  };
}
