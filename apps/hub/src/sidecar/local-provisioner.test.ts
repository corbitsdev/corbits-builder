import { afterEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEnvKeyCredentialCipher } from "@intx/crypto";
import {
  adapterManifestDigest,
  type DestroySidecarRequest,
  type EnsureSidecarRequest,
  type EnsureSidecarResult,
} from "@intx/hub-sessions";
import type { SidecarDeploymentView, SidecarView } from "@intx/types";
import {
  createLocalProcessSidecarProvisioner,
  localSidecarDataDir,
  type LocalSidecarExit,
} from "./local-provisioner.ts";
import { createLocalSidecarManifestStore } from "./manifest-store.ts";

const HUB_WS_URL = "ws://127.0.0.1:1/";
const CURRENT_DIGEST = await adapterManifestDigest([]);
const STALE = { kind: "rejected", code: "stale_generation", retryable: false };
const DEPLOYMENT: SidecarDeploymentView = {
  allocationId: "allocation-hosted",
  generation: 1,
  tenantId: "tenant",
  anchorRunId: "run",
  definitionId: "definition",
  status: "allocated",
  runStatus: "running",
  cleanupConfirmed: false,
};
const dataRoots: string[] = [];

afterEach(async () => {
  for (const dataRoot of dataRoots.splice(0))
    await fs.rm(dataRoot, { recursive: true, force: true });
});

function listed(
  sidecarId: string,
  deployments: SidecarDeploymentView[],
  retired = false,
  adapterManifestDigest = CURRENT_DIGEST,
): SidecarView {
  return { sidecarId, retired, adapterManifestDigest, deployments, probes: [] };
}

function placement(
  sidecarId: string,
  generation = 1,
  signal = new AbortController().signal,
): EnsureSidecarRequest {
  return {
    signal,
    allocationId: "allocation",
    generation,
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

function accepted(pid: number): EnsureSidecarResult {
  return { kind: "accepted", externalRef: String(pid) };
}

function createManifests(dataRoot: string) {
  return createLocalSidecarManifestStore({
    dataRoot,
    cipher: createEnvKeyCredentialCipher(new Uint8Array(32)),
    log: () => undefined,
  });
}

// With a sidecar id, the root is as the last hub run left it: a manifest, a workspace file and run records.
async function createDataRoot(sidecarId?: string): Promise<string> {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "local-sidecar-"));
  dataRoots.push(dataRoot);
  if (sidecarId === undefined) return dataRoot;
  const dataDir = localSidecarDataDir(dataRoot);
  const token = `token-${sidecarId}`;
  const manifest = { sidecarId, token, hubWebSocketUrl: HUB_WS_URL, dataDir };
  await createManifests(dataRoot).write(manifest);
  await fs.mkdir(path.join(dataDir, "workflow-runs"), { recursive: true });
  await fs.writeFile(path.join(dataDir, "workspace"), "kept");
  return dataRoot;
}

async function dataDirEntries(dataRoot: string): Promise<string[]> {
  const entries = await fs.readdir(localSidecarDataDir(dataRoot));
  return entries.sort();
}

