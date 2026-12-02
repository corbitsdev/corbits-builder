/**
 * What Settings does: keeps the open tab in `?tab=` beside `?view=settings`, so each one can be
 * linked, reads and writes the look this browser keeps, opens the dialog that exports the data of
 * the projects the person chooses, and signs the person out.
 */
import { wording, type SettingsTab } from "../../config.ts";
import { useTheme } from "@corbits/react-ui";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { exportDiagnostics } from "../../api/projects.ts";
import { preferencesQuery } from "../../queries/preferences.ts";
import { saveFile } from "../../save-file.ts";
import type { HubUser } from "../../api/auth.ts";
import type { ProjectSummary } from "../../api/types.ts";
import type {
  ExportDataDialogViewProps,
  ExportDataState,
  SettingsSlots,
  SettingsViewProps,
} from "./settings.view.tsx";

export type SettingsProps = {
  onChanged: () => void;
  /** The workspace's projects, for choosing which an export holds. */
  projects: readonly ProjectSummary[];
  /** Whether the hub has answered with the projects; until then `projects` is empty. */
  projectsLoaded: boolean;
  /** Who is signed in; the Account section names them. */
  user?: HubUser | null;
  onUserChanged?: (user: HubUser) => void;
  onSignOut?: () => Promise<void>;
  requestedTab?: SettingsTab;
  focusPreference?: string;
  focusSeq?: number;
  /** Where Settings was opened, to return to. */
  back?: { to: string; onBack: () => void };
};

export type ExportDataDialogProps = {
  projects: readonly ProjectSummary[];
  projectsLoaded: boolean;
  onClose: () => void;
};

function isSettingsTab(value: string | null): value is SettingsTab {
  return value !== null && Object.hasOwn(wording.settings.tab, value);
}

/** The tab the address names; one that names only a preference opens the tab it sits on. */
function tabInUrl(): SettingsTab {
  if (typeof window === "undefined") return "providers";
  const requested = new URLSearchParams(window.location.search).get("tab");
  if (isSettingsTab(requested)) return requested;
  const focus = focusInUrl();
  if (focus !== undefined) return focusTab(focus);
  return "providers";
}

function focusInUrl(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const requested = new URLSearchParams(window.location.search).get("focus");
  return requested !== null && requested.length > 0 ? requested : undefined;
}

/** The tab a preference sits on: the trace export is on Account, beside the data export. */
function focusTab(focusPreference: string): SettingsTab {
  if (focusPreference === "export_trace") return "account";
  return "preferences";
}

/** Replaces rather than pushes, so switching tabs never adds a Back step. */
function writeSearch(edit: (search: URLSearchParams) => void): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  edit(url.searchParams);
  window.history.replaceState(window.history.state, "", url);
}

/** Keeps the open tab in the address bar while Settings is shown, and takes
 * back on leaving only the parameters it added. */
function useTabInUrl(
  requestedTab?: SettingsTab,
  focusPreference?: string,
  focusSeq?: number,
): [SettingsTab, (tab: SettingsTab) => void] {
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => {
    if (requestedTab !== undefined) return requestedTab;
    if (focusPreference !== undefined) return focusTab(focusPreference);
    return tabInUrl();
  });
  useEffect(() => {
    if (requestedTab !== undefined) {
      setActiveTab(requestedTab);
      return;
    }
    if (focusPreference !== undefined) setActiveTab(focusTab(focusPreference));
  }, [requestedTab, focusPreference, focusSeq]);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => setActiveTab(tabInUrl());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    const addedView =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("view") !== "settings";
    return () =>
      writeSearch((search) => {
        search.delete("tab");
        search.delete("focus");
        if (addedView && search.get("view") === "settings")
          search.delete("view");
      });
  }, []);
  useEffect(() => {
    writeSearch((search) => {
      search.set("view", "settings");
      search.set("tab", activeTab);
      // A preference is named only beside its own tab, so a reload opens the tab the person chose.
      const focus = focusPreference ?? focusInUrl();
      if (focus !== undefined && activeTab === focusTab(focus)) {
        search.set("focus", focus);
      } else {
        search.delete("focus");
      }
    });
  }, [activeTab, focusPreference, focusSeq]);
  return [activeTab, setActiveTab];
}

