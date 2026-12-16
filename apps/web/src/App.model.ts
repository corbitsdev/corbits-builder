import { useQuery, type QueryObserverResult } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { wording } from "./config.ts";
import { workspaceTenantId } from "./api/auth.ts";
import { listProjects } from "./api/projects.ts";
import { modelCatalog } from "./api/settings.ts";
import { ProductApiError } from "./api/transport.ts";
import { ApiFailure, type ProjectSummary } from "./api/types.ts";
import { queryClient } from "./queries/client.ts";
import { keys } from "./queries/keys.ts";
import { firstRunScreen } from "./lib/first-run.ts";
import {
  modelSetupDeferred,
  needsModelSetup,
} from "./pages/model-setup.model.ts";
import { humanFault, responseCode } from "./lib/human-fault.ts";
import { neighbourTab, useProjectTabs } from "./lib/project-tabs.ts";
import {
  closeSettingsUrl,
  openSettingsUrl,
  projectInUrl,
  writeProjectUrl,
} from "./lib/routes.ts";
import { useSidebar } from "./lib/sidebar-setting.ts";
import type { AppViewProps, BootViewProps } from "./App.types.ts";
import {
  FOLD_POLL_MS,
  FOLD_READS,
  httpStatusOf,
  isServerOffline,
  NO_PROJECTS,
  NO_PROVIDERS,
  PLACES,
  useAppAuth,
  useAppNavigation,
  type View,
} from "./lib/app-navigation.ts";
import type { StartingProject } from "./pages/projects/projects.model.ts";
import type { SettingsProps } from "./pages/settings/settings.model.ts";
import {
  buildShellPage,
  buildShellSidebar,
  type ShellPage,
} from "./pages/shell-pages.ts";

export { recentProjects } from "./lib/app-navigation.ts";
export type { ShellPage } from "./pages/shell-pages.ts";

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
      /** Settings, opened over the page from the address, as `?view=settings&tab=…`. */
      settings: { open: boolean; onClose: () => void; props: SettingsProps };
    };

const readProjects = async () => ({
  projects: await listProjects("all"),
});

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

/** Re-fetches the project list once when a deep-linked project is missing from the cached list. */
function useMissingProjectRecheck(args: {
  view: View;
  selected: string | null;
  missResetSeq: number;
  projects: readonly ProjectSummary[];
  projectsLoaded: boolean;
  projectsFetching: boolean;
  refetchProjects: () => Promise<QueryObserverResult>;
  onSettledMiss: (id: string) => void;
}) {
  const {
    view,
    selected,
    missResetSeq,
    projects,
    projectsLoaded,
    projectsFetching,
    refetchProjects,
    onSettledMiss,
  } = args;
  const recheckedListFor = useRef<{ id: string; seq: number } | null>(null);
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
        onSettledMiss(id);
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
    onSettledMiss,
  ]);
}

function useAppReads(signedIn: boolean) {
  const providersRead = useQuery({
    queryKey: keys.modelCatalog,
    queryFn: async () => modelCatalog(await workspaceTenantId()),
    refetchInterval: FOLD_POLL_MS,
    enabled: signedIn,
  });
  const projectsRead = useQuery({
    queryKey: keys.projects,
    queryFn: readProjects,
    refetchInterval: FOLD_POLL_MS,
    enabled: signedIn,
  });
  return { providersRead, projectsRead };
}

function resolveEarlyScreen(args: {
  auth: ReturnType<typeof useAppAuth>["auth"];
  setAuth: ReturnType<typeof useAppAuth>["setAuth"];
  view: View;
  urlInvite: string | null;
  offline: boolean;
  nothingToShow: boolean;
  setupLater: boolean;
  setSetupLater: (value: boolean) => void;
  providersPending: boolean;
  providersLoaded: boolean;
  providers: typeof NO_PROVIDERS;
  onRefresh: () => void;
}): AppScreen | null {
  const screen = firstRunScreen({ auth: args.auth });
  if (screen === "boot") return { screen: "boot", offline: args.offline };
  if (screen === "auth")
    return {
      screen: "auth",
      onSignedIn: () => args.setAuth("signed-in"),
    };
  const modelCatalogUnsettled =
    !args.setupLater && args.view !== "invite" && args.providersPending;
  if (modelCatalogUnsettled || (args.offline && args.nothingToShow))
    return { screen: "boot", offline: args.offline };
  if (
    args.view !== "invite" &&
    args.providersLoaded &&
    needsModelSetup(args.providers) &&
    !args.setupLater
  )
    return {
      screen: "modelSetup",
      onConnected: args.onRefresh,
      onLater: () => args.setSetupLater(true),
    };
  if (args.view === "invite" && args.urlInvite !== null)
    return { screen: "invite", invitationId: args.urlInvite };
  return null;
}

