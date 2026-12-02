import { realpath } from "node:fs/promises";
import { type } from "arktype";
import { getLogger } from "@intx/log";
import { HUB_CREDENTIAL_HANDLE } from "@intx/types/credential-delivery";
import type { ToolResult } from "@intx/types/runtime";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import {
  COMMAND_GRACE_MS,
  COMMAND_SECONDS,
} from "@corbits-builder/plugin-host/checks";
import {
  WorkflowHttpError,
  workflowHttpJson,
} from "@corbits-builder/plugin/http-json";
import type { WorkspaceInputs } from "@corbits-builder/plugin";
import { resolveWorkflowProjectScope } from "@corbits-builder/plugin/project-scope";
import type { DoneChecks } from "@corbits-builder/schemas/activity";
import { CHECK_MS, CheckRan } from "@corbits-builder/schemas/artifact";
import { fileDesignOption } from "../artifacts/design-tools.ts";
import { DESIGNS } from "../config/design.ts";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { CODER_REGISTRY_HOSTS } from "../config/packages.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { requestErrorMetadata } from "../request-error.ts";
import {
  createAppRepository,
  requestAppPushAccess,
  revokeAppPushAccess,
  signWithSidecarKey,
  type AppRepository,
} from "./app-repository.ts";
import {
  fileApp,
  readFiledDocument,
  readPreviousDesignDraft,
  readRunDesignTheme,
} from "./app-snapshot.ts";
import type { DoneChecksCall } from "@corbits-builder/schemas/check-detail";
import {
  createDesignSubmission,
  type DesignSubmission,
} from "./design-submission.ts";
import {
  clearCommandProgress,
  createPosixBuildExecutor,
  noteCommandProgress,
  type Running,
} from "./posix-sandbox.ts";
import {
  leaseRunWorkspace,
  releaseProjectWorkspace,
  writerGroups,
  type WorkspaceLease,
} from "./project-workspace.ts";
import { prepareWorkspace, sharedBrowser } from "./starter.ts";
import {
  appReadOnly,
  filingFailure,
  toolSucceeded,
} from "./workspace-paths.ts";

const log = getLogger(["corbits-builder", "hub", "sidecar-coding-tools"]);

const CODER_EXECUTION = {
  commandTimeoutMs: 120_000,
  maxToolResultBytes: 256 * 1024,
};
const VERSION_CLOSE_MS = 15_000;
const SETUP_TIMEOUT_MS = 115_000;
const SETUP_PROGRESS = "installing the app's packages";
const DONE_CHECK_CALL_MS =
  CHECK_MS + COMMAND_SECONDS * 1000 + COMMAND_GRACE_MS + 15_000;
const DONE_CHECK_RESPONSE_BYTES = 65_536;
const READ_ONLY =
  "workspace_read_only: another run is changing this project's app, so this workspace is a copy of the app's last saved version that cannot be changed. Read it; nothing can be written, installed or filed here.";

export const AppWorkspaceConfig = type({
  "+": "reject",
  kind: "'app'",
  commands: { "[string]": "string" },
  commandModules: { "[string]": "string" },
  pageWatcher: "string",
  kit: "string",
});
export type AppWorkspaceConfig = typeof AppWorkspaceConfig.infer;

export const DesignWorkspaceConfig = type({
  "+": "reject",
  kind: "'design'",
  commands: { "[string]": "string" },
  commandModules: { "[string]": "string" },
});
export type DesignWorkspaceConfig = typeof DesignWorkspaceConfig.infer;

export const WorkspaceConfig = type.or(
  AppWorkspaceConfig,
  DesignWorkspaceConfig,
);
export type WorkspaceConfig = typeof WorkspaceConfig.infer;

export type WorkspaceSessionOptions = {
  role: string;
  toolCwd: string;
  capabilities: RuntimeCapabilities;
  workspace: WorkspaceConfig;
  hasBrowser: boolean;
  inputs: WorkspaceInputs | undefined;
};

export type BuildExecutor = Awaited<
  ReturnType<typeof createPosixBuildExecutor>
>;

/**
 * Runs one install at a time, each between the removal of the record of what node_modules holds
 * and its return once the install succeeded. A turn's tool calls run together, so two installs
 * that shared the record could leave the one that succeeded writing it back after the other had
 * failed. The record is read at each install, since a workspace has none until it is prepared.
 */
export function createInstallQueue(
  record: () => Awaited<ReturnType<typeof prepareWorkspace>>["installs"],
) {
  let queue = Promise.resolve();
  return async <T>(
    install: () => Promise<T>,
    succeeded: (ran: T) => boolean,
  ): Promise<T> => {
    const previous = queue;
    const turn = Promise.withResolvers<void>();
    queue = turn.promise;
    await previous;
    try {
      const installs = record();
      await installs?.begin();
      const ran = await install();
      if (succeeded(ran)) await installs?.done();
      return ran;
    } finally {
      turn.resolve();
    }
  };
}

