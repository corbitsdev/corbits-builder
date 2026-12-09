// A sidecar on another machine holds its own copy of this checkout, often at another path and on
// another operating system. The hub names files by its own paths, so what it hands such a sidecar
// is moved onto the sidecar's copy first.
import { fileURLToPath, pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import type { DB } from "@intx/db";
import { sidecarAllocation } from "@intx/db/schema";
import type { RunCredentialsLoader } from "@intx/hub-sessions";
import type { AdapterManifest } from "@intx/types";
import type { BuildPackageLayout } from "../builds/posix-sandbox.ts";

const FILE_URL = "file://";

/** Where the hub runs this checkout from, and where a provisioner's sidecars hold their copy. */
export type SidecarRoot = { readonly hub: string; readonly sidecar: string };

/** The provisioner that placed a run's own sidecar, once its allocation exists. */
export async function placedProvisioner(
  db: DB["db"],
  runId: string,
): Promise<string | undefined> {
  const [placed] = await db
    .select({ provisionerId: sidecarAllocation.provisionerId })
    .from(sidecarAllocation)
    .where(eq(sidecarAllocation.anchorRunId, runId))
    .limit(1);
  return placed?.provisionerId;
}

/**
 * A run's hub credential pins the origin its sidecar calls the hub at, and its app repository is
 * cloned from that origin, so a provisioner whose sidecars reach the hub elsewhere gets its own.
 */
export function credentialsByPlacement(
  db: DB["db"],
  fallback: RunCredentialsLoader,
  byProvisioner: ReadonlyMap<string, RunCredentialsLoader>,
): RunCredentialsLoader {
  return async (runId) => {
    const provisioner = await placedProvisioner(db, runId);
    if (provisioner === undefined) return fallback(runId);
    const loader = byProvisioner.get(provisioner);
    if (loader === undefined) return fallback(runId);
    return loader(runId);
  };
}

export function moveToSidecar(path: string, root: SidecarRoot): string {
  if (path !== root.hub && !path.startsWith(`${root.hub}/`)) return path;
  return root.sidecar + path.slice(root.hub.length);
}

export function layoutForSidecar(
  layout: BuildPackageLayout,
  root: SidecarRoot,
): BuildPackageLayout {
  return {
    ...layout,
    assetDirectory: moveToSidecar(layout.assetDirectory, root),
    browserCli: moveToSidecar(layout.browserCli, root),
    childPath: moveToSidecar(layout.childPath, root),
    ripgrepPath: moveToSidecar(layout.ripgrepPath, root),
    dependencyRoots: layout.dependencyRoots.map((path) =>
      moveToSidecar(path, root),
    ),
  };
}

export function manifestForSidecar(
  manifest: AdapterManifest,
  root: SidecarRoot,
): AdapterManifest {
  return manifest.map((entry) => {
    if (!entry.specifier.startsWith(FILE_URL)) return entry;
    const moved = moveToSidecar(fileURLToPath(entry.specifier), root);
    return { ...entry, specifier: pathToFileURL(moved).href };
  });
}
