import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { MenuProject, ProjectMenuHost } from "../../project-menu.model.ts";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { wording } from "../../../config.ts";
import { useSidebar } from "../../../lib/sidebar-setting.ts";
import { useFeedbackDialog } from "../../../components/feedback-dialog/feedback-dialog.model.ts";
import { liveAppQuery } from "../app/live-app.model.ts";
import type { FilesListProps } from "./files-list.tsx";
import {
  fileRows,
  projectOutline,
  type OutlineAppState,
  type RemovalPlan,
} from "./project-outline.ts";
import type { ProjectSidebarViewProps } from "./project-sidebar.types.ts";
import type { RoomSession } from "../room-session.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import type {
  SidebarSection,
  SidebarSectionsProps,
} from "./sidebar-sections.tsx";
import { statusTone, type StatusTone } from "../screens/surface-status.ts";
import { LIVE_TAB, MANUAL_TAB, USER_MANUAL_TAB } from "../tab-follow.ts";

const words = wording.projectShell;

export type ProjectSidebarInput = {
  title: string;
  /** The project as its menu reads it; absent until the project list has it. */
  project: MenuProject | undefined;
  onProjectChanged: () => void;
  onProjectError: (cause: unknown) => void;
  /** Leaves the room for the home page, once the project is archived or deleted. */
  onNewProject: () => void;
  plan: PlanView["steps"];
  /** The filed documents the project view shows. */
  documents: readonly PaneDocument[];
  /** The project view can show an app, built or being built. */
  appShown: boolean;
  /** The server has the app's user manual, so the project view can show it. */
  manualShown: boolean;
  /** The document opened from what waits in the prompt box, while it still waits; else null. */
  waitsOn: string | null;
  /** The project's started removal; undefined while there is none. */
  removal: RemovalPlan | undefined;
  /** Active plugin tabs (such as Published). */
  pluginTabs?: readonly PluginTab[] | undefined;
};

export function useProjectSidebar(
  session: RoomSession,
  input: ProjectSidebarInput,
): {
  sidebar: ProjectSidebarViewProps;
  /** The project's own menu, opened from its tab; null until the project list has it. */
  projectMenu: ProjectMenuHost | null;
} {
  const { projectId } = session;
  const frame = useSidebar();
  const app = useQuery({ ...liveAppQuery(projectId), enabled: input.appShown });
  const outline = projectOutline({
    plan: input.plan,
    documents: input.documents,
    app: { shown: input.appShown, state: app.data?.state },
    removal: input.removal,
  });
  // Opening something from a drawer puts the drawer away, so the page is seen.
  const open = (tab: string) => {
    frame.leave();
    session.openTab(tab);
  };
  // The step opened from the plan, apart from the file on the page, so neither marks the other.
  const [step, setStep] = useState<string | null>(null);
  const feedback = useFeedbackDialog(projectId);
  return {
    sidebar: {
      feedback,
      open: frame.open,
      drawer: frame.drawer,
      onDismiss: frame.leave,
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
        manualShown:
          input.manualShown &&
          !input.documents.some((item) => item.id === USER_MANUAL_TAB),
        pluginTabs: input.pluginTabs ?? [],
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

function appStatusTone(app: OutlineAppState): StatusTone {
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

/** Live surfaces (Preview and active plugin tabs) plus the user manual. */
function sectionsProps(args: {
  app: OutlineAppState;
  shown: string | null;
  manualShown: boolean;
  pluginTabs: readonly PluginTab[];
  open: (tab: string) => void;
}): SidebarSectionsProps | undefined {
  const { app, shown, manualShown, pluginTabs, open } = args;
  const sections: SidebarSection[] = [];
  if (app !== "not_built") {
    sections.push({
      id: LIVE_TAB,
      label: words.preview,
      icon: { sidebar: "monitor-play" },
      status: appStatusTone(app),
      group: "live",
      selected: shown === LIVE_TAB,
    });
  }
  // Every plugin tab has its row here, the same for every plugin: where it stands when its surface
  // says, otherwise its name, drawn as the top right draws it.
  for (const { value, label, status } of pluginTabs) {
    const said = status?.label ?? label;
    sections.push({
      id: value,
      label: said,
      ariaLabel: wording.conversation.tabStatus(label, said),
      icon: { status: status?.icon },
      status: statusTone(status),
      group: "live",
      selected: shown === value,
    });
  }
  if (app !== "not_built" && manualShown) {
    sections.push({
      id: MANUAL_TAB,
      label: words.userManual,
      icon: { sidebar: "book-open" },
      group: "more",
      selected: shown === MANUAL_TAB,
    });
  }
  if (sections.length === 0) return undefined;
  return {
    sections,
    onOpen: open,
  };
}
