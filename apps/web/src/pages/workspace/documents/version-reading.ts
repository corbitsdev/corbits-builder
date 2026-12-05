/**
 * Which retained version of a document is read, and the reads behind it. Choosing a version reads
 * it once and keeps it; comparing reads the one before. Every document in the reading pane reads
 * its versions through this, whatever it is drawn as.
 */
import { useEffect, useRef, useState } from "react";
import type { ApproachesMeta } from "@corbits-builder/schemas/approaches";
import { wording } from "../../../config.ts";
import { predecessorOf, type RetainedVersion } from "./document-versions.ts";

/** One version's text, when it was filed and, on an approaches document that filed them, its approaches. */
export type ReadVersion = {
  content: string;
  filedAt: string;
  approaches?: ApproachesMeta;
};

export type LoadedDeliverable = ReadVersion & {
  title: string;
  mediaType: string;
  version: number;
  sha256: string;
  before: (ReadVersion & { version: number }) | null;
  historyError?: string;
  versions: readonly RetainedVersion[];
};

export type VersionReadingInput = {
  /** The room's read of the document: its newest version, the one before and the versions kept. */
  document: LoadedDeliverable;
  /** The comparison with an earlier version is open; the pane keeps this per document. */
  changesOpen: boolean;
  onToggleChanges: () => void;
  onReadVersion?: ((version: number) => Promise<ReadVersion>) | undefined;
  /** The person chose a version to read, which holds this document in the pane. */
  onViewVersion?: (() => void) | undefined;
};

export function useVersionReading({
  document,
  changesOpen,
  onToggleChanges,
  onReadVersion,
  onViewVersion,
}: VersionReadingInput) {
  const [viewing, setViewing] = useState(document.version);
  const [cache, setCache] = useState<Record<number, ReadVersion>>({});
  const [baseline, setBaseline] = useState<number | null>(null);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const readRef = useRef(onReadVersion);
  // Read after the await: the person may have opened or closed the comparison meanwhile.
  const changesRef = useRef(changesOpen);
  useEffect(() => {
    readRef.current = onReadVersion;
    changesRef.current = changesOpen;
  }, [onReadVersion, changesOpen]);
  // Only the latest version asked for is used; a slower read of an earlier pick is dropped.
  const latestAsk = useRef(0);

  const readFor = (version: number): ReadVersion | null => {
    if (cache[version] !== undefined) return cache[version] ?? null;
    if (version === document.version) return document;
    if (document.before?.version === version) return document.before;
    return null;
  };
  const textFor = (version: number): string | null =>
    readFor(version)?.content ?? null;

  const predecessor = predecessorOf(
    document.versions,
    viewing,
    document.version,
    document.before?.version ?? null,
  );
  const compareWith = changesOpen ? (baseline ?? predecessor) : null;

  const fetchVersion = async (version: number): Promise<string> => {
    const known = textFor(version);
    if (known !== null) return known;
    const read = readRef.current;
    if (read === undefined) throw new Error(wording.versions.unreadable);
    const loaded = await read(version);
    setCache((current) => ({ ...current, [version]: loaded }));
    return loaded.content;
  };

  // Reads a version the room has not loaded, then acts on it; a failed read is the document's error line.
  const withVersion = async (version: number, apply: () => void) => {
    latestAsk.current += 1;
    const ask = latestAsk.current;
    setPendingVersion(version);
    setReadError(null);
    try {
      await fetchVersion(version);
      if (ask === latestAsk.current) apply();
    } catch (cause) {
      if (ask === latestAsk.current)
        setReadError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (ask === latestAsk.current) setPendingVersion(null);
    }
  };

  const selectVersion = (version: number) => {
    if (version === viewing) return;
    onViewVersion?.();
    setReadError(null);
    if (textFor(version) !== null) {
      latestAsk.current += 1;
      setPendingVersion(null);
      setViewing(version);
      return;
    }
    void withVersion(version, () => setViewing(version));
  };

  const comparePrevious = () => {
    if (predecessor === null) return;
    void withVersion(predecessor, () => {
      setBaseline(predecessor);
      if (!changesRef.current) onToggleChanges();
    });
  };

  const stopComparing = () => {
    setBaseline(null);
    if (changesOpen) onToggleChanges();
  };

  return {
    /** The version on show. */
    viewing,
    /** The version on show, read, or null while it is not. */
    shown: readFor(viewing),
    /** The version on show's text, and the text it is compared with once that is read. */
    afterText: textFor(viewing),
    beforeText: compareWith === null ? null : textFor(compareWith),
    /** The version the one on show is compared with, while the comparison is open. */
    compareWith,
    /** The version before the one on show, which a comparison starts from. */
    predecessor,
    /** A version being read, before it is shown or compared. */
    pendingVersion,
    readError,
    selectVersion,
    comparePrevious,
    stopComparing,
  };
}
