/**
 * Document versions filed while the room is open, read from the artifact list
 * the room already polls, never from the model's prose. The newest one is
 * what the reading pane follows.
 */
import { useEffect, useRef, useState } from "react";

export type FiledVersion = {
  readonly kind: string;
  readonly title: string;
  readonly version: number;
};

const NO_FILED: readonly FiledVersion[] = [];

export function useFiledVersions(input: {
  readonly projectId: string;
  /** From the room's first read on; versions in that read are history, not news. */
  readonly documents: readonly FiledVersion[];
}): readonly FiledVersion[] {
  const { projectId, documents } = input;
  const seen = useRef<{
    projectId: string;
    versions: Map<string, number>;
  } | null>(null);
  const [filedState, setFiledState] = useState<{
    projectId: string;
    items: readonly FiledVersion[];
  }>(() => ({ projectId, items: NO_FILED }));

  useEffect(() => {
    const known =
      seen.current?.projectId === projectId ? seen.current.versions : null;
    seen.current = {
      projectId,
      versions: new Map(documents.map((item) => [item.kind, item.version])),
    };
    if (known === null) return;
    const fresh = documents
      .filter((item) => item.version > (known.get(item.kind) ?? 0))
      .map(({ kind, title, version }) => ({ kind, title, version }));
    if (fresh.length > 0)
      setFiledState((current) => {
        let items = fresh;
        if (current.projectId === projectId) {
          items = [...current.items, ...fresh];
        }
        return { projectId, items };
      });
  }, [projectId, documents]);

  if (filedState.projectId === projectId) return filedState.items;
  return NO_FILED;
}