/**
 * Opens a session's sandbox once and gives it to every call. A run that reads a copy of the app
 * looks for the workspace itself as a tool call begins: once the run that wrote it let go, the
 * sandbox on the copy is closed and one opens on the workspace. A turn's tool calls run together
 * and each asks for the sandbox and its workspace more than once, so the look waits until no call
 * is in flight, and no call has its sandbox closed under it.
 */
export function createSandboxOpener<T>(options: {
  start: (signal: AbortSignal) => Promise<T>;
  // The look for the workspace itself, only while the sandbox is on a copy.
  lookAgain: () =>
    | ((signal: AbortSignal) => Promise<WorkspaceLease>)
    | undefined;
  /** Whether a call that changes files was stopped mid-work in the sandbox. */
  interrupted: (sandbox: T) => boolean;
  dispose: (sandbox: T) => Promise<void>;
}) {
  const { start, lookAgain, interrupted, dispose } = options;
  let sandbox: Promise<T> | undefined;
  let calls = 0;
  // Kept for good: a later call that finishes does not make half-written files whole. A session
  // opens another sandbox after a setup that failed, so each one's answer is taken as it closes.
  let stoppedMidWork = false;

  // A call stopped in a sandbox on a copy left nothing half-written in the workspace, which the
  // run may write later, so only a sandbox on the workspace itself is asked.
  async function close(closing: T) {
    if (!lookAgain()) stoppedMidWork = stoppedMidWork || interrupted(closing);
    await dispose(closing);
  }

  async function started(signal: AbortSignal) {
    try {
      return await start(signal);
    } catch (error) {
      // Allow a subsequent call to retry opening if setup failed transiently.
      sandbox = undefined;
      throw error;
    }
  }

  async function onWorkspace(reading: Promise<T>, signal: AbortSignal) {
    const copy = await reading;
    const look = lookAgain();
    if (!look) return copy;
    let lease: WorkspaceLease;
    try {
      lease = await look(signal);
      if (lease.mode === "writable") await close(copy);
    } catch (error) {
      // The sandbox on the copy still serves the next call, which looks again.
      sandbox = reading;
      throw error;
    }
    if (lease.mode !== "writable") return copy;
    return started(signal);
  }

  return {
    open: (signal: AbortSignal) => {
      if (!sandbox) sandbox = started(signal);
      return sandbox;
    },
    current: () => sandbox,
    close,
    stoppedMidWork: () => stoppedMidWork,
    /** Told of a call that changes files and was stopped outside the sandbox. */
    markStopped: () => {
      stoppedMidWork = true;
    },
    duringCall: async <R>(signal: AbortSignal, call: () => Promise<R>) => {
      if (calls === 0 && sandbox && lookAgain())
        sandbox = onWorkspace(sandbox, signal);
      calls += 1;
      try {
        return await call();
      } finally {
        calls -= 1;
      }
    },
  };
}

export type WorkspaceSession = {
  open: (signal: AbortSignal) => Promise<BuildExecutor>;
  /** Runs one tool call, which keeps the sandbox it is given until it ends. */
  duringCall: <R>(signal: AbortSignal, call: () => Promise<R>) => Promise<R>;
  workspace: (signal: AbortSignal) => Promise<string>;
  currentExecutor: () => Promise<BuildExecutor> | undefined;
  repository: () => AppRepository | undefined;
  declaredRun: () => Running | undefined;
  readOnlyPaths: () => readonly string[];
  designSubmission: () => DesignSubmission | undefined;
  consumeSetupFailure: () => string | undefined;
  /** Whether any call that changes files was stopped mid-work, in any sandbox the session opened. */
  interrupted: () => boolean;
  /** Told of a call that changes files and was stopped outside the sandbox. */
  markInterrupted: () => void;
  install: ReturnType<typeof createInstallQueue>;
  fileWorkspace: (workspace: string, signal: AbortSignal) => Promise<number>;
  runDoneChecks: (
    input: typeof DoneChecksCall.infer,
    signal: AbortSignal,
  ) => Promise<DoneChecks>;
  closeResources: () => Promise<void>;
  disposeSandbox: () => Promise<void>;
  releaseWorkspace: () => Promise<void>;
};

