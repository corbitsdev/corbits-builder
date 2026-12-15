import { useEffect, useRef, useState } from "react";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { wording } from "../../../config.ts";
import { predecessorOf, type RetainedVersion } from "./document-versions.ts";

/** One version's text, when it was filed, and where its folder is served when it was filed as one. */
export type ReadVersion = {
  content: string;
  filedAt: string;
  files?: FilesAddress;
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

function cachedReadFor(
  cache: Readonly<Record<number, ReadVersion>>,
  document: LoadedDeliverable,
  version: number,
): ReadVersion | null {
  if (cache[version] !== undefined) return cache[version] ?? null;
  if (version === document.version) return document;
  if (document.before?.version === version) return document.before;
  return null;
}

function useVersionLoader(
  document: LoadedDeliverable,
  onReadVersion: ((version: number) => Promise<ReadVersion>) | undefined,
) {
  const [cache, setCache] = useState<Record<number, ReadVersion>>({});
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const readRef = useRef(onReadVersion);
  useEffect(() => {
    readRef.current = onReadVersion;
  }, [onReadVersion]);
  // Only the latest version asked for is used; a slower read of an earlier pick is dropped.
  const latestAsk = useRef(0);

  const readFor = (version: number) => cachedReadFor(cache, document, version);
  const textFor = (version: number) => readFor(version)?.content ?? null;

  const withVersion = async (version: number, apply: () => void) => {
    latestAsk.current += 1;
    const ask = latestAsk.current;
    setPendingVersion(version);
    setReadError(null);
    try {
      if (textFor(version) === null) {
        const read = readRef.current;
        if (read === undefined) throw new Error(wording.versions.unreadable);
        const loaded = await read(version);
        setCache((current) => ({ ...current, [version]: loaded }));
      }
      if (ask === latestAsk.current) apply();
    } catch (cause) {
      if (ask === latestAsk.current)
        setReadError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (ask === latestAsk.current) setPendingVersion(null);
    }
  };

  const cancelPending = () => {
    latestAsk.current += 1;
    setPendingVersion(null);
    setReadError(null);
  };

  return {
    readFor,
    textFor,
    pendingVersion,
    readError,
    withVersion,
    cancelPending,
  };
}

export function useVersionReading({
  document,
  changesOpen,
  onToggleChanges,
  onReadVersion,
  onViewVersion,
}: VersionReadingInput) {
  const [viewing, setViewing] = useState(document.version);
  const [baseline, setBaseline] = useState<number | null>(null);
  // Read after the await: the person may have opened or closed the comparison meanwhile.
  const changesRef = useRef(changesOpen);
  useEffect(() => {
    changesRef.current = changesOpen;
  }, [changesOpen]);

  const loader = useVersionLoader(document, onReadVersion);
  const predecessor = predecessorOf(
    document.versions,
    viewing,
    document.version,
    document.before?.version ?? null,
  );
  const compareWith = changesOpen ? (baseline ?? predecessor) : null;

  const selectVersion = (version: number) => {
    if (version === viewing) return;
    onViewVersion?.();
    if (loader.textFor(version) !== null) {
      loader.cancelPending();
      setViewing(version);
      return;
    }
    void loader.withVersion(version, () => setViewing(version));
  };

  const comparePrevious = () => {
    if (predecessor === null) return;
    void loader.withVersion(predecessor, () => {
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
    shown: loader.readFor(viewing),
    /** The version on show's text, and the text it is compared with once that is read. */
    afterText: loader.textFor(viewing),
    beforeText: compareWith === null ? null : loader.textFor(compareWith),
    /** The version the one on show is compared with, while the comparison is open. */
    compareWith,
    /** The version before the one on show, which a comparison starts from. */
    predecessor,
    /** A version being read, before it is shown or compared. */
    pendingVersion: loader.pendingVersion,
    readError: loader.readError,
    selectVersion,
    comparePrevious,
    stopComparing,
  };
}