function reportProjectApiError(cause: unknown, onRefresh: () => void) {
  if (cause instanceof ApiFailure) {
    toast.error(cause.detail.message);
    return;
  }
  if (cause instanceof ProductApiError) {
    void (async () => {
      const code = await responseCode(cause);
      const refused =
        code === undefined ? undefined : wording.library.refused[code];
      toast.error(refused ?? humanFault(cause, wording.library.actionFailed));
      onRefresh();
    })();
    return;
  }
  onRefresh();
}

function useAppShellData() {
  const [chosen, setSelected] = useState<string | null>(projectInUrl);
  const [error, setError] = useState<string | null>(null);
  const [settledMissId, setSettledMissId] = useState<string | null>(null);
  const [missResetSeq, setMissResetSeq] = useState(0);
  const [setupLater, setSetupLater] = useState(modelSetupDeferred);
  const [starting, setStarting] = useState<StartingProject | null>(null);
  const [opening, setOpening] = useState<{
    projectId: string;
    text: string;
  } | null>(null);
  const resetErrors = () => {
    setError(null);
    setSettledMissId(null);
    setMissResetSeq((seq) => seq + 1);
  };
  const clearSelected = () => setSelected(null);
  const refresh = async () => {
    await Promise.all(
      FOLD_READS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey, exact: true }),
      ),
    );
  };
  const nav = useAppNavigation({ onResetErrors: resetErrors });
  const authState = useAppAuth({
    refresh,
    onSignedOut: clearSelected,
    onSetupError: setError,
  });
  const reads = useAppReads(authState.auth === "signed-in");
  const projects = reads.projectsRead.data?.projects ?? NO_PROJECTS;
  const providers = reads.providersRead.data?.providers ?? NO_PROVIDERS;
  const readFailure =
    reads.providersRead.error ?? reads.projectsRead.error ?? null;
  const readStatus = httpStatusOf(readFailure);
  const selected =
    authState.auth === "signed-out"
      ? null
      : (nav.urlProject ?? chosen ?? projects[0]?.id ?? null);
  const offline = isServerOffline(
    authState.sessionReadFailed,
    readFailure,
    readStatus === 401 || readStatus === 403,
    readStatus,
  );
  const nothingToShow =
    (reads.providersRead.isError && reads.providersRead.data === undefined) ||
    (reads.projectsRead.isError && reads.projectsRead.data === undefined);
  useMissingProjectRecheck({
    view: nav.view,
    selected,
    missResetSeq,
    projects,
    projectsLoaded: reads.projectsRead.isSuccess,
    projectsFetching: reads.projectsRead.isFetching,
    refetchProjects: reads.projectsRead.refetch,
    onSettledMiss: setSettledMissId,
  });
  return {
    ...reads,
    nav,
    authState,
    projects,
    providers,
    selected,
    offline,
    nothingToShow,
    error,
    settledMissId,
    setSettledMissId,
    setMissResetSeq,
    setupLater,
    setSetupLater,
    starting,
    setStarting,
    opening,
    setOpening,
    setSelected,
    refreshVoid: () => void refresh(),
  };
}

