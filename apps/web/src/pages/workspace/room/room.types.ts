import type { RefObject } from "react";
import type { RoomThreadContent } from "../chat/transcript.tsx";
import type { ArtifactPaneContent } from "../pane/artifact-pane.tsx";
import type { BoxWaiting, RoomDock } from "../prompt/prompt-box.types.ts";
import type { PluginTab } from "../screens/plugin-screens.tsx";
import type { ProjectSidebarViewProps } from "../sidebar/project-sidebar.types.ts";
import type { RoomSpaceDescriptor } from "./room-view-hooks.ts";
import type { TabStatus } from "./room-view-parts.tsx";

export type RoomContent = {
  title: string;
  layout: {
    projectReady: boolean;
    projectOpen: boolean;
    documentGround: "grey" | "white";
    waitedOnShown: boolean;
    onCloseProject: () => void;
  };
  conversation: {
    thread: RoomThreadContent;
    empty: "archived" | "new" | null;
  };
  dock: RoomDock;
  sidebar: ProjectSidebarViewProps;
  waiting: BoxWaiting | null;
  space: RoomSpaceDescriptor | null;
  /** True while the coordinator turn is actively sending, thinking, or streaming. */
  working?: boolean | undefined;
  /** Space key of the sticky screen last answered with feedback (non-cancel reply). */
  stickyFeedbackKey?: string | null | undefined;
  /** Clears the sticky feedback key when the sticky surface closes, completes, or is replaced. */
  onClearStickyFeedback?: (() => void) | undefined;
  documentPane: ArtifactPaneContent;
  topRight: readonly TabStatus[];
  /** Docked rail surface when the wide-desktop rail toggle is open. */
  railTab?: PluginTab | undefined;
  paneRef: RefObject<HTMLElement | null>;
};
