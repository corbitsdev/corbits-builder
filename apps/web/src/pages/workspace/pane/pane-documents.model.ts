import { useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ProjectArtifact } from "../../../api/types.ts";
import { wording } from "../../../config.ts";
import {
  approveDocument,
  packageZipUrl,
  readArtifact,
} from "../../../api/artifacts.ts";
import { humanFault, humanFaultWithCode } from "../../../lib/human-fault.ts";
import { keys } from "../../../queries/keys.ts";
import type { LoadedDeliverable } from "../documents/version-reading.ts";
import type { DeliverableState } from "./deliverable-block.tsx";
import { documentReadFailure } from "./document-read.ts";
import { useFiledVersions } from "./filed-versions.ts";
import {
  filedArtifact,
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

const MATERIAL_KIND = "material";

function materialMediaType(content: string): string {
  return content.startsWith("data:")
    ? content.slice(5, content.indexOf(";"))
    : "text/plain";
}

function deliverableMediaType(kind: string, content: string): string {
  if (kind === "approval_package") return "application/zip";
  if (kind === MATERIAL_KIND) return materialMediaType(content);
  return "text/markdown";
}

async function loadDeliverable(
  projectId: string,
  source: ProjectArtifact,
  signal?: AbortSignal,
): Promise<LoadedDeliverable> {
  const current = await readArtifact(
    projectId,
    source.artifactId,
    source.version,
    signal,
  );
  const isPackage =
    current.files === undefined && source.kind === "approval_package";
  const mediaType = deliverableMediaType(source.kind, current.content);
  const content = isPackage
    ? await packageZipUrl(projectId, source.version)
    : current.content;
  return {
    title: current.title,
    mediaType,
    content,
    filedAt: current.filedAt,
    ...(current.files === undefined ? {} : { files: current.files }),
    version: source.version,
    sha256: source.sha256,
    before: null,
    versions: Array.from({ length: source.version }, (_, at) => ({
      version: at + 1,
      title: current.title,
      mediaType,
    })),
  };
}

async function approvePaneDeliverable(params: {
  projectId: string;
  item: ProjectArtifact | undefined;
  version: number;
  closeProject: () => void;
  reload: () => Promise<void> | void;
  onChanged: () => void;
}) {
  const { projectId, item, version, closeProject, reload, onChanged } = params;
  if (item === undefined) return;
  try {
    await approveDocument(projectId, item.artifactId, version);
    await reload();
    closeProject();
    onChanged();
  } catch (cause) {
    toast.error(
      await humanFaultWithCode(cause, wording.documentApproval.failed),
    );
  }
}

type PaneDocumentsArgs = {
  projectId: string;
  artifacts: readonly ProjectArtifact[];
  /** What the coordinator is doing, which the pane follows to the document it names. */
  following: { working: boolean; liveText: string };
  reload: () => Promise<void> | void;
  onChanged: () => void;
  closeProject: () => void;
};

export function usePaneDocuments({
  projectId,
  artifacts: rawArtifacts,
  following,
  reload,
  onChanged,
  closeProject,
}: PaneDocumentsArgs) {
  const queryClient = useQueryClient();
  const artifacts = paneArtifacts(rawArtifacts);
  const shownDocuments = artifacts.map((item) => {
    const filed = filedArtifact(item);
    const cached = queryClient.getQueryData<LoadedDeliverable>(
      keys.artifactBody.of(
        projectId,
        filed.artifactId,
        filed.version,
        filed.sha256,
      ),
    );
    return shownDocument(
      item,
      cached === undefined ? undefined : { status: "ready", document: cached },
    );
  });
  const seen = useSeenVersions();
  const [documentChoice, setDocumentChoice] = useState<DocumentChoice | null>(
    null,
  );
  const filed = useFiledVersions({ projectId, documents: artifacts });
  const chooseDocument = (id: string) =>
    setDocumentChoice({ id, filedCount: filed.length });
  const approveRead = (id: string, version: number) =>
    approvePaneDeliverable({
      projectId,
      item: artifacts.find((entry) => entry.kind === id),
      version,
      closeProject,
      reload,
      onChanged,
    });
  const markDocumentSeen = (id: string) => {
    const item = artifacts.find((entry) => entry.kind === id);
    if (item !== undefined) markSeen(seen, item.artifactId, item.version);
  };
  const followId = followDeliverableId(
    artifacts.map((item) => ({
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
  const selected = artifacts.find((item) => item.kind === shownId) ?? null;
  const selectedFiled = selected === null ? null : filedArtifact(selected);

  const selectedBodyQuery = useQuery({
    queryKey:
      selectedFiled === null
        ? (["artifactBody", "none"] as const)
        : keys.artifactBody.of(
            projectId,
            selectedFiled.artifactId,
            selectedFiled.version,
            selectedFiled.sha256,
          ),
    enabled: selectedFiled !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn:
      selectedFiled === null
        ? skipToken
        : ({ signal }) => loadDeliverable(projectId, selectedFiled, signal),
  });

  const selectedState: DeliverableState | undefined =
    selected === null
      ? undefined
      : selectedBodyQuery.isPending || selectedBodyQuery.isFetching
        ? { status: "loading" }
        : selectedBodyQuery.isError
          ? { status: "error", ...documentReadFailure(selectedBodyQuery.error) }
          : { status: "ready", document: selectedBodyQuery.data };

  const retryDocument = async () => {
    try {
      await selectedBodyQuery.refetch();
    } catch (cause) {
      toast.error(humanFault(cause, wording.documentRetryFailed));
    }
  };

  return {
    artifacts,
    shownDocuments,
    seen,
    paneDeliverables: artifacts,
    paneDocuments: artifacts.map((item) => paneDocument(item, seen)),
    selected,
    selectedState,
    chooseDocument,
    retryDocument,
    approveRead,
    markDocumentSeen,
  };
}
