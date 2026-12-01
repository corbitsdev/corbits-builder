import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEnvKeyCredentialCipher } from "@intx/crypto";
import {
  adapterManifestDigest,
  type DestroySidecarRequest,
  type EnsureSidecarRequest,
} from "@intx/hub-sessions";
import type {
  RetireIdleSidecarResult,
  SidecarDeploymentView,
  SidecarView,
} from "@intx/types";
import {
  createLocalProcessSidecarProvisioner,
  localSidecarDataDir,
  type LocalSidecarExit,
} from "./local-provisioner.ts";
import { createLocalSidecarManifestStore } from "./manifest-store.ts";

const HUB_WS_URL = "ws://127.0.0.1:1/";
const FIRST_PID = 100;

const dataRoots: string[] = [];

afterEach(async () => {
  for (const dataRoot of dataRoots.splice(0))
    await fs.rm(dataRoot, { recursive: true, force: true });
});

/** What Interchange records and answers, which a test changes to stand for a retirement between calls. */
type Interchange = {
  sidecars: SidecarView[];
  retirement: RetireIdleSidecarResult;
  reportFails: boolean;
};

function interchangeListing(sidecars: SidecarView[]): Interchange {
  return { sidecars, retirement: { kind: "in_use" }, reportFails: false };
}

const deployment: SidecarDeploymentView = {
  allocationId: "allocation-hosted",
  generation: 1,
  tenantId: "tenant",
  anchorRunId: "run",
  definitionId: "definition",
  status: "allocated",
  runStatus: "running",
  cleanupConfirmed: false,
};

async function listed(
  sidecarId: string,
  deployments: SidecarDeploymentView[],
): Promise<SidecarView> {
  return {
    sidecarId,
    retired: false,
    adapterManifestDigest: await adapterManifestDigest([]),
    deployments,
    probes: [],
  };
}

function placement(
  sidecarId: string,
  signal: AbortSignal = new AbortController().signal,
): EnsureSidecarRequest {
  return {
    signal,
    allocationId: `allocation-${sidecarId}`,
    generation: 1,
    tenantId: "tenant",
    anchorRunId: "run",
    sidecarId,
    token: `token-${sidecarId}`,
    hubWebSocketUrl: HUB_WS_URL,
  };
}

function release(sidecarId: string, generation = 1): DestroySidecarRequest {
  return { allocationId: "allocation", generation, sidecarId };
}

/** One allocation placed again at `generation`, under the identity Interchange minted for that generation. */
function placementAt(generation: number): EnsureSidecarRequest {
  const sidecarId = `generation-${String(generation)}`;
  return {
    signal: new AbortController().signal,
    allocationId: "allocation",
    generation,
    tenantId: "tenant",
    anchorRunId: "run",
    sidecarId,
    token: `token-${sidecarId}`,
    hubWebSocketUrl: HUB_WS_URL,
  };
}

async function createDataRoot(): Promise<string> {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "local-sidecar-"));
  dataRoots.push(dataRoot);
  return dataRoot;
}

function createManifests(dataRoot: string) {
  return createLocalSidecarManifestStore({
    dataRoot,
    cipher: createEnvKeyCredentialCipher(new Uint8Array(32)),
    log: () => undefined,
  });
}

/** A data root as the last hub run left it: the sidecar's manifest and a run's workspace file. */
async function createDataRootWithSidecar(sidecarId: string): Promise<string> {
  const dataRoot = await createDataRoot();
  const dataDir = localSidecarDataDir(dataRoot);
  await createManifests(dataRoot).write({
    sidecarId,
    token: `token-${sidecarId}`,
    hubWebSocketUrl: HUB_WS_URL,
    dataDir,
  });
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(path.join(dataDir, "workspace"), "kept");
  return dataRoot;
}

/** An attached provisioner, with every process start and stop and every call to Interchange in `events`, in order. */
function startHub(
  dataRoot: string,
  interchange: Interchange,
  onSpawn: () => void = () => undefined,
) {
  const events: unknown[][] = [];
  const manifests = createManifests(dataRoot);
  let nextPid = FIRST_PID;
  const local = createLocalProcessSidecarProvisioner({
    dataRoot,
    spawnSidecar({ manifest }) {
      const exit = Promise.withResolvers<LocalSidecarExit>();
      events.push(["spawn", manifest.sidecarId]);
      onSpawn();
      const pid = nextPid;
      nextPid += 1;
      return {
        pid,
        exited: exit.promise,
        kill(signal) {
          events.push(["kill", manifest.sidecarId]);
          exit.resolve({ code: null, signal });
        },
      };
    },
    stopStaleSidecar: async () => false,
    manifests,
    capacity: { freeBytes: async () => undefined },
    adapterManifest: [],
    log: () => undefined,
  });
  local.provisioner.attach?.({
    listSidecars: async () => interchange.sidecars,
    async retireIfIdle(sidecarId) {
      events.push(["retireIfIdle", sidecarId]);
      return interchange.retirement;
    },
    async sidecarStopped(sidecarId, options) {
      events.push(["sidecarStopped", sidecarId, options]);
      if (interchange.reportFails) throw new Error("transient");
      return { kind: "retired" };
    },
  });
  return { local, manifests, events };
}

