import fs from "node:fs/promises";
import path from "node:path";
import {
  adapterManifestDigest,
  type DestroySidecarRequest,
  type DestroySidecarResult,
  type EnsureSidecarRequest,
  type EnsureSidecarResult,
  type SidecarProvisioner,
  type SidecarProvisionerHost,
} from "@intx/hub-sessions";
import type { AdapterManifest, SidecarView } from "@intx/types";
import { createSerialQueue, settle } from "../lib/serial-queue.ts";
import { errorText } from "./error-text.ts";
import {
  CAPACITY_UNAVAILABLE,
  shortfall,
  type HostCapacity,
} from "./host-capacity.ts";
import type {
  LocalSidecarManifest,
  LocalSidecarManifestStore,
} from "./manifest-store.ts";

const DEFAULT_STOP_TIMEOUT_MS = 25_000;

/** The one local sidecar's SIDECAR_DATA_DIR under the provisioner's data root. */
export function localSidecarDataDir(dataRoot: string): string {
  return path.join(dataRoot, "sidecar");
}

/** How the process ended: its exit code, or the signal that killed it. */
export type LocalSidecarExit = {
  readonly code: number | null;
  readonly signal: string | null;
};

interface LocalSidecarProcess {
  readonly pid: number;
  readonly exited: Promise<LocalSidecarExit>;
  kill(signal: NodeJS.Signals): void;
}

export type SpawnLocalSidecar = (args: {
  readonly manifest: LocalSidecarManifest;
  readonly adapterManifest: AdapterManifest;
}) => LocalSidecarProcess;

type CreateLocalProcessSidecarProvisionerOpts = {
  readonly dataRoot: string;
  readonly spawnSidecar: SpawnLocalSidecar;
  /** Stops a sidecar still running at a recorded pid; resolves whether one was running there. */
  readonly stopStaleSidecar: (
    pid: number,
    timeoutMs: number,
  ) => Promise<boolean>;
  readonly manifests: LocalSidecarManifestStore;
  readonly capacity: HostCapacity;
  /** Operator config, so a respawned sidecar loads the hub's adapters, not the ones it first started with. */
  readonly adapterManifest: AdapterManifest;
  readonly stopTimeoutMs?: number;
  readonly log: (entry: Record<string, unknown>) => void;
};

export interface LocalProcessSidecarProvisioner {
  readonly provisioner: SidecarProvisioner;
  /** Brings the sidecar of the last hub run back, or drops its identity; call once, after the hub attached. */
  restore(): Promise<void>;
  shutdown(): Promise<void>;
}

type ManagedProcess = {
  readonly handle: LocalSidecarProcess;
  exited: boolean;
};

async function exits(handle: LocalSidecarProcess): Promise<true> {
  await handle.exited;
  return true;
}