export function useSettings({
  projects,
  projectsLoaded,
  user = null,
  onSignOut,
  requestedTab,
  focusPreference,
  focusSeq = 0,
  back,
}: SettingsProps): {
  view: Omit<SettingsViewProps, keyof SettingsSlots>;
  /** The preference the person was sent to, for the working preferences section to jump to. */
  workingPreferences: { focusPreference?: string; focusSeq: number };
  /** What the data export's dialog needs while it is open. */
  exportDialog: ExportDataDialogProps | null;
} {
  const effectiveFocus = focusPreference ?? focusInUrl();
  const [activeTab, setActiveTab] = useTabInUrl(
    requestedTab,
    focusPreference,
    focusSeq,
  );
  const preferences = useQuery({
    ...preferencesQuery,
    enabled: activeTab === "preferences",
  });
  let preferencesLoad: SettingsViewProps["preferencesLoad"] = {
    state: "loading",
  };
  if (preferences.data !== undefined) {
    preferencesLoad = { state: "ready" };
  } else if (preferences.error) {
    preferencesLoad = {
      state: "failed",
      fault: preferences.error.message,
      onRetry: () => void preferences.refetch(),
    };
  }
  const { mode, setMode } = useTheme();
  const [signingOut, setSigningOut] = useState(false);
  const signOut = async (leave: () => Promise<void>) => {
    setSigningOut(true);
    try {
      await leave();
    } finally {
      setSigningOut(false);
    }
  };
  const [choosingExport, setChoosingExport] = useState(false);
  let exportDialog: ExportDataDialogProps | null = null;
  if (choosingExport)
    exportDialog = {
      projects,
      projectsLoaded,
      onClose: () => setChoosingExport(false),
    };
  return {
    view: {
      tab: activeTab,
      onTabChange: setActiveTab,
      preferencesLoad,
      appearance: {
        theme: mode,
        onThemeChange: setMode,
      },
      diagnostics: { onExport: () => setChoosingExport(true) },
      ...(back !== undefined ? { back } : {}),
      account: user && {
        name: user.name,
        email: user.email,
        signingOut,
        onSignOut: onSignOut ? () => void signOut(onSignOut) : null,
      },
    },
    workingPreferences: {
      ...(effectiveFocus !== undefined
        ? { focusPreference: effectiveFocus }
        : {}),
      focusSeq,
    },
    exportDialog,
  };
}

/**
 * Chooses the projects of one export and saves it. Every project is chosen each time the dialog
 * opens; a failed export keeps the dialog and its choices, so the person can try again.
 */
export function useExportDataDialog({
  projects,
  projectsLoaded,
  onClose,
}: ExportDataDialogProps): ExportDataDialogViewProps {
  const [exportState, setExportState] = useState<ExportDataState>({
    state: "idle",
  });
  const activeExport = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      activeExport.current?.abort();
      activeExport.current = null;
    },
    [],
  );
  // What the person left out is kept, so a project is chosen until they say otherwise.
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const chosenIds = projects
    .filter((project) => !leftOut.has(project.id))
    .map((project) => project.id);
  const choose = (projectId: string, chosen: boolean) => {
    const next = new Set(leftOut);
    if (chosen) next.delete(projectId);
    else next.add(projectId);
    setLeftOut(next);
  };
  const chooseAll = (chosen: boolean) => {
    const next = new Set<string>();
    if (!chosen) for (const project of projects) next.add(project.id);
    setLeftOut(next);
  };
  const exportData = async () => {
    // An unread list leaves no project out, which would ask the hub for every one.
    if (!projectsLoaded || activeExport.current !== null) return;
    const controller = new AbortController();
    activeExport.current = controller;
    setExportState({ state: "exporting" });
    try {
      // With every project chosen the hub is asked for all of them, which keeps the address short.
      let projectIds: string[] | undefined;
      if (chosenIds.length < projects.length) projectIds = chosenIds;
      const { filename, archive } = await exportDiagnostics(
        projectIds,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      saveFile(filename, archive);
      setExportState({ state: "idle" });
      onClose();
    } catch (cause) {
      if (controller.signal.aborted) return;
      let message = String(cause);
      if (cause instanceof Error) message = cause.message;
      setExportState({ state: "failed", message });
    } finally {
      if (activeExport.current === controller) activeExport.current = null;
    }
  };
  return {
    projects: projects.map((project) => ({
      id: project.id,
      title: project.title,
      chosen: !leftOut.has(project.id),
    })),
    projectsLoaded,
    onChoose: choose,
    onChooseAll: chooseAll,
    exportState,
    onExport: () => void exportData(),
    onClose: () => {
      if (activeExport.current === null && exportState.state !== "exporting")
        onClose();
    },
  };
}
