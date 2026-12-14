import { useQueries } from "@tanstack/react-query";
import type { ProjectArtifact } from "../../client/index.ts";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { useState } from "react";
import { listProjectArtifacts } from "../../api/artifacts.ts";
import { keys } from "../../queries/keys.ts";

const COVER_STALE_MS = 5 * 60_000;

/** The mockup a tile shows: the design the person chose, else the first concept filed, else none. */
export function coverArtifact(
  artifacts: readonly ProjectArtifact[],
): ProjectArtifact | null {
  const chosen = artifacts.find((item) => item.kind === "design");
  if (chosen !== undefined) return chosen;
  const concept = artifacts.find((item) => item.kind === "design_option");
  return concept ?? null;
}

async function readCoverPage(projectId: string): Promise<FilesAddress | null> {
  const { artifacts } = await listProjectArtifacts(projectId);
  return coverArtifact(artifacts)?.files ?? null;
}

/**
 * The cover page of each project, in the order given: null until its tile has come near the
 * screen and its files are listed, and for a project with none. `wanted` is false where the tiles
 * show their pattern only, and then nothing is read.
 */
export function useCoverPages(
  projectIds: readonly string[],
  wanted: boolean,
): { pages: (FilesAddress | null)[]; onNear: (projectId: string) => void } {
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const covers = useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: keys.projectCover.of(projectId),
      queryFn: () => readCoverPage(projectId),
      enabled: wanted && near.has(projectId),
      staleTime: COVER_STALE_MS,
      retry: false,
      refetchOnWindowFocus: false,
    })),
  });
  return {
    pages: covers.map((cover) =>
      wanted && cover.data !== undefined ? cover.data : null,
    ),
    onNear: (projectId) =>
      setNear((current) => new Set(current).add(projectId)),
  };
}