function assembleShellScreen(
  data: ReturnType<typeof useAppShellData>,
  sidebar: ReturnType<typeof useSidebar>,
  projectTabs: ReturnType<typeof useProjectTabs>,
): AppScreen {
  const { nav, authState, providersRead, projectsRead } = data;
  const { projects, providers, selected, offline, refreshVoid } = data;
  const openProject = (projectId: string, openingMessage?: string) => {
    data.setSettledMissId(null);
    data.setMissResetSeq((seq) => seq + 1);
    writeProjectUrl(projectId);
    data.setSelected(projectId);
    nav.setShownView("project");
    if (openingMessage !== undefined)
      data.setOpening({ projectId, text: openingMessage });
  };
  const goHome = () => {
    // Home is already on screen while a project starts; pressing it leaves the start for the prompt.
    data.starting?.leave();
    sidebar.leave();
    nav.navigate("projects", selected);
  };
  const selectedTab = nav.view === "project" ? selected : null;
  const closeTab = (projectId: string) => {
    const ids = projectTabs.tabs.map((tab) => tab.id);
    projectTabs.close(projectId);
    if (projectId !== selectedTab) return;
    const neighbour = neighbourTab(ids, projectId);
    if (neighbour === null) goHome();
    else openProject(neighbour);
  };
  const shown = buildShellPage({
    view: nav.view,
    selected,
    projects,
    projectsLoaded: projectsRead.data !== undefined,
    projectsFailed: projectsRead.isError,
    providersLoaded: providersRead.data !== undefined,
    providers,
    openProjectSummary:
      projects.find((project) => project.id === selected) ?? null,
    openingMessage:
      data.opening !== null && data.opening.projectId === selected
        ? data.opening.text
        : undefined,
    settledMissId: data.settledMissId,
    onOpenProject: openProject,
    onStarting: data.setStarting,
    onCreated: (projectId) => {
      // Its tab waits for the list to name it, or the tabs would drop it as a project gone.
      void (async () => {
        await queryClient.invalidateQueries({
          queryKey: keys.projects,
          exact: true,
        });
        projectTabs.open(projectId);
      })();
    },
    onRefresh: refreshVoid,
    onNavigate: (next) => nav.navigate(next, selected),
    onProjectError: (cause) => reportProjectApiError(cause, refreshVoid),
    onRetryMissingProject: () => {
      data.setSettledMissId(null);
      data.setMissResetSeq((seq) => seq + 1);
      refreshVoid();
    },
  });
  return {
    screen: "shell",
    view: {
      current: PLACES[nav.view],
      roomOpen: shown?.name === "project",
      sidebar: buildShellSidebar({
        sidebar,
        providersLoaded: providersRead.data !== undefined,
        providers,
        projects,
        onNavigate: (next) => nav.navigate(next, selected),
        onConnectModel: () => data.setSetupLater(false),
        onOpenProject: (projectId) => openProject(projectId),
      }),
      header: {
        tabs: projectTabs.tabs,
        selectedTab,
        startingTab: data.starting?.title ?? null,
        sidebarToggle: { open: sidebar.open, onToggle: sidebar.toggle },
        onHome: goHome,
        onSettings: () => {
          sidebar.leave();
          openSettingsUrl();
        },
        onSelectTab: (projectId) => openProject(projectId),
        onCloseTab: closeTab,
      },
      server: { state: offline ? "notAnswering" : "answering" },
      setupFault: data.error,
      settingsOpen: nav.settingsOpen,
    },
    page: shown,
    settings: {
      open: nav.settingsOpen,
      onClose: closeSettingsUrl,
      props: {
        onChanged: refreshVoid,
        user: authState.activeUser,
        // Signed back in, the person starts on a page rather than inside Settings.
        onSignOut: async () => {
          await authState.signOut();
          closeSettingsUrl();
        },
      },
    },
  };
}

export function useApp(): AppScreen {
  const sidebar = useSidebar();
  const data = useAppShellData();
  const projectTabs = useProjectTabs({
    shown: data.nav.view === "project" ? data.selected : null,
    shownTitle:
      data.opening !== null && data.opening.projectId === data.selected
        ? data.opening.text
        : undefined,
    projects: data.projectsRead.data?.projects ?? null,
  });
  const early = resolveEarlyScreen({
    auth: data.authState.auth,
    setAuth: data.authState.setAuth,
    view: data.nav.view,
    urlInvite: data.nav.urlInvite,
    offline: data.offline,
    nothingToShow: data.nothingToShow,
    setupLater: data.setupLater,
    setSetupLater: data.setSetupLater,
    providersPending: data.providersRead.isPending,
    providersLoaded: data.providersRead.data !== undefined,
    providers: data.providers,
    onRefresh: data.refreshVoid,
  });
  if (early !== null) return early;
  return assembleShellScreen(data, sidebar, projectTabs);
}
