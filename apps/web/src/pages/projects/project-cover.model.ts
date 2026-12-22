import { useQueries } from "@tanstack/react-query";
import { MATERIAL_KIND } from "@corbits-builder/schemas/artifact";
import { exportSection } from "@corbits-builder/schemas/project";
import type { ProjectArtifact } from "../../api/types.ts";
import type { ProjectCover } from "./project-cover.types.ts";
import { useState } from "react";
import { projectArtifactsQuery } from "../../queries/project-artifacts.ts";

const COVER_STALE_MS = 5 * 60_000;

/** The design the person chose, else the first concept filed, of those with a page to show. */
function mockupFiles(artifacts: readonly ProjectArtifact[]) {
  const filesOf = (kind: string) =>
    artifacts.find((item) => item.kind === kind && item.files !== undefined)
      ?.files;
  return filesOf("design") ?? filesOf("design_option");
}

const isDocument = ({ kind }: ProjectArtifact) =>
  kind !== MATERIAL_KIND && exportSection(kind) === "planning";

/** What a project's cover shows of what it holds: its mockup, else its newest document's title. */
export function coverOf(artifacts: readonly ProjectArtifact[]): ProjectCover {
  const files = mockupFiles(artifacts);
  if (files !== undefined) return { kind: "mockup", files };
  const [newest] = artifacts
    .filter(isDocument)
    .toSorted((a, b) => b.filedAt.localeCompare(a.filedAt));
  return newest === undefined
    ? { kind: "nothing" }
    : { kind: "document", title: newest.title };
}

/** A project's cover, read from the list of artifacts its room reads, so both change together. */
export const projectCoverQuery = (projectId: string) => ({
  ...projectArtifactsQuery(projectId),
  select: ({ artifacts }: { artifacts: readonly ProjectArtifact[] }) =>
    coverOf(artifacts),
});

/**
 * The cover of each project, in the order given: still reading until its tile has come near the
 * screen and what it holds is listed. `wanted` is false where the tiles are too small for a page,
 * and then nothing is read.
 */
export function useProjectCovers(
  projectIds: readonly string[],
  wanted: boolean,
): { covers: ProjectCover[]; onNear: (projectId: string) => void } {
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const reads = useQueries({
    queries: projectIds.map((projectId) => ({
      ...projectCoverQuery(projectId),
      enabled: wanted && near.has(projectId),
      staleTime: COVER_STALE_MS,
      refetchOnWindowFocus: false,
    })),
  });
  return {
    covers: reads.map((read): ProjectCover => {
      if (!wanted) return { kind: "nothing" };
      // A tile whose read failed settles rather than waiting for good.
      return read.data ?? { kind: read.isError ? "nothing" : "reading" };
    }),
    onNear: (projectId) =>
      setNear((current) => new Set(current).add(projectId)),
  };
}
