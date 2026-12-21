import type { RefObject } from "react";
import type { RoomThreadContent } from "../chat/transcript.tsx";
import type { ArtifactPaneContent } from "../pane/artifact-pane.tsx";
import type { BoxWaiting, RoomDock } from "../prompt/prompt-box.types.ts";
import type { ProjectSidebarViewProps } from "../sidebar/project-sidebar.types.ts";
import type { RoomSpaceDescriptor } from "./room-view-hooks.ts";
import type { EmptyFolder, TabStatus } from "./room-view-parts.tsx";

export type RoomSpaceHandle = {
  opening: (tab: string) => void;
  sheetShown: boolean;
};

export type RoomContent = {
  title: string;
  layout: {
    projectReady: boolean;
    projectOpen: boolean;
    documentGround: "grey" | "white";
    waitedOnShown: boolean;
    shownTab?: string | null | undefined;
    onCloseProject: () => void;
  };
  conversation: {
    thread: RoomThreadContent;
    empty: "archived" | "new" | null;
    /** Where a folder project works, for its empty conversation to say. */
    folder?: EmptyFolder | undefined;
  };
  dock: RoomDock;
  sidebar: ProjectSidebarViewProps;
  waiting: BoxWaiting | null;
  space: RoomSpaceDescriptor | null;
  spaceRef?: RefObject<RoomSpaceHandle | null> | undefined;
  documentPane: ArtifactPaneContent;
  topRight: readonly TabStatus[];
  paneRef: RefObject<HTMLElement | null>;
};