// Owns lazy workspace preparation, sandbox lifecycle, app repository versioning, and teardown. An
// app's workspace is its project's, kept from run to run and leased to one writing run at a time.
export function createWorkspaceSession(
  options: WorkspaceSessionOptions,
): WorkspaceSession {
  const {
    role,
    toolCwd,
    capabilities,
    workspace: config,
    hasBrowser,
    inputs,
  } = options;
  const design = config.kind === "design";
  let appWorkspace: AppWorkspaceConfig | undefined;
  if (config.kind === "app") appWorkspace = config;

  // Set while the run reads a copy: leases the project's workspace to the run again.
  let lookAgain: ((signal: AbortSignal) => Promise<WorkspaceLease>) | undefined;
  // The sandbox the session runs its calls in, from the moment it exists.
  let live: BuildExecutor | undefined;
  let designSubmission: DesignSubmission | undefined;
  let repository: AppRepository | undefined;
  // Kept from the start of setup so teardown during setup still closes and revokes tokens.
  let opened: AppRepository | undefined;
  let lease: WorkspaceLease | undefined;
  let setupFailure: string | undefined;
  let installs: Awaited<ReturnType<typeof prepareWorkspace>>["installs"];
  let declared: Running | undefined;
  let readOnly: readonly string[] = [];

  async function startSandbox(signal: AbortSignal): Promise<BuildExecutor> {
    try {
      const scope = await resolveWorkflowProjectScope(
        capabilities,
        role,
        signal,
      );
      let workspace: string;
      let held: WorkspaceLease | undefined;
      if (appWorkspace) {
        held = await leaseRunWorkspace(toolCwd, scope.projectId, signal);
        lease = held;
        lookAgain = undefined;
        if (held.mode === "read-only")
          lookAgain = (abortSignal) =>
            leaseRunWorkspace(toolCwd, scope.projectId, abortSignal);
        workspace = held.workspace;
      } else {
        workspace = await realpath(toolCwd);
      }
      const readOnlyCopy = held?.mode === "read-only";
      let writing: Extract<WorkspaceLease, { mode: "writable" }> | undefined;
      if (held?.mode === "writable") writing = held;
      const declaredRole = CATALOG.role(role);
      if (!declaredRole) throw new Error(`role_unknown:${role}`);

      const run = appWorkspace && scope.run;
      if (run) declared = { run, page: true };
      else declared = undefined;

      let app: AppRepository | undefined;
      if (writing) {
        const { recordRun } = writing;
        if (!opened) {
          opened = createAppRepository({
            workspace,
            // The hub names the run with the access it issues, which is the id it later looks the
            // workspace up by.
            access: async (abortSignal) => {
              const access = await requestAppPushAccess(
                capabilities,
                scope,
                abortSignal,
              );
              await recordRun(access.runId);
              return access;
            },
            revoke: (abortSignal) =>
              revokeAppPushAccess(capabilities, scope, abortSignal),
            sign: signWithSidecarKey,
          });
        }
        app = opened;
      }

      let appPrep: NonNullable<Parameters<typeof prepareWorkspace>[5]>["app"];
      if (appWorkspace && held) {
        appPrep = {
          repository: app,
          interrupted: writing?.interrupted === true,
          signal,
          stack: scope.stack,
          serves: run !== undefined,
          kit: appWorkspace.kit,
        };
      }

      const prepared = await prepareWorkspace(
        declaredRole,
        workspace,
        (kind) => readFiledDocument(capabilities, scope, kind, signal),
        () => readRunDesignTheme(capabilities, scope, signal),
        () => readPreviousDesignDraft(capabilities, scope, signal),
        { app: appPrep, inputs },
      );
      // Only once the preparation returned: by then the repository returned an interrupted run's
      // files to main and checked them against it, or holds its own record that they still have to
      // be. A preparation that could do neither throws, and the lease keeps its record.
      writing?.markRecovered();
      installs = prepared.installs;

      repository = app;
      repository?.schedule("Start");

      if (design) readOnly = [INPUTS_DIRECTORY];
      else if (readOnlyCopy) readOnly = ["."];
      else readOnly = await appReadOnly(workspace, scope.firstBuild);

      let allowedDomains: readonly string[] = [];
      if (!design) allowedDomains = CODER_REGISTRY_HOSTS;

      const executorOptions: Parameters<typeof createPosixBuildExecutor>[3] = {
        openNetwork: scope.openNetwork,
        allowedDomains,
        toolchains: scope.toolchains,
        commands: config.commands,
        commandModules: config.commandModules,
        browser: hasBrowser,
        app: !design,
        browsers: await sharedBrowser(),
        readOnly,
      };
      if (run && appWorkspace) {
        executorOptions.pageWatcher = appWorkspace.pageWatcher;
      }
      if (writing) executorOptions.groupRecords = writerGroups(workspace);

      const executor = await createPosixBuildExecutor(
        workspace,
        CODER_EXECUTION,
        scope.build,
        executorOptions,
      );
      live = executor;

      try {
        const { setup } = prepared;
        // A sandbox that opens on the workspace after one on a copy is not told it is read-only.
        setupFailure = undefined;
        if (readOnlyCopy) setupFailure = READ_ONLY;
        if (setup && !readOnlyCopy) {
          await installs?.begin();
          await noteCommandProgress(workspace, SETUP_PROGRESS);
          let result: ToolResult;
          try {
            result = await executor.run(
              {
                id: "workspace-setup",
                name: "run_shell",
                arguments: {
                  command: setup.command,
                  timeout: SETUP_TIMEOUT_MS,
                },
              },
              signal,
            );
          } finally {
            await clearCommandProgress(workspace);
          }
          if (toolSucceeded(result)) {
            await installs?.done();
          } else {
            log.warn("Workspace setup failed: {command}", {
              command: setup.command,
            });
            setupFailure = `workspace_setup_failed: setup ran ${setup.command} and it did not finish. The files are as saved and every tool works on them. Its output:\n${String(result.content).slice(-2000)}\n${setup.advice}`;
          }
        }
      } catch (error) {
        await sandboxes.close(executor);
        throw error;
      }

      if (design) {
        designSubmission = createDesignSubmission(
          workspace,
          (abortSignal) =>
            executor.command("check-app", [DESIGNS], abortSignal),
          (submission, abortSignal) =>
            fileDesignOption(capabilities, role, submission, abortSignal),
        );
      }
      return executor;
    } catch (error) {
      if (error instanceof WorkflowHttpError && error.refused) {
        throw new Error(
          `workspace_unprepared: the hub refused to prepare the workspace (${error.message}). No tool can read or save files here, and this will not succeed by trying again: stop and reply with what happened.`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  const sandboxes = createSandboxOpener({
    start: startSandbox,
    lookAgain: () => lookAgain,
    interrupted: (executor) => executor.interrupted(),
    dispose: (executor) => executor.dispose(),
  });
  const { open } = sandboxes;

  return {
    open,
    duringCall: sandboxes.duringCall,
    // An app's run works in the workspace it was given once the sandbox opened, never in its own
    // folder; a design's run works in its own.
    workspace: async (signal) => {
      await open(signal);
      if (lease) return lease.workspace;
      return realpath(toolCwd);
    },
    currentExecutor: sandboxes.current,
    repository: () => repository,
    declaredRun: () => declared,
    readOnlyPaths: () => readOnly,
    designSubmission: () => designSubmission,
    consumeSetupFailure: () => {
      const current = setupFailure;
      setupFailure = undefined;
      return current;
    },
    interrupted: () =>
      sandboxes.stoppedMidWork() || live?.interrupted() === true,
    markInterrupted: sandboxes.markStopped,
    install: createInstallQueue(() => installs),
    fileWorkspace: async (workspace, signal) => {
      if (lease?.mode === "read-only") throw new Error(READ_ONLY);
      return fileApp(
        capabilities,
        await resolveWorkflowProjectScope(capabilities, role, signal),
        workspace,
        signal,
      );
    },
    runDoneChecks: async ({ plugin, checks }, signal) => {
      await repository?.idle();
      const saved = repository?.status();
      if (saved === undefined) {
        return {
          unrun:
            "the workspace's app repository never opened, so none of its work is saved",
        };
      }
      if (saved.state === "failed") {
        return {
          unrun: `the workspace's latest version did not reach the project's app repository (${saved.error})`,
        };
      }
      try {
        const scope = await resolveWorkflowProjectScope(
          capabilities,
          role,
          signal,
        );
        const results = [];
        for (const check of checks) {
          const ran = CheckRan.assert(
            await workflowHttpJson({
              capabilities,
              handle: HUB_CREDENTIAL_HANDLE,
              path: `/api/tenants/${encodeURIComponent(scope.tenantId)}/projects/${encodeURIComponent(scope.projectId)}/check-runs`,
              body: { plugin, action: check },
              maxResponseBytes: DONE_CHECK_RESPONSE_BYTES,
              signal,
              timeoutMs: DONE_CHECK_CALL_MS,
            }),
          );
          if (!("result" in ran)) {
            return {
              unrun: `${plugin} ${check} keeps trying and has no result yet`,
            };
          }
          const { result, summary, evidence } = ran;
          results.push({ check, result, summary, evidence });
        }
        if (saved.commit === undefined) return { results };
        return { commit: saved.commit, results };
      } catch (error) {
        log.error("Running the done checks failed: {reason}", {
          reason: filingFailure(error),
          ...requestErrorMetadata(error),
        });
        return { unrun: filingFailure(error) };
      }
    },
    closeResources: async () => {
      await opened?.close(AbortSignal.timeout(VERSION_CLOSE_MS));
      designSubmission?.dispose();
    },
    disposeSandbox: async () => {
      await sandboxes.current()?.then(sandboxes.close, () => undefined);
    },
    releaseWorkspace: () =>
      releaseProjectWorkspace(toolCwd, sandboxes.stoppedMidWork()),
  };
}
