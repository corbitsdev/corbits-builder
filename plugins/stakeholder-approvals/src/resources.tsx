import type {
  ApprovalRound,
  ApprovalRoundList,
} from "@corbits-builder/schemas/approval-round";
import type { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import {
  ReviewFault,
  type ProjectDocuments,
  type Reviews,
} from "@corbits-builder/plugin-ui/screen";
import { useEffect, useRef, useState } from "react";
import { parseApprovalPackage } from "./bundle.ts";
import { text } from "./text.ts";

export const PACKAGE_KIND = "approval_package";

/** What the host supplies the review screens, by the names their manifest lists under host. */
export type Resources = {
  documents: ProjectDocuments;
  reviews: Reviews;
};

/** Every filed package version: being read, read, or failed. */
export type Packages =
  | { is: "reading" }
  | { is: "read"; bundles: ReadonlyMap<number, ApprovalPackageBundle> }
  | { is: "failed"; fault: string };

/** The project's rounds as the hub reads them: being read, read, or failed. */
export type Listed =
  | { is: "reading" }
  | { is: "read"; listed: ApprovalRoundList }
  | { is: "failed"; fault: string };

/**
 * Reads the project's rounds and the workspace's saved reviewers, and reads them again each time the
 * host hands over new reviews, which it does whenever the project changes.
 */
export function useListed(reviews: Reviews): Listed {
  const [read, setRead] = useState<Listed>({ is: "reading" });
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      try {
        const listed = await reviews.list(abort.signal);
        if (!abort.signal.aborted) setRead({ is: "read", listed });
      } catch (cause) {
        if (abort.signal.aborted) return;
        let fault: string = text.round.readFailed;
        if (cause instanceof ReviewFault) fault = cause.message;
        else console.error("The review rounds could not be read.", cause);
        setRead({ is: "failed", fault });
      }
    };
    void load();
    return () => abort.abort();
  }, [reviews]);
  return read;
}

async function readPackages(
  read: ProjectDocuments["read"],
  to: number,
  signal: AbortSignal,
): Promise<ReadonlyMap<number, ApprovalPackageBundle>> {
  const versions: number[] = [];
  for (let version = 1; version <= to; version++) versions.push(version);
  const parsed = await Promise.all(
    versions.map(async (version) => {
      const content = await read(PACKAGE_KIND, version, signal);
      return { version, bundle: parseApprovalPackage(content) };
    }),
  );
  const bundles = new Map<number, ApprovalPackageBundle>();
  for (const { version, bundle } of parsed)
    if (bundle !== null) bundles.set(version, bundle);
  return bundles;
}

const NO_BUNDLES: ReadonlyMap<number, ApprovalPackageBundle> = new Map();

function packageCeiling(
  documents: ProjectDocuments,
  round: ApprovalRound | undefined,
): number {
  let to = 0;
  if (round !== undefined) to = round.packageVersion;
  const filed = documents.list.find((item) => item.kind === PACKAGE_KIND);
  if (filed !== undefined) to = Math.max(to, filed.version);
  return to;
}

/**
 * Reads every filed package version, since a reviewer's tailored deck can be filed before or after
 * the round's own, and reads them again when a newer version is filed.
 */
export function usePackages(
  documents: ProjectDocuments,
  round?: ApprovalRound,
): Packages {
  const to = packageCeiling(documents, round);
  const [state, setState] = useState<{ to: number; packages: Packages }>({
    to: 0,
    packages: { is: "read", bundles: NO_BUNDLES },
  });
  // The host hands over a new documents object each render; only the versions decide a read.
  const read = useRef(documents.read);
  read.current = documents.read;
  useEffect(() => {
    if (to === 0) return;
    const abort = new AbortController();
    const load = async () => {
      try {
        const bundles = await readPackages(read.current, to, abort.signal);
        if (!abort.signal.aborted)
          setState({ to, packages: { is: "read", bundles } });
      } catch (cause) {
        if (abort.signal.aborted) return;
        console.error("The approval packages could not be read.", cause);
        setState({
          to,
          packages: { is: "failed", fault: text.signOff.decksFailed },
        });
      }
    };
    void load();
    return () => abort.abort();
  }, [to]);
  if (to === 0) return { is: "read", bundles: NO_BUNDLES };
  if (state.to !== to) return { is: "reading" };
  return state.packages;
}
