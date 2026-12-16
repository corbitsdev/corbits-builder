import { useMemo, useState } from "react";

export type FiledVersion = {
  readonly kind: string;
  readonly title: string;
  readonly version: number;
  readonly filedAt?: string | undefined;
};

const NO_FILED: readonly FiledVersion[] = [];

export function useFiledVersions(input: {
  readonly projectId: string;
  /** From the room's first read on; versions in that read are history, not news. */
  readonly documents: readonly FiledVersion[];
}): readonly FiledVersion[] {
  const { projectId, documents } = input;
  const [baseline] = useState(() => ({
    projectId,
    versions: new Map(documents.map((item) => [item.kind, item.version])),
  }));

  return useMemo(() => {
    if (baseline.projectId !== projectId) return NO_FILED;
    const fresh = documents.filter(
      (item) => item.version > (baseline.versions.get(item.kind) ?? 0),
    );
    if (fresh.length === 0) return NO_FILED;
    const sorted = [...fresh].sort((a, b) =>
      (a.filedAt ?? "").localeCompare(b.filedAt ?? ""),
    );
    const filed: FiledVersion[] = [];
    for (const item of sorted) {
      const base = baseline.versions.get(item.kind) ?? 0;
      for (let version = base + 1; version <= item.version; version += 1) {
        filed.push({ kind: item.kind, title: item.title, version });
      }
    }
    return filed;
  }, [baseline, projectId, documents]);
}