async function exitedWithin(
  managed: ManagedProcess,
  timeoutMs: number,
): Promise<boolean> {
  if (managed.exited) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, timeoutMs, false);
  });
  try {
    return await Promise.race([exits(managed.handle), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

async function findSidecar(
  host: SidecarProvisionerHost,
  sidecarId: string,
): Promise<SidecarView | undefined> {
  const sidecars = await host.listSidecars();
  return sidecars.find((sidecar) => sidecar.sidecarId === sidecarId);
}

/** Whether Interchange still places work on the sidecar: listed, not retired, minted with `currentDigest`. */
function acceptsWork(
  view: SidecarView | undefined,
  currentDigest: string,
): view is SidecarView {
  return (
    view !== undefined &&
    !view.retired &&
    view.adapterManifestDigest === currentDigest
  );
}

/**
 * One sidecar process on the hub's machine hosts every allocation placed here. The first ensure starts it under the
 * identity the hub offered; every later ensure answers with that sidecar, which stock Interchange then deploys into
 * over the same connection, up to the active deployments the sidecar advertises in its hello. What is on the sidecar
 * is read from Interchange, which is the only record of it.
 */
export function createLocalProcessSidecarProvisioner({
  dataRoot,
  spawnSidecar,
  stopStaleSidecar,
  manifests,
  capacity,
  adapterManifest,
  stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS,
  log,
}: CreateLocalProcessSidecarProvisionerOpts): LocalProcessSidecarProvisioner {
  if (stopTimeoutMs <= 0) {
    throw new Error("Local sidecar stop timeout must be positive");
  }

  const dataDir = localSidecarDataDir(dataRoot);
  let manifest: LocalSidecarManifest | undefined;
  let running: ManagedProcess | undefined;
  const queue = createSerialQueue();
  let shutdownPromise: Promise<void> | undefined;
  let host: SidecarProvisionerHost | undefined;
  // The oldest generation an ensure may still place, per allocation. Kept in memory only: after a hub restart stock
  // cleans up before it provisions again, and every ensure it sends carries a newer generation.
  const fences = new Map<string, number>();
  // Ensure and destroy answer from the sidecar restore brings back, so they wait for it; a failed restore fails them
  // rather than letting an ensure start a second sidecar.
  const restored = Promise.withResolvers<void>();
  void settle(restored.promise);

  // Every operation runs alone, so the sidecar starts once and is never replaced under a placement.
  async function serialize<T>(run: () => Promise<T>): Promise<T> {
    if (shutdownPromise !== undefined) {
      throw new Error("Local sidecar provisioner is shutting down");
    }
    return queue.enqueue(run);
  }

  // One exit takes down every deployment the sidecar hosts, so each is logged.
  async function trackExit(
    managed: ManagedProcess,
    sidecarId: string,
  ): Promise<void> {
    try {
      const { code, signal } = await managed.handle.exited;
      let level = "error";
      if (shutdownPromise !== undefined) level = "info";
      log({
        level,
        msg: "local_sidecar_exited",
        sidecarId,
        pid: managed.handle.pid,
        code,
        signal,
      });
    } finally {
      managed.exited = true;
    }
  }

  // The recorded pid lets the next hub stop this process if this one dies without shutting it down.
  async function start(current: LocalSidecarManifest): Promise<ManagedProcess> {
    const handle = spawnSidecar({ manifest: current, adapterManifest });
    try {
      await manifests.writePid(handle.pid);
    } catch (error) {
      handle.kill("SIGKILL");
      throw error;
    }
    const managed: ManagedProcess = { handle, exited: false };
    void trackExit(managed, current.sidecarId);
    running = managed;
    return managed;
  }

  // Interchange refuses work on a sidecar it retired, no longer lists, or minted with an older adapter manifest, so
  // answering with one fails every placement. Reporting a sidecar it still lists as stopped, a retired one with work
  // left included, ends the reconnect window, and Interchange replaces that work now. The identity is forgotten only
  // once the report lands, so a failed report is retried. The next sidecar mints into the same data dir, so the runs'
  // workspaces and conversation state carry over.
  async function replaceIdentity(
    attached: SidecarProvisionerHost,
    sidecarId: string,
    view: SidecarView | undefined,
  ): Promise<void> {
    if (running !== undefined) await stopProcess(running);
    running = undefined;
    const reported = view !== undefined;
    if (reported)
      await attached.sidecarStopped(sidecarId, { endReconnectWindow: true });
    await forgetIdentity();
    manifest = undefined;
    log({ level: "info", msg: "local_sidecar_replaced", sidecarId, reported });
  }

  /** The running sidecar, started under `request`'s identity when none Interchange still accepts was minted. */
  async function sidecarFor(request: EnsureSidecarRequest): Promise<
    | {
        readonly kind: "running";
        readonly manifest: LocalSidecarManifest;
        readonly process: ManagedProcess;
        readonly minted: boolean;
      }
    | Extract<EnsureSidecarResult, { kind: "rejected" }>
  > {
    if (manifest !== undefined && host !== undefined) {
      const view = await findSidecar(host, manifest.sidecarId);
      if (!acceptsWork(view, await adapterManifestDigest(adapterManifest)))
        await replaceIdentity(host, manifest.sidecarId, view);
    }
    if (manifest !== undefined && running !== undefined && !running.exited) {
      return { kind: "running", manifest, process: running, minted: false };
    }
    const full = shortfall(await capacity.freeBytes());
    if (full !== undefined) {
      return {
        kind: "rejected",
        code: CAPACITY_UNAVAILABLE,
        message: full,
        retryable: true,
      };
    }
    request.signal?.throwIfAborted();
    const minted = manifest === undefined;
    const current = manifest ?? {
      sidecarId: request.sidecarId,
      token: request.token,
      hubWebSocketUrl: request.hubWebSocketUrl,
      dataDir,
    };
    try {
      let msg = "local_sidecar_respawned";
      if (minted) {
        await fs.mkdir(dataDir, { recursive: true });
        await manifests.write(current);
        manifest = current;
        msg = "local_sidecar_started";
      }
      const child = await start(current);
      log({
        level: "info",
        msg,
        sidecarId: current.sidecarId,
        pid: child.handle.pid,
      });
      return { kind: "running", manifest: current, process: child, minted };
    } catch (error) {
      // A rejected ensure retires the identity it was offered, so a sidecar minted from it must not outlive it.
      if (minted) {
        manifest = undefined;
        await manifests.remove();
      }
      return {
        kind: "rejected",
        code: "spawn_failed",
        message: errorText(error),
        retryable: true,
      };
    }
  }

  async function ensureAllocation(
    request: EnsureSidecarRequest,
  ): Promise<EnsureSidecarResult> {
    const fence = fences.get(request.allocationId);
    if (fence !== undefined && request.generation < fence) {
      return {
        kind: "rejected",
        code: "stale_generation",
        message: `Generation ${String(request.generation)} is older than ${String(fence)}`,
        retryable: false,
      };
    }
    fences.set(request.allocationId, request.generation);
    request.signal?.throwIfAborted();
    const sidecar = await sidecarFor(request);
    if (sidecar.kind === "rejected") return sidecar;
    try {
      request.signal?.throwIfAborted();
    } catch (error) {
      await abandonEnsure(sidecar);
      throw error;
    }
    return {
      kind: "accepted",
      externalRef: String(sidecar.process.handle.pid),
      ...(sidecar.manifest.sidecarId !== request.sidecarId && {
        sidecarId: sidecar.manifest.sidecarId,
      }),
    };
  }

  // Stock retires the identity of an ensure it stopped awaiting, so a sidecar minted under that identity is stopped
  // and forgotten; the next ensure mints another. The data dir stays: a sidecar minted after a replacement shares it
  // with the runs of the one it replaced. Stock sent the stopped sidecar no deployment, so it leaves no record behind.
  async function abandonEnsure(sidecar: {
    readonly process: ManagedProcess;
    readonly minted: boolean;
  }): Promise<void> {
    if (!sidecar.minted) return;
    await stopProcess(sidecar.process);
    running = undefined;
    manifest = undefined;
    await forgetIdentity();
  }

  // The sidecar outlives its deployments, so a copy on it is removed by the hub over its connection, and confirming
  // here would retire the identity under every other placement. Any other identity was only offered to an ensure
  // answered with the running sidecar, and stock sent that placement no deployment, or it belonged to a sidecar whose
  // deployment records went with it. Stock advances the generation before each ensure, so none it still waits for is
  // at or below a destroyed one.
  async function destroyAllocation(
    request: DestroySidecarRequest,
  ): Promise<DestroySidecarResult> {
    const fence = fences.get(request.allocationId);
    if (fence === undefined || fence <= request.generation)
      fences.set(request.allocationId, request.generation + 1);
    if (request.sidecarId === manifest?.sidecarId)
      return { kind: "destroyed", cleanup: "required" };
    return { kind: "destroyed", cleanup: "confirmed" };
  }

  // The records go first: a sidecar minted next scans them and would restart the workers of the forgotten one, and a
  // failure here leaves the manifest for the retry.
  async function forgetIdentity(): Promise<void> {
    await fs.rm(path.join(dataDir, "workflow-runs"), {
      recursive: true,
      force: true,
    });
    await manifests.remove();
    await manifests.removePid();
  }

  async function stopStale(): Promise<void> {
    const pid = await manifests.readPid();
    if (pid === null) return;
    if (await stopStaleSidecar(pid, stopTimeoutMs))
      log({ level: "warn", msg: "local_sidecar_stale_stopped", pid });
    await manifests.removePid();
  }

  async function restoreSidecar(): Promise<void> {
    await stopStale();
    const stored = await manifests.read();
    // A manifest that is missing or was unreadable names no sidecar, but its deployment records may still be there, and
    // the sidecar minted next would restart their workers.
    if (stored === null) {
      await forgetIdentity();
      return;
    }
    if (host === undefined)
      throw new Error("Local sidecar provisioner has not been attached");
    const view = await findSidecar(host, stored.sidecarId);
    if (!acceptsWork(view, await adapterManifestDigest(adapterManifest))) {
      await replaceIdentity(host, stored.sidecarId, view);
      return;
    }
    // The listing is a hint: work may have landed after the read, and cleanup the sidecar still owes counts too. Only
    // Interchange retiring the sidecar proves nothing is left for it to come back for.
    if (view.deployments.length === 0 && view.probes.length === 0) {
      const retirement = await host.retireIfIdle(stored.sidecarId);
      if (retirement.kind === "retired") {
        await forgetIdentity();
        await fs.rm(dataDir, { recursive: true, force: true });
        log({
          level: "info",
          msg: "local_sidecar_removed",
          sidecarId: stored.sidecarId,
        });
        return;
      }
    }
    // The data dir follows the hub's data root, not the manifest: a manifest written when the root was relative
    // points the sidecar, which runs from vendor/interchange, at a directory under it.
    let current = stored;
    if (stored.dataDir !== dataDir) {
      current = {
        sidecarId: stored.sidecarId,
        token: stored.token,
        hubWebSocketUrl: stored.hubWebSocketUrl,
        dataDir,
      };
      await manifests.write(current);
    }
    manifest = current;
    const child = await start(current);
    log({
      level: "info",
      msg: "local_sidecar_respawned",
      sidecarId: stored.sidecarId,
      pid: child.handle.pid,
      deployments: view.deployments.length,
      probes: view.probes.length,
    });
  }

  async function stopProcess(managed: ManagedProcess): Promise<void> {
    if (managed.exited) return;
    try {
      managed.handle.kill("SIGTERM");
    } catch (error) {
      if (!managed.exited) throw error;
    }
    if (await exitedWithin(managed, stopTimeoutMs)) return;
    managed.handle.kill("SIGKILL");
    if (!(await exitedWithin(managed, stopTimeoutMs))) {
      throw new Error(
        `Local sidecar process ${String(managed.handle.pid)} did not exit`,
      );
    }
  }

  // The manifest and data dir survive shutdown so the next hub boot can respawn the sidecar.
  async function stopAll(): Promise<void> {
    await queue.idle();
    if (running !== undefined) await stopProcess(running);
    running = undefined;
    await manifests.removePid();
  }

  const provisioner: SidecarProvisioner = {
    id: "local-process",
    apiVersion: 2,
    bindingFingerprint: "local-process:v1",
    capabilities: [{ capability: "runtime:posix", state: "available" }],
    attach(offered) {
      host = offered;
    },
    async ensure(request) {
      await restored.promise;
      return serialize(() => ensureAllocation(request));
    },
    async destroy(request) {
      await restored.promise;
      return serialize(() => destroyAllocation(request));
    },
  };

  async function restoreOnce(): Promise<void> {
    try {
      await serialize(restoreSidecar);
      restored.resolve();
    } catch (error) {
      restored.reject(error);
      throw error;
    }
  }

  return {
    provisioner,
    restore: restoreOnce,
    shutdown() {
      shutdownPromise ??= stopAll();
      return shutdownPromise;
    },
  };
}