async function workspaceKept(dataRoot: string): Promise<boolean> {
  return fs.exists(path.join(localSidecarDataDir(dataRoot), "workspace"));
}

test("boot replaces a sidecar Interchange no longer lists instead of respawning it, and keeps the runs' data", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const { local, manifests, events } = startHub(
    dataRoot,
    interchangeListing([]),
  );

  await local.restore();
  expect(events).toEqual([]);
  expect(await manifests.read()).toBeNull();

  expect(await local.provisioner.ensure(placement("fresh"))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID),
  });
  expect(events).toEqual([["spawn", "fresh"]]);
  expect(await workspaceKept(dataRoot)).toBe(true);
});

test("boot removes a replaced sidecar's deployment records before another sidecar can restore them, and keeps the rest", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const runs = path.join(localSidecarDataDir(dataRoot), "workflow-runs");
  await fs.mkdir(path.join(runs, "run"), { recursive: true });
  await fs.writeFile(path.join(runs, "run", "deployment.json"), "{}");
  const { local } = startHub(dataRoot, interchangeListing([]));

  await local.restore();

  expect(await fs.exists(runs)).toBe(false);
  expect(await workspaceKept(dataRoot)).toBe(true);
});

test("boot without a readable manifest removes the deployment records left behind, and keeps the rest", async () => {
  const missing = await createDataRootWithSidecar("old");
  await createManifests(missing).remove();
  const unreadable = await createDataRootWithSidecar("old");
  await fs.writeFile(path.join(unreadable, "sidecar.json"), "not a manifest");

  for (const dataRoot of [missing, unreadable]) {
    const runs = path.join(localSidecarDataDir(dataRoot), "workflow-runs");
    await fs.mkdir(path.join(runs, "run"), { recursive: true });
    await fs.writeFile(path.join(runs, "run", "deployment.json"), "{}");
    const { local, events } = startHub(dataRoot, interchangeListing([]));

    await local.restore();

    expect(events).toEqual([]);
    expect(await fs.exists(runs)).toBe(false);
    expect(await workspaceKept(dataRoot)).toBe(true);
  }
});

test("boot forgets a sidecar minted with another adapter manifest only once Interchange took the stop report", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const mismatched: SidecarView = {
    sidecarId: "old",
    retired: false,
    adapterManifestDigest: "another-manifest",
    deployments: [deployment],
    probes: [],
  };
  const interchange = interchangeListing([mismatched]);
  const report = ["sidecarStopped", "old", { endReconnectWindow: true }];

  interchange.reportFails = true;
  const failed = startHub(dataRoot, interchange);
  await expect(failed.local.restore()).rejects.toThrow();
  expect(failed.events).toEqual([report]);
  expect(await failed.manifests.read()).toMatchObject({ sidecarId: "old" });

  interchange.reportFails = false;
  const nextBoot = startHub(dataRoot, interchange);
  await nextBoot.local.restore();
  expect(nextBoot.events).toEqual([report]);
  expect(await nextBoot.manifests.read()).toBeNull();
  expect(await workspaceKept(dataRoot)).toBe(true);
});

test("an ensure replaces a retired sidecar that still has work, and ends that work's reconnect window", async () => {
  const interchange = interchangeListing([]);
  const { local, events } = startHub(await createDataRoot(), interchange);
  await local.restore();

  await local.provisioner.ensure(placement("first"));
  const first = await listed("first", [deployment]);
  interchange.sidecars = [first];
  expect(await local.provisioner.ensure(placement("second"))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID),
    sidecarId: "first",
  });

  interchange.sidecars = [
    {
      sidecarId: "first",
      retired: true,
      adapterManifestDigest: first.adapterManifestDigest,
      deployments: [deployment],
      probes: [],
    },
  ];
  expect(await local.provisioner.ensure(placement("third"))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID + 1),
  });
  expect(events).toEqual([
    ["spawn", "first"],
    ["kill", "first"],
    ["sidecarStopped", "first", { endReconnectWindow: true }],
    ["spawn", "third"],
  ]);

  expect(await local.provisioner.destroy(release("first"))).toEqual({
    kind: "destroyed",
    cleanup: "confirmed",
  });
  expect(await local.provisioner.destroy(release("third"))).toEqual({
    kind: "destroyed",
    cleanup: "required",
  });
});

