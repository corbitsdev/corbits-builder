import { resolve } from "node:path";
import { type } from "arktype";
import {
  createSidecarAllocationStore,
  createWorkflowRunDispatchStore,
  createWorkflowRunLaunchSpecStore,
  type DB,
  type PrincipalKeyStore,
} from "@intx/db";
import {
  attachSidecarProvisioners,
  createParkedRunClassifier,
  createReconciliationScheduler,
  createSidecarAllocationReconciler,
  createSidecarPluginRegistry,
  createWorkflowAllocationService,
  createWorkflowDispatchProjection,
  createWorkflowDispatchService,
  createWorkflowLifecycleService,
  createWorkflowRunReader,
  recoverSenderDeploy,
  type AgentRepoStore,
  type createSessionService,
  type createSidecarRouter,
  type SidecarProvisioner,
  type WorkflowHistoryReceiveTracker,
} from "@intx/hub-sessions";
import {
  parseAdapterManifestEnv,
  type CredentialCipher,
  type ResolvedWorkflowLifecyclePolicy,
} from "@intx/types";
import { getLogger } from "@intx/log";
import { connectDocker, createDockerSidecarProvisioner } from "./docker.ts";
import {
  connectOrchard,
  type OrchardAccount,
  type OrchardEngine,
} from "./orchard-engine.ts";
import type { SidecarRoot } from "./sidecar-root.ts";
import { createTartSidecarProvisioner, TART_PROVISIONER_ID } from "./tart.ts";
import type { HubEnvironment } from "../environment.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { localSidecarDataRoot } from "../sidecar/data-root.ts";
import { errorText } from "../sidecar/error-text.ts";
import { createHostCapacity } from "../sidecar/host-capacity.ts";
import {
  createLocalProcessSidecarProvisioner,
  localSidecarDataDir,
} from "../sidecar/local-provisioner.ts";
import { createLocalSidecarManifestStore } from "../sidecar/manifest-store.ts";
import { createPlacementChooser } from "../sidecar/placement.ts";
import {
  childProcessEnv,
  createSpawnLocalSidecar,
  stopStaleLocalSidecar,
} from "../sidecar/spawn.ts";

const log = getLogger(["corbits-builder", "workflow-services"]);
const Daemon = type({ ID: "string > 0" });
const Image = type({ Id: "string > 0" });
const OrchardInfo = type({ version: "string" });
const ROOT = resolve(import.meta.dir, "../../../..");
const INTERCHANGE_DIR = resolve(ROOT, "vendor/interchange");

function orchardAccount(
  environment: Pick<
    HubEnvironment,
    "SIDECAR_TART_ORCHARD_ACCOUNT" | "SIDECAR_TART_ORCHARD_TOKEN"
  >,
): OrchardAccount | undefined {
  const name = environment.SIDECAR_TART_ORCHARD_ACCOUNT;
  const token = environment.SIDECAR_TART_ORCHARD_TOKEN;
  if (name === undefined || token === undefined) return undefined;
  return { name, token };
}

// The hub starts without Orchard; each macOS ensure then tells the person to start it.
async function warnUnlessOrchardAnswers(orchard: OrchardEngine): Promise<void> {
  try {
    OrchardInfo.assert(await orchard.request("GET", "/controller/info"));
  } catch (error) {
    log.warn("tart_orchard_unreachable", {
      orchard: orchard.url,
      error: errorText(error),
    });
  }
}

function sidecarLog(entry: Record<string, unknown>): void {
  const msg = String(entry.msg ?? "local_sidecar");
  if (entry.level === "error") log.error(msg, entry);
  else if (entry.level === "warn") log.warn(msg, entry);
  else log.info(msg, entry);
}

