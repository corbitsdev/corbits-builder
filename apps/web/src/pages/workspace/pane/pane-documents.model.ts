import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ProjectArtifact } from "../../../client/index.ts";
import { wording } from "../../../config.ts";
import { approveDocument } from "../../../api/artifacts.ts";
import { humanFault, humanFaultWithCode } from "../../../lib/human-fault.ts";
import type { DeliverableState } from "./deliverable-block.tsx";
import { keys } from "../../../queries/keys.ts";
import { documentsForPane } from "./document-read.ts";
import { useFiledVersions } from "./filed-versions.ts";
import {
  paneDocumentKey,
  reloadProjectDocument,
  type RoomSnapshot,
} from "./load-room.ts";
import {
  paneArtifacts,
  paneDocument,
  shownDocument,
} from "./pane-documents.ts";
import { markSeen, useSeenVersions } from "./seen-versions.ts";
import {
  followDeliverableId,
  shownDeliverableId,
  type DocumentChoice,
} from "../tab-follow.ts";

function useDocumentRetry(
  projectId: string,
  archived: boolean,
  documents: RoomSnapshot["documents"],
) {
  const queryClient = useQueryClient();
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const retryDocument = async (item: ProjectArtifact) => {
    const key = paneDocumentKey(projectId, item);
    if (documents[key]?.status !== "error") return;
    setRetryingKey(key);
    try {
      await reloadProjectDocument(projectId, key, queryClient, !archived);
    } catch (cause) {
      toast.error(humanFault(cause, wording.documentRetryFailed));
    } finally {
      setRetryingKey((current) => (current === key ? null : current));
    }
  };
  const documentState = (
    item: ProjectArtifact,
  ): DeliverableState | undefined => {
    const key = paneDocumentKey(projectId, item);
    if (retryingKey === key) return { status: "loading" };
    return documents[key];
  };
  return { retryDocument, documentState };
}

async function approvePaneDeliverable(params: {
  projectId: string;
  item: ProjectArtifact | undefined;
  version: number;
  queryClient: ReturnType<typeof useQueryClient>;
  closeProject: () => void;
  reload: () => void;
  onChanged: () => void;
}) {
  const {
    projectId,
    item,
    version,
    queryClient,
    closeProject,
    reload,
    onChanged,
  } = params;
  if (item === undefined) return;
  try {
    await approveDocument(projectId, item.artifactId, version);
    void queryClient.invalidateQueries({
      queryKey: keys.decidedApprovals.of(projectId),
    });
    closeProject();
    reload();
    onChanged();
  } catch (cause) {
    toast.error(
      await humanFaultWithCode(cause, wording.documentApproval.failed),
    );
  }
}

type PaneDocumentsArgs = {
  projectId: string;
  archived: boolean;
  snapshot: RoomSnapshot;
  /** What the coordinator is doing, which the pane follows to the document it names. */
  following: { working: boolean; liveText: string };
  reload: () => void;
  onChanged: () => void;
  closeProject: () => void;
};

export function usePaneDocuments({
  projectId,
  archived,
  snapshot,
  following,
  reload,
  onChanged,
  closeProject,
}: PaneDocumentsArgs) {
  const queryClient = useQueryClient();
  const artifacts = paneArtifacts(snapshot.artifacts);
  const documents = snapshot.documents;
  const shownDocuments = artifacts.map((item) =>
    shownDocument(item, documents[paneDocumentKey(projectId, item)]),
  );
  const seen = useSeenVersions();
  const [documentChoice, setDocumentChoice] = useState<DocumentChoice | null>(
    null,
  );
  const { retryDocument, documentState } = useDocumentRetry(
    projectId,
    archived,
    documents,
  );
  const paneDeliverables = documentsForPane(artifacts, documentState);
  const filed = useFiledVersions({ projectId, documents: artifacts });
  const chooseDocument = (id: string) =>
    setDocumentChoice({ id, filedCount: filed.length });
  const approveRead = (id: string, version: number) =>
    approvePaneDeliverable({
      projectId,
      item: paneDeliverables.find((entry) => entry.kind === id),
      version,
      queryClient,
      closeProject,
      reload,
      onChanged,
    });
  const markDocumentSeen = (id: string) => {
    const item = paneDeliverables.find((entry) => entry.kind === id);
    if (item !== undefined) markSeen(seen, item.artifactId, item.version);
  };
  const followId = followDeliverableId(
    paneDeliverables.map((item) => ({
      id: item.kind,
      title: item.title,
      filed: true,
    })),
    {
      filedDeliverableId: filed.at(-1)?.kind ?? null,
      working: following.working,
      liveText: following.liveText,
    },
  );
  const shownId = shownDeliverableId({
    choice: documentChoice,
    filedCount: filed.length,
    followId,
  });
  const selected =
    paneDeliverables.find((item) => item.kind === shownId) ?? null;

  return {
    artifacts,
    shownDocuments,
    seen,
    documentState,
    paneDeliverables,
    paneDocuments: paneDeliverables.map((item) => paneDocument(item, seen)),
    selected,
    selectedState: selected === null ? undefined : documentState(selected),
    chooseDocument,
    retryDocument,
    approveRead,
    markDocumentSeen,
  };
}
