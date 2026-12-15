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

/** Every filed package version: successful bundles and per-version failures kept separately. */
export type Packages = {
  bundles: ReadonlyMap<number, ApprovalPackageBundle>;
  failures: ReadonlyMap<number, string>;
};

type VersionResult =
  | { is: "read"; bundle: ApprovalPackageBundle }
  | { is: "failed"; fault: string };

const NO_BUNDLES: ReadonlyMap<number, ApprovalPackageBundle> = new Map();
const NO_FAILURES: ReadonlyMap<number, string> = new Map();
const EMPTY_PACKAGES: Packages = {
  bundles: NO_BUNDLES,
  failures: NO_FAILURES,
};

const versionCache = new WeakMap<
  ProjectDocuments["packageZip"],
  Map<number, Promise<VersionResult>>
>();

const batchCache = new WeakMap<
  ProjectDocuments["packageZip"],
  Map<number, Promise<Packages>>
>();

const failedVersions = new WeakMap<
  ProjectDocuments["packageZip"],
  Set<number>
>();

function markFailed(
  packageZip: ProjectDocuments["packageZip"],
  version: number,
): void {
  let failed = failedVersions.get(packageZip);
  if (failed === undefined) {
    failed = new Set();
    failedVersions.set(packageZip, failed);
  }
  failed.add(version);
}

/**
 * Evicts a cached failure for `version` (and any batch covering it) so an
 * explicit user Retry can re-fetch without auto-looping on permanent 422s.
 */
export function clearFailedPackage(
  packageZip: ProjectDocuments["packageZip"],
  version: number,
): void {
  const failed = failedVersions.get(packageZip);
  if (failed === undefined || !failed.has(version)) return;
  failed.delete(version);
  versionCache.get(packageZip)?.delete(version);
  const batches = batchCache.get(packageZip);
  if (batches === undefined) return;
  for (const to of batches.keys()) {
    if (to >= version) batches.delete(to);
  }
}

async function readOnePackage(
  packageZip: ProjectDocuments["packageZip"],
  version: number,
): Promise<VersionResult> {
  try {
    const bundle = await packageFromZip(await packageZip(version));
    if (bundle === null) {
      markFailed(packageZip, version);
      return { is: "failed", fault: text.signOff.decksFailed };
    }
    failedVersions.get(packageZip)?.delete(version);
    return { is: "read", bundle };
  } catch {
    markFailed(packageZip, version);
    return { is: "failed", fault: text.signOff.decksFailed };
  }
}

function cachedVersion(
  packageZip: ProjectDocuments["packageZip"],
  version: number,
): Promise<VersionResult> {
  let byVersion = versionCache.get(packageZip);
  if (byVersion === undefined) {
    byVersion = new Map();
    versionCache.set(packageZip, byVersion);
  }
  let pending = byVersion.get(version);
  if (pending === undefined) {
    pending = readOnePackage(packageZip, version);
    byVersion.set(version, pending);
  }
  return pending;
}

/** Packages 1 to `to`, each settled independently so one failed version never discards others. */
export async function readPackages(
  packageZip: ProjectDocuments["packageZip"],
  to: number,
): Promise<Packages> {
  if (to <= 0) return EMPTY_PACKAGES;
  const settled = await Promise.all(
    Array.from({ length: to }, async (_, index) => {
      const version = index + 1;
      return [version, await cachedVersion(packageZip, version)] as const;
    }),
  );
  const bundles = new Map<number, ApprovalPackageBundle>();
  const failures = new Map<number, string>();
  for (const [version, result] of settled) {
    if (result.is === "read") bundles.set(version, result.bundle);
    else failures.set(version, result.fault);
  }
  return { bundles, failures };
}

function cachedRead(
  packageZip: ProjectDocuments["packageZip"],
  to: number,
): Promise<Packages> {
  let byVersion = batchCache.get(packageZip);
  if (byVersion === undefined) {
    byVersion = new Map();
    batchCache.set(packageZip, byVersion);
  }
  let pending = byVersion.get(to);
  if (pending === undefined) {
    pending = readPackages(packageZip, to);
    byVersion.set(to, pending);
  }
  return pending;
}

/** Where one package version is served: read or failed. */
export type PackageFiles =
  | { is: "read"; files: FilesAddress }
  | { is: "failed"; fault: string };

const addresses = new WeakMap<
  ProjectDocuments["files"],
  Map<number, Promise<PackageFiles>>
>();

async function readFiles(
  files: ProjectDocuments["files"],
  version: number,
): Promise<PackageFiles> {
  try {
    return { is: "read", files: await files(PACKAGE_KIND, version) };
  } catch {
    return { is: "failed", fault: text.signOff.decksFailed };
  }
}

/** Where a package version's folder is served, whose index.html is the deck the presenter made. */
export function usePackageFiles(
  documents: ProjectDocuments,
  version: number,
): PackageFiles {
  const loader = documents.files;
  let byVersion = addresses.get(loader);
  if (byVersion === undefined) {
    byVersion = new Map();
    addresses.set(loader, byVersion);
  }
  let pending = byVersion.get(version);
  if (pending === undefined) {
    pending = readFiles(loader, version);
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
  if (to === 0) return EMPTY_PACKAGES;
  return use(cachedRead(documents.packageZip, to));
}