test("an ensure older than a generation the allocation already reached is rejected", async () => {
  const { local, events } = startHub(
    await createDataRoot(),
    interchangeListing([]),
  );
  await local.restore();

  expect(await local.provisioner.ensure(placementAt(2))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID),
  });
  expect(await local.provisioner.ensure(placementAt(1))).toMatchObject({
    kind: "rejected",
    code: "stale_generation",
    retryable: false,
  });
  expect(events).toEqual([["spawn", "generation-2"]]);
});

test("a destroy fences every ensure at its generation or older, and none newer", async () => {
  const { local, events } = startHub(
    await createDataRoot(),
    interchangeListing([]),
  );
  await local.restore();
  const stale = { kind: "rejected", code: "stale_generation" };

  await local.provisioner.destroy(release("generation-2", 2));

  expect(await local.provisioner.ensure(placementAt(1))).toMatchObject(stale);
  expect(await local.provisioner.ensure(placementAt(2))).toMatchObject(stale);
  expect(events).toEqual([]);
  expect(await local.provisioner.ensure(placementAt(3))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID),
  });
});

test("an ensure stopped while it mints a replacement keeps the runs' data", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const stop = new AbortController();
  const { local, manifests, events } = startHub(
    dataRoot,
    interchangeListing([]),
    () => stop.abort(),
  );
  await local.restore();

  await expect(
    local.provisioner.ensure(placement("fresh", stop.signal)),
  ).rejects.toThrow();

  expect(events).toEqual([
    ["spawn", "fresh"],
    ["kill", "fresh"],
  ]);
  expect(await manifests.read()).toBeNull();
  expect(await workspaceKept(dataRoot)).toBe(true);
});

test("an aborted mint keeps the in-memory identity if cleanup fails, so the next ensure cleans up before minting", async () => {
  const dataRoot = await createDataRoot();
  const stop = new AbortController();
  const baseManifests = createManifests(dataRoot);
  let failRemove = false;
  const manifests = {
    ...baseManifests,
    async remove() {
      if (failRemove) throw new Error("remove_failed");
      await baseManifests.remove();
    },
  };
  const events: unknown[] = [];
  let nextPid = FIRST_PID;
  const local = createLocalProcessSidecarProvisioner({
    dataRoot,
    spawnSidecar({ manifest }) {
      const exit = Promise.withResolvers<LocalSidecarExit>();
      events.push(["spawn", manifest.sidecarId]);
      if (manifest.sidecarId === "first") stop.abort();
      const pid = nextPid;
      nextPid += 1;
      return {
        pid,
        exited: exit.promise,
        kill(signal) {
          events.push(["kill", manifest.sidecarId]);
          exit.resolve({ code: null, signal });
        },
      };
    },
    stopStaleSidecar: async () => false,
    manifests,
    capacity: { freeBytes: async () => undefined },
    adapterManifest: [],
    log: () => undefined,
  });
  const firstListed = await listed("first", []);
  local.provisioner.attach?.({
    listSidecars: async () => [{ ...firstListed, retired: true }],
    retireIfIdle: async () => ({ kind: "in_use" }),
    async sidecarStopped(sidecarId, options) {
      events.push(["sidecarStopped", sidecarId, options]);
      return { kind: "retired" };
    },
  });
  await local.restore();
  failRemove = true;

  await expect(
    local.provisioner.ensure(placement("first", stop.signal)),
  ).rejects.toThrow("remove_failed");

  failRemove = false;
  expect(await local.provisioner.ensure(placement("second"))).toEqual({
    kind: "accepted",
    externalRef: String(FIRST_PID + 1),
  });
  expect(events).toEqual([
    ["spawn", "first"],
    ["kill", "first"],
    ["sidecarStopped", "first", { endReconnectWindow: true }],
    ["spawn", "second"],
  ]);
});

test("boot retires an idle sidecar, clears its deployment records, and keeps sibling workspace data", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const runs = path.join(localSidecarDataDir(dataRoot), "workflow-runs");
  await fs.mkdir(path.join(runs, "run"), { recursive: true });
  await fs.writeFile(path.join(runs, "run", "deployment.json"), "{}");
  const interchange = interchangeListing([await listed("old", [])]);
  interchange.retirement = { kind: "retired" };
  const { local, manifests, events } = startHub(dataRoot, interchange);

  await local.restore();

  expect(events).toEqual([["retireIfIdle", "old"]]);
  expect(await manifests.read()).toBeNull();
  expect(await fs.exists(runs)).toBe(false);
  expect(await workspaceKept(dataRoot)).toBe(true);
});

test("boot respawns a sidecar that looks idle when Interchange still has work on it", async () => {
  const dataRoot = await createDataRootWithSidecar("old");
  const { local, events } = startHub(
    dataRoot,
    interchangeListing([await listed("old", [])]),
  );

  await local.restore();

  expect(events).toEqual([
    ["retireIfIdle", "old"],
    ["spawn", "old"],
  ]);
  expect(await workspaceKept(dataRoot)).toBe(true);
});
