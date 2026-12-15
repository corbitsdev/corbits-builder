import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { MenuProject, ProjectMenuHost } from "../../project-menu.model.ts";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { wording, type SettingsTab } from "../../../config.ts";
import { ROOM_NARROW_QUERY, useSidebar } from "../../../lib/sidebar-setting.ts";
import { liveAppQuery } from "../app/live-app.model.ts";
import type { FilesListProps } from "./files-list.tsx";
import {
  fileRows,
  projectOutline,
  type OutlineAppState,
} from "./project-outline.ts";
import type { ProjectSidebarViewProps } from "./project-sidebar.types.ts";
import type { RoomSession } from "../room-session.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import type {
  SidebarSection,
  SidebarSectionsProps,
  SidebarStatusTone,
} from "./sidebar-sections.tsx";
import { LIVE_TAB, MANUAL_TAB } from "../tab-follow.ts";

const words = wording.projectShell;

/** Where the sidebar leads outside the room. */
export type SidebarWays = {
  onOpenSettings: (tab?: SettingsTab) => void;
  onNewProject: () => void;
};

export type ProjectSidebarInput = SidebarWays & {
  title: string;
  /** The project as its menu reads it; absent until the project list has it. */
  project: MenuProject | undefined;
  onProjectChanged: () => void;
  onProjectError: (cause: unknown) => void;
  plan: PlanView["steps"];
  /** The filed documents the project view shows. */
  documents: readonly PaneDocument[];
  /** The project view can show an app, built or being built. */
  appShown: boolean;
  /** The server has the app's user manual, so the project view can show it. */
  manualShown: boolean;
  /** The document opened from what waits in the prompt box, while it still waits; else null. */
  waitsOn: string | null;
  /** Active plugin tabs (such as Published or rail-dockable surfaces). */
  pluginTabs?: readonly PluginTab[] | undefined;
  /** Wide-desktop right rail open state. */
  railOpen?: boolean | undefined;
  /** Toggles the wide-desktop right rail. */
  onToggleRail?: (() => void) | undefined;
};

export function useProjectSidebar(
  session: RoomSession,
  input: ProjectSidebarInput,
): {
  sidebar: ProjectSidebarViewProps;
  /** The project's own menu, opened from its name; null until the project list has it. */
  projectMenu: ProjectMenuHost | null;
} {
  const { projectId } = session;
  const frame = useSidebar(ROOM_NARROW_QUERY);
  const app = useQuery({ ...liveAppQuery(projectId), enabled: input.appShown });
  const outline = projectOutline({
    plan: input.plan,
    documents: input.documents,
    app: { shown: input.appShown, state: app.data?.state },
  });
  // Opening something from a drawer puts the drawer away, so the page is seen.
  const open = (tab: string) => {
    frame.leave();
    session.openTab(tab);
  };
  // The step opened from the plan, apart from the file on the page, so neither marks the other.
  const [step, setStep] = useState<string | null>(null);
  return {
    sidebar: {
      project: input.title,
      open: frame.open,
      drawer: frame.drawer,
      onToggleSidebar: frame.toggle,
      onHome: input.onNewProject,
      onPreferences: () => input.onOpenSettings("preferences"),
      plan: {
        plan: outline.plan,
        selected: session.shown === null ? null : step,
        waitsOn: input.waitsOn,
        onOpenStep: (id, tab) => {
          setStep(id);
          open(tab);
        },
      },
      files: filesProps(input.documents, session.shown, open, input.title),
      sections: sectionsProps({
        app: outline.app,
        shown: session.shown,
        manualShown: input.manualShown,
        pluginTabs: input.pluginTabs ?? [],
        railOpen: input.railOpen,
        onToggleRail: input.onToggleRail,
        open,
      }),
    },
    projectMenu:
      input.project === undefined
        ? null
        : {
            project: input.project,
            onChanged: input.onProjectChanged,
            onError: input.onProjectError,
            // Archived or deleted, the project is no longer one to work in, so the person goes home.
            onGone: input.onNewProject,
          },
  };
}

/** The filed documents, each opening on its own tab. */
function filesProps(
  documents: ProjectSidebarInput["documents"],
  shown: string | null,
  open: (tab: string) => void,
  projectTitle: string,
): FilesListProps {
  return {
    files: fileRows(documents, projectTitle),
    shown,
    onOpen: open,
  };
}

function appStatusTone(app: OutlineAppState): SidebarStatusTone {
  switch (app) {
    case "running":
      return "success";
    case "starting":
      return "warning";
    case "failed":
      return "destructive";
    case "stopped":
    case "not_built":
      return "neutral";
  }
}

function pluginTabStatusTone(tab: PluginTab): SidebarStatusTone {
  const status = tab.entries[0]?.status;
  if (status === undefined) return "neutral";
  if (status.mark === "failed") return "destructive";
  if (status.tone !== undefined) return status.tone;
  if (status.mark === "needs_you") return "needs_you";
  return "neutral";
}

/** Live surfaces (Preview, Published, and rail-dockable surfaces) plus the user manual. */
function sectionsProps(args: {
  app: OutlineAppState;
  shown: string | null;
  manualShown: boolean;
  pluginTabs: readonly PluginTab[];
  railOpen: boolean | undefined;
  onToggleRail: (() => void) | undefined;
  open: (tab: string) => void;
}): SidebarSectionsProps | undefined {
  const { app, shown, manualShown, pluginTabs, railOpen, onToggleRail, open } =
    args;
  const sections: SidebarSection[] = [];
  if (app !== "not_built") {
    sections.push({
      id: LIVE_TAB,
      label: words.preview,
      icon: "monitor-play",
      status: appStatusTone(app),
      group: "live",
      selected: shown === LIVE_TAB,
    });
  }
  for (const tab of pluginTabs) {
    sections.push({
      id: tab.value,
      label: tab.label,
      icon: "globe",
      status: pluginTabStatusTone(tab),
      group: "live",
      dockable: tab.dockableInRail,
      selected: shown === tab.value,
    });
  }
  if (app !== "not_built" && manualShown) {
    sections.push({
      id: MANUAL_TAB,
      label: words.userManual,
      icon: "book-open",
      group: "more",
      selected: shown === MANUAL_TAB,
    });
  }
  if (sections.length === 0) return undefined;
  return {
    sections,
    onOpen: open,
    railOpen,
    onToggleRail,
  };
}