export async function createWorkflowServices(options: {
  db: DB["db"];
  router: ReturnType<typeof createSidecarRouter>;
  sessionService: ReturnType<typeof createSessionService>;
  repos: AgentRepoStore;
  historyReceives: WorkflowHistoryReceiveTracker;
  cipher: CredentialCipher;
  principalKeyStore: PrincipalKeyStore;
  environment: Pick<
    HubEnvironment,
    | "CREDENTIAL_ENCRYPTION_KEY"
    | "HUB_DATA_DIR"
    | "SIDECAR_ADAPTER_MANIFEST"
    | "SIDECAR_LOCAL_MAX_ACTIVE"
    | "SIDECAR_SSH_ALLOW_PRIVATE_ADDRESSES"
    | "SIDECAR_IMAGE"
    | "SIDECAR_DOCKER_HOST"
    | "SIDECAR_DOCKER_HUB_ID"
    | "SIDECAR_HUB_WS_URL"
    | "SIDECAR_TART_IMAGE"
    | "SIDECAR_TART_ORCHARD_URL"
    | "SIDECAR_TART_ORCHARD_ACCOUNT"
    | "SIDECAR_TART_ORCHARD_TOKEN"
    | "SIDECAR_TART_HUB_WS_URL"
    | "SIDECAR_TART_BUN_PATH"
    | "SIDECAR_TART_REPO_PATH"
    | "SIDECAR_MEMORY_BYTES"
    | "SIDECAR_PIDS"
    | "SIDECAR_NANO_CPUS"
    | "WORKFLOW_DEFAULT_MAX_LIFETIME"
    | "WORKFLOW_DEFAULT_MAX_DISCONNECTED"
    | "WORKFLOW_DEFAULT_RETENTION_COMPLETED"
    | "WORKFLOW_DEFAULT_RETENTION_FAILED"
    | "WORKFLOW_DEFAULT_RETENTION_CANCELLED"
  >;
  publicURL: URL;
  hubId: string;
}) {
  const { db, router, repos, historyReceives, environment } = options;
  const allocationStore = createSidecarAllocationStore(db, {
    getSidecarInventory: router.getSidecarInventory,
  });
  const hubWebSocketUrl = new URL(
    "/api/sidecars/ws",
    options.publicURL,
  ).href.replace(/^http/, "ws");
  const adapterManifest = parseAdapterManifestEnv(
    environment.SIDECAR_ADAPTER_MANIFEST,
  ) ?? [
    {
      provider: "openai-responses",
      specifier: new URL("../inference/openai-responses.ts", import.meta.url)
        .href,
      export: "createOpenAIResponsesAdapter",
    },
    {
      provider: "anthropic",
      specifier: new URL("../inference/anthropic.ts", import.meta.url).href,
      export: "createAnthropicAdapter",
    },
    {
      provider: "openai-compatible",
      specifier: new URL("../inference/openai-compatible.ts", import.meta.url)
        .href,
      export: "createOpenAICompatibleAdapter",
    },
    {
      provider: "codex",
      specifier: new URL("../inference/codex-adapter.ts", import.meta.url).href,
      export: "createCodexResponsesAdapter",
    },
    {
      provider: "xai",
      specifier: import.meta.resolve("@corbits/xai-provider"),
      export: "createXaiResponsesAdapter",
    },
  ];
  const maxActiveDeployments = environment.SIDECAR_LOCAL_MAX_ACTIVE;
  const dataRoot = localSidecarDataRoot(environment.HUB_DATA_DIR);
  const local = createLocalProcessSidecarProvisioner({
    dataRoot,
    spawnSidecar: createSpawnLocalSidecar({
      interchangeDir: INTERCHANGE_DIR,
      credentialEncryptionKey: environment.CREDENTIAL_ENCRYPTION_KEY,
      maxActiveDeployments,
      sshAllowPrivateAddresses: environment.SIDECAR_SSH_ALLOW_PRIVATE_ADDRESSES,
      // A sidecar finds binaries and scratch space with these. Nothing else from the hub's
      // environment, which has its secrets, is passed on.
      processEnv: childProcessEnv(),
    }),
    stopStaleSidecar: stopStaleLocalSidecar,
    manifests: createLocalSidecarManifestStore({
      dataRoot,
      cipher: options.cipher,
      log: sidecarLog,
    }),
    capacity: createHostCapacity({
      cgroupRoot: "/sys/fs/cgroup",
      meminfo: "/proc/meminfo",
    }),
    adapterManifest,
    log: sidecarLog,
  });
  const provisioners: SidecarProvisioner[] = [local.provisioner];
  // Sidecars, by provisioner, that hold this checkout somewhere other than where the hub runs it.
  const sidecarRoots = new Map<string, SidecarRoot>();
  const tartImage = environment.SIDECAR_TART_IMAGE;
  if (tartImage) {
    const orchard = connectOrchard(
      environment.SIDECAR_TART_ORCHARD_URL,
      orchardAccount(environment),
    );
    await warnUnlessOrchardAnswers(orchard);
    const root = { hub: ROOT, sidecar: environment.SIDECAR_TART_REPO_PATH };
    sidecarRoots.set(TART_PROVISIONER_ID, root);
    provisioners.push(
      createTartSidecarProvisioner({
        orchard,
        hubId: options.hubId,
        image: tartImage,
        bunPath: environment.SIDECAR_TART_BUN_PATH,
        root,
        adapterManifest,
        sshAllowPrivateAddresses:
          environment.SIDECAR_SSH_ALLOW_PRIVATE_ADDRESSES,
        log: sidecarLog,
        ...(environment.SIDECAR_TART_HUB_WS_URL !== undefined && {
          hubWebSocketUrl: environment.SIDECAR_TART_HUB_WS_URL,
        }),
      }),
    );
  }
  const imageName = environment.SIDECAR_IMAGE;
  if (imageName) {
    const engine = connectDocker(environment.SIDECAR_DOCKER_HOST);
    const daemon = Daemon.assert(await engine.request("GET", "/info"));
    const image = Image.assert(
      await engine.request(
        "GET",
        `/images/${encodeURIComponent(imageName)}/json`,
      ),
    );
    provisioners.push(
      createDockerSidecarProvisioner({
        engine,
        hubId: environment.SIDECAR_DOCKER_HUB_ID ?? options.hubId,
        daemonId: daemon.ID,
        image: image.Id,
        adapterManifest,
        sshAllowPrivateAddresses:
          environment.SIDECAR_SSH_ALLOW_PRIVATE_ADDRESSES,
        log: sidecarLog,
        limits: {
          memoryBytes: environment.SIDECAR_MEMORY_BYTES,
          pids: environment.SIDECAR_PIDS,
          nanoCpus: environment.SIDECAR_NANO_CPUS,
        },
        ...(environment.SIDECAR_HUB_WS_URL
          ? { hubWebSocketUrl: environment.SIDECAR_HUB_WS_URL }
          : {}),
      }),
    );
  }
  const plugins = createSidecarPluginRegistry({
    provisioners,
    chooser: createPlacementChooser({
      db,
      local: local.provisioner,
      maxDeployments: maxActiveDeployments,
    }),
  });
  const defaultLifecyclePolicy: ResolvedWorkflowLifecyclePolicy = {
    maxLifetime: environment.WORKFLOW_DEFAULT_MAX_LIFETIME,
    maxDisconnected: environment.WORKFLOW_DEFAULT_MAX_DISCONNECTED,
    capacityRetention: {
      completed: environment.WORKFLOW_DEFAULT_RETENTION_COMPLETED,
      failed: environment.WORKFLOW_DEFAULT_RETENTION_FAILED,
      cancelled: environment.WORKFLOW_DEFAULT_RETENTION_CANCELLED,
    },
  };
  const allocation = createWorkflowAllocationService({
    db,
    deploymentPlugins: plugins,
    probePlugins: plugins,
    preparedDeployer: options.sessionService,
    workflowRunRepoStore: repos.repoStore,
    credentialCipher: options.cipher,
    allocationRouter: router,
    hubWebSocketUrl,
    defaultLifecyclePolicy,
    adapterManifest,
  });
  const reader = createWorkflowRunReader(repos.repoStore);
  const launches = createWorkflowRunLaunchSpecStore(db);
  const addressForAnchor = async (id: string) => {
    const row = await db.query.workflowRun.findFirst({
      where: (run, { eq }) => eq(run.id, id),
      columns: { address: true },
    });
    return row?.address ?? null;
  };
  const lifecycle = createWorkflowLifecycleService({
    db,
    retentionRouter: router,
    runReader: reader,
    historyReceives,
    sendControl: (target, command, timeout) =>
      router.sendWorkflowControl(target, command, timeout),
    standbyRouter: router,
    // A graceful cancel ends only the turn of a single-step agent such as the coordinator; its model
    // keeps answering tool results until the run is stopped. No Builder workflow does work on
    // cancel, so every cancel here (replacement, archive, lifetime, start timeout) stops the run on
    // the next sweep, and a replaced coordinator cannot act or talk after it.
    cancelGraceMs: 0,
  });
  const projection = createWorkflowDispatchProjection({
    db,
    repoStore: repos.repoStore,
  });
  const dispatch = createWorkflowDispatchService({
    dispatchStore: createWorkflowRunDispatchStore(db),
    allocationStore,
    router,
    resolveAnchorAddress: addressForAnchor,
  });
  const reconciliation = createSidecarAllocationReconciler({
    allocationStore,
    plugins,
    router,
    hubWebSocketUrl,
    adapterManifest,
    classifyParkedRun: createParkedRunClassifier({
      runReader: reader,
      addressForAnchor,
      projectionForAnchor: async (id) =>
        (await launches.get(id))?.frozenApprovalBundle.projection ?? null,
    }),
    onInitializationRecovery: (row, context) =>
      recoverSenderDeploy({
        db,
        sidecarRouter: router,
        allocation: row,
        reconciliation: context,
      }),
    onReady: async (row, context) => {
      await allocation.deployReadyAllocation(row, context);
      context.signal.throwIfAborted();
      await dispatch.requeueForReadyAllocation(row.anchorRunId);
    },
  });
  await allocation.initialize?.();
  await reconciliation.initialize();
  attachSidecarProvisioners({
    provisioners,
    retireProvisionerSidecar: allocationStore.retireProvisionerSidecar,
    retireIdleProvisionerSidecar: allocationStore.retireIdleProvisionerSidecar,
    listProvisionerSidecars: allocationStore.listProvisionerSidecars,
    isConnected: router.holdsAllocatedBinding,
  });
  await local.restore();
  const pending = new Set<Promise<unknown>>();
  const track = <T>(run: () => Promise<T>): Promise<T> => {
    // oxlint-disable-next-line promise/prefer-await-to-then
    const task = Promise.resolve().then(run);
    pending.add(task);
    // oxlint-disable-next-line promise/prefer-await-to-then
    void task.then(
      () => pending.delete(task),
      () => pending.delete(task),
    );
    return task;
  };
  const report = async (run: () => Promise<unknown>) => {
    try {
      await track(run);
    } catch (error) {
      log.error("Native workflow connection reconciliation failed", {
        ...errorCode(error),
        ...requestErrorMetadata(error),
      });
    }
  };
  const unsubscribers = [
    router.events.on("sidecar.disconnect", ({ allocated }) =>
      report(async () => {
        await Promise.all(
          allocated.map((target) => reconciliation.handleDisconnect(target)),
        );
      }),
    ),
    router.events.on("sidecar.allocated.connected", (target) =>
      report(() => reconciliation.handleConnected(target)),
    ),
    router.events.on("deployment.stopped", (target) =>
      report(() => reconciliation.handleConnected(target)),
    ),
    router.events.on("deployment.standby", (standby) =>
      report(() => lifecycle.noteDeploymentInStandby(standby)),
    ),
    router.events.on(
      "mail.inbound.acknowledged",
      ({ deliveryKey, allocated }) =>
        allocated === undefined
          ? undefined
          : report(() => dispatch.acknowledge({ ...allocated, deliveryKey })),
    ),
  ];
  const poll = (
    name: string,
    run: () => Promise<boolean>,
    concurrency?: number,
    intervalMs?: number,
  ) =>
    createReconciliationScheduler({
      name,
      reconcileNext: () => track(run),
      ...(concurrency === undefined ? {} : { concurrency }),
      ...(intervalMs === undefined ? {} : { intervalMs }),
    });
  const schedulers = [
    poll("Sidecar allocation", () => reconciliation.reconcileNext()),
    poll(
      "Workflow probe cleanup",
      async () => {
        await allocation.reconcileReleasingProbes?.();
        return false;
      },
      1,
      30_000,
    ),
    poll("Workflow lifecycle", () => lifecycle.reconcileNext()),
    poll("Workflow dispatch projection", async () => {
      await projection.reconcileNext();
      return false;
    }),
    poll(
      "Workflow dispatch",
      async () => {
        await dispatch.reconcileUntilIdle();
        return false;
      },
      1,
    ),
    poll(
      "Sidecar connection repair",
      async () => {
        await reconciliation.repairUnscheduledConnections();
        return false;
      },
      1,
      30_000,
    ),
  ];
  return {
    services: {
      workflowAllocationService: allocation,
      workflowDispatchService: dispatch,
      workflowLifecycleService: lifecycle,
    },
    configured: true as const,
    sidecarRoots,
    // The sidecar resolves its data dir from its own working directory.
    localSidecarDataDir: resolve(
      INTERCHANGE_DIR,
      localSidecarDataDir(dataRoot),
    ),
    start() {
      for (const scheduler of schedulers) scheduler.start();
    },
    stop() {
      for (const scheduler of schedulers) scheduler.stop();
      for (const off of unsubscribers) off();
    },
    async drain() {
      await Promise.allSettled(pending);
      await local.shutdown();
    },
  };
}
