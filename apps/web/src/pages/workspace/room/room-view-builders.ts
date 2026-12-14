import type { ProjectArtifact } from "../../../client/index.ts";
import { packageZipUrl, readArtifact } from "../../../api/artifacts.ts";
import {
  answeredAt,
  type ConversationEvent,
} from "../../../api/conversation.ts";
import { wording } from "../../../config.ts";
import type { RoomThreadContent } from "../chat/transcript.tsx";
import type { ArtifactPaneContent } from "../pane/artifact-pane.tsx";
import type { PaneDocument } from "../pane/pane-documents.ts";
import type { TabStatus } from "./room.view.tsx";

/** Resolves the project pane tab a plugin screen corresponds to, including design options. */
export function screenShowsTab(
  shows: string | undefined,
  documents: readonly PaneDocument[],
): string | null {
  if (shows === undefined) return null;
  if (documents.some((item) => item.id === shows)) return shows;
  if (shows === "design") {
    const option = [...documents]
      .reverse()
      .find(
        (item) =>
          item.id === "design_option" || item.id.startsWith("design_option:"),
      );
    if (option !== undefined) return option.id;
  }
  return null;
}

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
  approvals: NonNullable<RoomThreadContent["approvals"]>;
  sentId: string | undefined;
  questions: NonNullable<RoomThreadContent["questions"]>;
  events: readonly ConversationEvent[] | null;
  projectValues: NonNullable<RoomThreadContent["projectValues"]>;
  screenOf: NonNullable<RoomThreadContent["screenOf"]>;
  screenSupplies: NonNullable<RoomThreadContent["screenSupplies"]>;
}): RoomThreadContent {
  const {
    shownTurns,
    thinking,
    paneDeliverables,
    onOpenDocument,
    approvals,
    sentId,
    questions,
    events,
    projectValues,
    screenOf,
    screenSupplies,
  } = args;
  return {
    turns: shownTurns,
    thinking,
    documents: paneDeliverables.map((item) => ({
      id: item.kind,
      title: item.title,
    })),
    onOpenDocument,
    approvals,
    ...(sentId === undefined ? {} : { sentId }),
    questions: questions.map((question) => {
      const answered =
        question.status === "answered" && events !== null
          ? answeredAt(events, question.signalName)
          : undefined;
      return answered === undefined || answered <= question.at
        ? question
        : { ...question, at: answered };
    }),
    projectValues,
    screenOf,
    screenSupplies,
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
  retryDocument: (document: ProjectArtifact) => Promise<void>;
  markDocumentSeen: (id: string) => void;
  comments: ArtifactPaneContent["comments"];
  approveRead: ArtifactPaneContent["onApprove"];
  updating: boolean;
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
    updating,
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
            if (selected) void retryDocument(selected);
          },
        }
      : {}),
    onSelect: chooseDocument,
    onSeen: markDocumentSeen,
    onReadVersion: async (version) => {
      if (selected === null) throw new Error(wording.versions.noneSelected);
      const { content, filedAt, files } = await readArtifact(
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
      return { content, filedAt };
    },
    ...(archived ? {} : { comments, onApprove: approveRead }),
    updating,
    plugins,
  };
}

export function buildTopRight(
  tabs: NonNullable<ArtifactPaneContent["plugins"]>,
  openProject: (tab: string) => void,
): TabStatus[] {
  return tabs.flatMap(({ value, label, entries }) =>
    entries
      .filter(({ place }) => place === "top-right")
      .map(({ status }) => ({
        ...status,
        tab: label,
        onOpen: () => openProject(value),
      })),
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
    onCloseProject: args.onCloseProject,
  };
}
