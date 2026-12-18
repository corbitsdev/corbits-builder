import type { ProjectArtifact } from "../../../api/types.ts";
import { packageZipUrl, readArtifact } from "../../../api/artifacts.ts";
import { wording } from "../../../config.ts";
import type { RoomThreadContent } from "../chat/transcript.tsx";
import { materialFiles, withMaterialImages } from "../chat/visible-chat.ts";
import type { ArtifactPaneContent } from "../pane/artifact-pane.tsx";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { statusTone } from "../screens/surface-status.ts";
import { screenShowsTab } from "./overlay.ts";
import type { TabStatus } from "./room.view.tsx";

export { screenShowsTab };

export function resolveEmptyConversation(
  archived: boolean,
  shownTurns: RoomThreadContent["turns"],
  thinking: boolean,
): "archived" | "new" | null {
  if (archived) return "archived";
  return shownTurns.length === 0 && !thinking ? "new" : null;
}

export function buildRoomThread(args: {
  shownTurns: RoomThreadContent["turns"];
  thinking: boolean;
  paneDeliverables: readonly ProjectArtifact[];
  onOpenDocument: (tab: string) => void;
  sentId: string | undefined;
  questions: NonNullable<RoomThreadContent["questions"]>;
  projectValues: NonNullable<RoomThreadContent["projectValues"]>;
  screenOf: NonNullable<RoomThreadContent["screenOf"]>;
  screenSupplies: NonNullable<RoomThreadContent["screenSupplies"]>;
}): RoomThreadContent {
  const {
    shownTurns,
    thinking,
    paneDeliverables,
    onOpenDocument,
    sentId,
    questions,
    projectValues,
    screenOf,
    screenSupplies,
  } = args;
  return {
    turns: withMaterialImages(shownTurns, paneDeliverables),
    thinking,
    documents: paneDeliverables.map((item) => ({
      id: item.kind,
      title: item.title,
    })),
    onOpenDocument,
    ...(sentId === undefined ? {} : { sentId }),
    questions,
    projectValues,
    screenOf,
    screenSupplies,
    fileOf: materialFiles(paneDeliverables),
  };
}

export function buildDocumentPane(args: {
  projectId: string;
  projectTitle: string;
  archived: boolean;
  userManual: NonNullable<ArtifactPaneContent["manual"]> | null;
  paneTab: { value: string } | null;
  onShownChange: (tab: string | null) => void;
  paneDocuments: readonly PaneDocument[];
  selected: ProjectArtifact | null;
  selectedState: ArtifactPaneContent["state"];
  chooseDocument: (id: string) => void;
  retryDocument: () => Promise<void>;
  markDocumentSeen: (id: string) => void;
  comments: ArtifactPaneContent["comments"];
  approveRead: ArtifactPaneContent["onApprove"];
  plugins: ArtifactPaneContent["plugins"];
}): ArtifactPaneContent {
  const {
    projectId,
    projectTitle,
    archived,
    userManual,
    paneTab,
    onShownChange,
    paneDocuments,
    selected,
    selectedState,
    chooseDocument,
    retryDocument,
    markDocumentSeen,
    comments,
    approveRead,
    plugins,
  } = args;
  return {
    projectId,
    projectTitle,
    manual: userManual,
    openTab: paneTab,
    onShownChange,
    documents: paneDocuments,
    selectedId: selected === null ? null : selected.kind,
    state: selected ? (selectedState ?? { status: "loading" }) : undefined,
    ...(selectedState?.status === "error" && selectedState.retryable
      ? {
          onRetry: () => {
            void retryDocument();
          },
        }
      : {}),
    onSelect: chooseDocument,
    onSeen: markDocumentSeen,
    onReadVersion: async (version) => {
      if (selected === null) throw new Error(wording.versions.noneSelected);
      const { content, filedAt, files, pictures } = await readArtifact(
        projectId,
        selected.artifactId,
        version,
      );
      if (files !== undefined) return { content, filedAt, files };
      if (selected.kind === "approval_package") {
        return {
          content: await packageZipUrl(projectId, version),
          filedAt,
        };
      }
      return {
        content,
        filedAt,
        ...(pictures === undefined ? {} : { pictures }),
      };
    },
    ...(archived ? {} : { comments, onApprove: approveRead }),
    plugins,
  };
}

/**
 * What the room lists at its top right: a corner surface, by its status or else its tab's name,
 * drawn as its row in the project sidebar is. Every plugin tab has that row too, so the top right
 * adds a second way in, never the only one.
 */
export function buildTopRight(
  tabs: NonNullable<ArtifactPaneContent["plugins"]>,
  openProject: (tab: string) => void,
): TabStatus[] {
  return tabs.flatMap(({ value, label, topRight, status }) =>
    topRight
      ? [
          {
            tab: label,
            label: status?.label ?? label,
            icon: status?.icon,
            tone: statusTone(status),
            onOpen: () => openProject(value),
          },
        ]
      : [],
  );
}

export function buildRoomLayout(args: {
  nothingYet: boolean;
  projectShown: boolean;
  waitsOn: string | null;
  shownTab: string | null;
  onCloseProject: () => void;
}) {
  return {
    projectReady: !args.nothingYet,
    projectOpen: args.projectShown,
    documentGround: "white" as const,
    waitedOnShown:
      args.projectShown &&
      args.waitsOn !== null &&
      args.shownTab === args.waitsOn,
    shownTab: args.shownTab,
    onCloseProject: args.onCloseProject,
  };
}
