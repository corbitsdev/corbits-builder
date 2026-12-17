import type { ComponentProps } from "react";
import type { ModelProvider } from "@corbits-builder/schemas/models";
import type {
  Feedback,
  FeedbackDialogViewProps,
} from "../components/feedback-dialog/feedback-dialog.types.ts";
import { wording } from "../config.ts";
import { notify } from "../lib/notice.ts";
import type { ServerUser } from "../api/auth.ts";
import type { ProjectSummary } from "../api/types.ts";
import { needsModelSetup } from "./model-setup.model.ts";
import type { ProjectLibraryProps } from "./projects/project-library.model.ts";
import type {
  ProjectsProps,
  StartingProject,
} from "./projects/projects.model.ts";
import type { SettingsProps } from "./settings/settings.model.ts";
import type { StageWorkspace } from "./workspace/room/index.tsx";
import type { AppViewProps, ProjectLoadFailureProps } from "../App.view.tsx";
import {
  recentProjects,
  settingsBackLabel,
  type SettingsOrigin,
  type View,
} from "../lib/app-navigation.ts";

/** The page on screen, with what its component takes. */
export type ShellPage =
  | { name: "newProject"; props: ProjectsProps }
  | { name: "library"; props: ProjectLibraryProps }
  | { name: "project"; props: ComponentProps<typeof StageWorkspace> }
  | { name: "noProject" }
  | { name: "projectLoadFailure"; props: ProjectLoadFailureProps }
  | { name: "settings"; props: SettingsProps };

export type ShellPageArgs = {
  view: View;
  selected: string | null;
  projects: readonly ProjectSummary[];
  projectsLoaded: boolean;
  projectsFailed: boolean;
  providersLoaded: boolean;
  providers: readonly ModelProvider[];
  openProjectSummary: ProjectSummary | null;
  openingMessage: string | undefined;
  settledMissId: string | null;
  activeUser: ServerUser | null;
  settingsFrom: SettingsOrigin;
  /** The technical feedback form, which Settings opens too. */
  feedback: FeedbackDialogViewProps;
  onOpenProject: (projectId: string, openingMessage?: string) => void;
  onStarting: (start: StartingProject | null) => void;
  onCreated: (projectId: string) => void;
  onRefresh: () => void;
  onLeaveSettings: () => void;
  onNavigate: (next: View) => void;
  onProjectError: (cause: unknown) => void;
  onUserChanged: (user: ServerUser | null) => void;
  onSignOut: () => Promise<void>;
  onRetryMissingProject: () => void;
};

function buildProjectPage(args: ShellPageArgs): ShellPage {
  const {
    selected,
    settledMissId,
    openProjectSummary,
    openingMessage,
    onRetryMissingProject,
    onNavigate,
    onRefresh,
    onProjectError,
  } = args;
  if (selected === null) return { name: "noProject" };
  if (settledMissId === selected && openProjectSummary === null) {
    return {
      name: "projectLoadFailure",
      props: {
        detail: wording.projectLoadFailure.notListed,
        onRetry: onRetryMissingProject,
        onBackToProjects: () => onNavigate("projects"),
      },
    };
  }
  return {
    name: "project",
    props: {
      projectId: selected,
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
      onChanged: onRefresh,
      onProjectError,
      onNewProject: () => onNavigate("projects"),
      ...(openingMessage !== undefined ? { openingMessage } : {}),
    },
  };
}

export function buildShellPage(args: ShellPageArgs): ShellPage | null {
  if (args.view === "projects") {
    return {
      name: "newProject",
      props: {
        onOpen: args.onOpenProject,
        onStarting: args.onStarting,
        onCreated: args.onCreated,
        onChanged: args.onRefresh,
        needsProvider: args.providersLoaded && needsModelSetup(args.providers),
        projects: args.projects,
        onOpenLibrary: () => args.onNavigate("library"),
        onError: args.onProjectError,
        onNotice: notify,
      },
    };
  }
  if (args.view === "library") {
    return {
      name: "library",
      props: {
        projects: args.projects,
        loaded: args.projectsLoaded,
        failed: args.projectsFailed,
        onOpen: (projectId) => args.onOpenProject(projectId),
        onNewProject: () => args.onNavigate("projects"),
        onChanged: args.onRefresh,
        onError: args.onProjectError,
        onNotice: notify,
      },
    };
  }
  if (args.view === "settings") {
    return {
      name: "settings",
      props: {
        feedback: args.feedback,
        onChanged: args.onRefresh,
        user: args.activeUser,
        onUserChanged: args.onUserChanged,
        onSignOut: args.onSignOut,
        back: {
          to: settingsBackLabel(
            args.settingsFrom,
            args.openProjectSummary?.title,
          ),
          onBack: args.onLeaveSettings,
        },
      },
    };
  }
  if (args.view !== "project") return null;
  return buildProjectPage(args);
}

export function buildShellSidebar(args: {
  sidebar: {
    open: boolean;
    drawer: boolean;
    leave: () => void;
  };
  providersLoaded: boolean;
  providers: readonly ModelProvider[];
  projects: readonly ProjectSummary[];
  onNavigate: (next: View) => void;
  onConnectModel: () => void;
  onOpenProject: (projectId: string) => void;
  feedback: Feedback;
}): AppViewProps["sidebar"] {
  const {
    sidebar,
    providersLoaded,
    providers,
    projects,
    onNavigate,
    onConnectModel,
    onOpenProject,
    feedback,
  } = args;
  return {
    feedback,
    open: sidebar.open,
    drawer: sidebar.drawer,
    needsProvider: providersLoaded && needsModelSetup(providers),
    recent: recentProjects(projects),
    onDismiss: sidebar.leave,
    onNewProject: () => {
      sidebar.leave();
      onNavigate("projects");
    },
    onConnectModel: () => {
      sidebar.leave();
      onConnectModel();
    },
    onOpenProject: (projectId) => {
      sidebar.leave();
      onOpenProject(projectId);
    },
  };
}