// `events` holds every process start and stop and every call to Interchange, in order. Pids start at 1.
function startHub(dataRoot: string, sidecars: SidecarView[] = []) {
  const events: unknown[][] = [];
  const state = { sidecars, retires: false, reportFails: false, onSpawn() {} };
  const manifests = createManifests(dataRoot);
  let pid = 0;
  const local = createLocalProcessSidecarProvisioner({
    dataRoot,
    spawnSidecar({ manifest }) {
      const exit = Promise.withResolvers<LocalSidecarExit>();
      events.push(["spawn", manifest.sidecarId]);
      state.onSpawn();
      pid += 1;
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
  const { provisioner } = local;
  provisioner.attach?.({
    listSidecars: async () => state.sidecars,
    async retireIfIdle(sidecarId) {
      events.push(["retireIfIdle", sidecarId]);
      if (state.retires) return { kind: "retired" };
      return { kind: "in_use" };
    },
    async sidecarStopped(sidecarId, options) {
      events.push(["sidecarStopped", sidecarId, options]);
      if (state.reportFails) throw new Error("transient");
      return { kind: "retired" };
    },
  });
  return { local, provisioner, manifests, events, state };
}

test("boot forgets a sidecar that is not listed or has no readable manifest, and the next ensure mints another", async () => {
  const unlisted = await createDataRoot("old");
  const missing = await createDataRoot("old");
  await createManifests(missing).remove();
  const unreadable = await createDataRoot("old");
  await fs.writeFile(path.join(unreadable, "sidecar.json"), "not a manifest");

  for (const dataRoot of [unlisted, missing, unreadable]) {
    const { local, provisioner, manifests, events } = startHub(dataRoot);
    await local.restore();
    expect(events).toEqual([]);
    expect(await manifests.read()).toBeNull();
    expect(await dataDirEntries(dataRoot)).toEqual(["workspace"]);
    expect(await provisioner.ensure(placement("new"))).toEqual(accepted(1));
    expect(events).toEqual([["spawn", "new"]]);
  }
});

test("boot forgets a sidecar minted with another adapter manifest only after Interchange takes the stop report", async () => {
  const dataRoot = await createDataRoot("old");
  const mismatched = [listed("old", [DEPLOYMENT], false, "another")];
  const report = ["sidecarStopped", "old", { endReconnectWindow: true }];

  const failed = startHub(dataRoot, mismatched);
  failed.state.reportFails = true;
  await expect(failed.local.restore()).rejects.toThrow();
  expect(failed.events).toEqual([report]);
  expect(await failed.manifests.read()).toMatchObject({ sidecarId: "old" });

  const nextBoot = startHub(dataRoot, mismatched);
  await nextBoot.local.restore();
  expect(nextBoot.events).toEqual([report]);
  expect(await nextBoot.manifests.read()).toBeNull();
  expect(await dataDirEntries(dataRoot)).toEqual(["workspace"]);
});

test("boot removes an idle sidecar only when Interchange retires it, and respawns it otherwise", async () => {
  const retiredRoot = await createDataRoot("old");
  const retired = startHub(retiredRoot, [listed("old", [])]);
  retired.state.retires = true;
  await retired.local.restore();
  expect(retired.events).toEqual([["retireIfIdle", "old"]]);
  expect(await retired.manifests.read()).toBeNull();
  expect(await dataDirEntries(retiredRoot)).toEqual(["workspace"]);

  const inUseRoot = await createDataRoot("old");
  const inUse = startHub(inUseRoot, [listed("old", [])]);
  await inUse.local.restore();
  const respawned = [
    ["retireIfIdle", "old"],
    ["spawn", "old"],
  ];
  expect(inUse.events).toEqual(respawned);
  expect(await dataDirEntries(inUseRoot)).toEqual([
    "workflow-runs",
    "workspace",
  ]);
});

test("an ensure replaces a retired sidecar that still has work, and ends that work's reconnect window", async () => {
  const hub = startHub(await createDataRoot());
  const { provisioner, events, state } = hub;
  await hub.local.restore();

  await provisioner.ensure(placement("first"));
  state.sidecars = [listed("first", [DEPLOYMENT])];
  expect(await provisioner.ensure(placement("second"))).toEqual({
    kind: "accepted",
    externalRef: "1",
    sidecarId: "first",
  });

  state.sidecars = [listed("first", [DEPLOYMENT], true)];
  expect(await provisioner.ensure(placement("third"))).toEqual(accepted(2));
  expect(events).toEqual([
    ["spawn", "first"],
    ["kill", "first"],
    ["sidecarStopped", "first", { endReconnectWindow: true }],
    ["spawn", "third"],
  ]);

  const replaced = await provisioner.destroy(release("first"));
  expect(replaced).toEqual({ kind: "destroyed", cleanup: "confirmed" });
  const running = await provisioner.destroy(release("third"));
  expect(running).toEqual({ kind: "destroyed", cleanup: "required" });
});

test("a destroy fences its generation and older ones, and an ensure fences the generations before it", async () => {
  const { local, provisioner, events } = startHub(await createDataRoot());
  await local.restore();

  await provisioner.destroy(release("destroyed", 2));
  expect(await provisioner.ensure(placement("a", 1))).toMatchObject(STALE);
  expect(await provisioner.ensure(placement("b", 2))).toMatchObject(STALE);
  expect(events).toEqual([]);

  expect(await provisioner.ensure(placement("c", 3))).toEqual(accepted(1));
  await provisioner.ensure(placement("d", 4));
  expect(await provisioner.ensure(placement("e", 3))).toMatchObject(STALE);
});

test("an ensure stopped while it mints forgets that sidecar and keeps the runs' data, and the next ensure finishes a failed cleanup", async () => {
  const dataRoot = await createDataRoot("old");
  const hub = startHub(dataRoot);
  const { provisioner, manifests, events, state } = hub;
  await hub.local.restore();

  const first = new AbortController();
  state.onSpawn = () => first.abort();
  const stopped = provisioner.ensure(placement("first", 1, first.signal));
  await expect(stopped).rejects.toThrow();
  expect(events).toEqual([
    ["spawn", "first"],
    ["kill", "first"],
  ]);
  expect(await manifests.read()).toBeNull();
  expect(await dataDirEntries(dataRoot)).toEqual(["workspace"]);

  const second = new AbortController();
  state.onSpawn = () => second.abort();
  spyOn(manifests, "remove").mockRejectedValueOnce(new Error("remove_failed"));
  const uncleaned = provisioner.ensure(placement("second", 1, second.signal));
  await expect(uncleaned).rejects.toThrow("remove_failed");

  state.sidecars = [listed("second", [], true)];
  expect(await provisioner.ensure(placement("third"))).toEqual(accepted(3));
  expect(events.slice(2)).toEqual([
    ["spawn", "second"],
    ["kill", "second"],
    ["sidecarStopped", "second", { endReconnectWindow: true }],
    ["spawn", "third"],
  ]);
});
