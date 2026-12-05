import type { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import { use } from "react";
import { parseApprovalPackage } from "./bundle.ts";
import type { Round } from "./rounds.ts";
import { text } from "./text.ts";

export const PACKAGE_KIND = "approval_package";

/** What the host supplies the sign-off screen, by the names its manifest lists under host. */
export type Resources = {
  documents: ProjectDocuments;
};

/** Every filed package version: read or failed. */
export type Packages =
  | { is: "read"; bundles: ReadonlyMap<number, ApprovalPackageBundle> }
  | { is: "failed"; fault: string };

const NO_BUNDLES: ReadonlyMap<number, ApprovalPackageBundle> = new Map();
const cache = new WeakMap<
  ProjectDocuments["read"],
  Map<number, Promise<Packages>>
>();

async function readPackages(
  read: ProjectDocuments["read"],
  to: number,
): Promise<Packages> {
  try {
    const parsed = await Promise.all(
      Array.from({ length: to }, async (_, index) => {
        const version = index + 1;
        return [
          version,
          parseApprovalPackage(await read(PACKAGE_KIND, version)),
        ] as const;
      }),
    );
    const bundles = new Map<number, ApprovalPackageBundle>();
    for (const [version, bundle] of parsed)
      if (bundle !== null) bundles.set(version, bundle);
    return { is: "read", bundles };
  } catch (cause) {
    console.error("The approval packages could not be read.", cause);
    return { is: "failed", fault: text.signOff.decksFailed };
  }
}

function cachedRead(
  read: ProjectDocuments["read"],
  to: number,
): Promise<Packages> {
  let byVersion = cache.get(read);
  if (byVersion === undefined) {
    byVersion = new Map();
    cache.set(read, byVersion);
  }
  let pending = byVersion.get(to);
  if (pending === undefined) {
    pending = readPackages(read, to);
    byVersion.set(to, pending);
  }
  return pending;
}

/**
 * Reads every filed package version, since a reviewer's tailored deck can be filed before or after
 * the round's own, and suspends while reading when a newer version is filed.
 */
export function usePackages(
  documents: ProjectDocuments,
  round?: Round,
): Packages {
  const filed = documents.list.find((item) => item.kind === PACKAGE_KIND);
  const to = Math.max(round?.packageVersion ?? 0, filed?.version ?? 0);
  if (to === 0) return { is: "read", bundles: NO_BUNDLES };
  return use(cachedRead(documents.read, to));
}
