import type { ProjectDocuments } from "@corbits-builder/plugin-ui/screen";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { use } from "react";
import { packageFromZip, type ApprovalPackageBundle } from "./bundle.ts";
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
  ProjectDocuments,
  Map<number, Promise<Packages>>
>();

/** Packages 1 to `to`, each read from its zip, since the package is a saved folder. */
export async function readPackages(
  packageZip: ProjectDocuments["packageZip"],
  to: number,
): Promise<Packages> {
  try {
    const parsed = await Promise.all(
      Array.from({ length: to }, async (_, index) => {
        const version = index + 1;
        return [
          version,
          await packageFromZip(await packageZip(version)),
        ] as const;
      }),
    );
    const bundles = new Map<number, ApprovalPackageBundle>();
    for (const [version, bundle] of parsed)
      if (bundle !== null) bundles.set(version, bundle);
    return { is: "read", bundles };
  } catch {
    return { is: "failed", fault: text.signOff.decksFailed };
  }
}

function cachedRead(
  documents: ProjectDocuments,
  to: number,
): Promise<Packages> {
  let byVersion = cache.get(documents);
  if (byVersion === undefined) {
    byVersion = new Map();
    cache.set(documents, byVersion);
  }
  let pending = byVersion.get(to);
  if (pending === undefined) {
    pending = readPackages((version) => documents.packageZip(version), to);
    byVersion.set(to, pending);
  }
  return pending;
}

/** Where one package version is served: read or failed. */
export type PackageFiles =
  | { is: "read"; files: FilesAddress }
  | { is: "failed"; fault: string };

const addresses = new WeakMap<
  ProjectDocuments,
  Map<number, Promise<PackageFiles>>
>();

async function readFiles(
  documents: ProjectDocuments,
  version: number,
): Promise<PackageFiles> {
  try {
    return { is: "read", files: await documents.files(PACKAGE_KIND, version) };
  } catch {
    return { is: "failed", fault: text.signOff.decksFailed };
  }
}

/** Where a package version's folder is served, whose index.html is the deck the presenter made. */
export function usePackageFiles(
  documents: ProjectDocuments,
  version: number,
): PackageFiles {
  let byVersion = addresses.get(documents);
  if (byVersion === undefined) {
    byVersion = new Map();
    addresses.set(documents, byVersion);
  }
  let pending = byVersion.get(version);
  if (pending === undefined) {
    pending = readFiles(documents, version);
    byVersion.set(version, pending);
  }
  return use(pending);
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
  return use(cachedRead(documents, to));
}
