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
import type { WorkflowProjectScope } from "@corbits-builder/schemas/installed-workflows";
import { CHECK_MS, CheckRan } from "@corbits-builder/schemas/artifact";
import { fileDesignOption } from "../artifacts/design-tools.ts";
import { DESIGN_PREVIEW_SHOTS, DESIGNS } from "../config/design.ts";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { CODER_REGISTRY_HOSTS } from "../config/packages.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { requestErrorMetadata } from "../request-error.ts";
import { readWorkflowChildEnvironment } from "../workflows/environment.ts";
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
import { macosXcodeProfile } from "@corbits-builder/sandbox/xcode";
import { workspaceHoldsApp } from "./app-workspace.ts";
import {
  claimKeptWorkspace,
  keepWorkspace,
  keptWorkspacePath,
} from "./project-workspace.ts";
import { prepareWorkspace, sharedBrowser } from "./starter.ts";
import {
  appReadOnly,
  filingFailure,
  toolSucceeded,
} from "./workspace-paths.ts";

const CODER_EXECUTION = {
  commandTimeoutMs: 120_000,
  maxToolResultBytes: 256 * 1024,
};
const DONE_CHECK_CALL_MS =
  CHECK_MS + COMMAND_SECONDS * 1000 + COMMAND_GRACE_MS + 15_000;
const DONE_CHECK_RESPONSE_BYTES = 65_536;
const SETUP_OUTPUT_CHARS = 2000;
const SETUP_PROGRESS = "installing the app's packages";
const SETUP_TIMEOUT_MS = 115_000;
const VERSION_CLOSE_MS = 15_000;

const log = getLogger(["corbits-builder", "hub", "sidecar-coding-tools"]);

export const AppWorkspaceConfig = type({
  "+": "reject",
  kind: "'app'",
  commands: { "[string]": "string" },
  commandModules: { "[string]": "string" },
  pageWatcher: "string",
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

export type BuildExecutor = Awaited<
  ReturnType<typeof createPosixBuildExecutor>
>;

type Setup = NonNullable<Awaited<ReturnType<typeof prepareWorkspace>>["setup"]>;

export type WorkspaceSession = {
  open: (signal: AbortSignal) => Promise<BuildExecutor>;
  currentExecutor: () => Promise<BuildExecutor> | undefined;
  repository: () => AppRepository | undefined;
  declaredRun: () => Running | undefined;
  readOnlyPaths: () => readonly string[];
  designSubmission: () => DesignSubmission | undefined;
  consumeSetupFailure: () => string | undefined;
  markSetupReady: () => Promise<void>;
  fileWorkspace: (workspace: string, signal: AbortSignal) => Promise<number>;
  runDoneChecks: (
    input: typeof DoneChecksCall.infer,
    signal: AbortSignal,
  ) => Promise<DoneChecks>;
  closeResources: () => Promise<void>;
  disposeSandbox: () => Promise<void>;
};

export type WorkspaceSessionOptions = {
  role: string;
  toolCwd: string;
  capabilities: RuntimeCapabilities;
  workspace: WorkspaceConfig;
  hasBrowser: boolean;
  inputs: WorkspaceInputs | undefined;
  previewImages?: boolean | undefined;
  // A macOS agent's commands also get Xcode's access; the agent declares it, so it only runs on a Mac.
  runtime?: "posix" | "macos" | undefined;
};

// Owns lazy workspace preparation, sandbox lifecycle, app repository versioning, and teardown.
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
    runtime,
  } = options;
  const design = config.kind === "design";
  let appWorkspace: AppWorkspaceConfig | undefined;
  if (config.kind === "app") appWorkspace = config;

  let sandbox: Promise<BuildExecutor> | undefined;
  let designSubmission: DesignSubmission | undefined;
  let repository: AppRepository | undefined;
  // Kept from the start of setup so teardown during setup still closes and revokes tokens.
  let opened: AppRepository | undefined;
  let setupFailure: string | undefined;
  let markReady: (() => Promise<void>) | undefined;
  let declared: Running | undefined;
  let readOnly: readonly string[] = [];
  let kept: string | undefined;

  async function claimProjectWorkspace(
    workspace: string,
    scope: WorkflowProjectScope,
  ) {
    if (!appWorkspace) return;
    const { SIDECAR_DATA_DIR: dataDir } = readWorkflowChildEnvironment();
    if (dataDir === undefined) return;
    kept = keptWorkspacePath(dataDir, scope.projectId);
    // A sandbox opened again after a failed open already holds this run's files.
    if (await workspaceHoldsApp(workspace)) return;
    await claimKeptWorkspace(kept, workspace);
  }

  function openRepository(workspace: string, scope: WorkflowProjectScope) {
    opened ??= createAppRepository({
      workspace,
      access: (signal) => requestAppPushAccess(capabilities, scope, signal),
      revoke: (signal) => revokeAppPushAccess(capabilities, scope, signal),
      sign: signWithSidecarKey,
    });
    return opened;
  }

  function appPreparation(
    workspace: string,
    scope: WorkflowProjectScope,
    signal: AbortSignal,
  ) {
    if (!appWorkspace) return undefined;
    return {
      repository: openRepository(workspace, scope),
      signal,
      stack: scope.stack,
    };
  }

  async function executorOptions(scope: WorkflowProjectScope) {
    const options: Parameters<typeof createPosixBuildExecutor>[3] = {
      openNetwork: scope.openNetwork,
      allowedDomains: [],
      toolchains: scope.toolchains,
      commands: config.commands,
      commandModules: config.commandModules,
      browser: hasBrowser,
      app: !design,
      browsers: await sharedBrowser(),
      readOnly,
    };
    if (!design) options.allowedDomains = CODER_REGISTRY_HOSTS;
    if (declared && appWorkspace)
      options.pageWatcher = appWorkspace.pageWatcher;
    if (runtime === "macos") options.platformProfile = macosXcodeProfile();
    return options;
  }

  async function runSetup(
    executor: BuildExecutor,
    workspace: string,
    setup: Setup,
    signal: AbortSignal,
  ) {
    await noteCommandProgress(workspace, SETUP_PROGRESS);
    let result: ToolResult;
    try {
      result = await executor.run(
        {
          id: "workspace-setup",
          name: "run_shell",
          arguments: { command: setup.command, timeout: SETUP_TIMEOUT_MS },
        },
        signal,
      );
    } finally {
      await clearCommandProgress(workspace);
    }
    if (toolSucceeded(result)) {
      await setup.done();
      return;
    }
    log.warn("Workspace setup failed: {command}", { command: setup.command });
    markReady = setup.done;
    setupFailure = `workspace_setup_failed: setup ran ${setup.command} and it did not finish. The files are as saved and every tool works on them. Its output:\n${String(result.content).slice(-SETUP_OUTPUT_CHARS)}\n${setup.advice}`;
  }

  async function openSandbox(signal: AbortSignal): Promise<BuildExecutor> {
    const scope = await resolveWorkflowProjectScope(capabilities, role, signal);
    const workspace = await realpath(toolCwd);
    const declaredRole = CATALOG.role(role);
    if (!declaredRole) throw new Error(`role_unknown:${role}`);

    declared = undefined;
    if (appWorkspace && scope.run) declared = { run: scope.run, page: true };

    await claimProjectWorkspace(workspace, scope);
    const { setup } = await prepareWorkspace(
      declaredRole,
      workspace,
      (kind) => readFiledDocument(capabilities, scope, kind, signal),
      () => readRunDesignTheme(capabilities, scope, signal),
      () => readPreviousDesignDraft(capabilities, scope, signal),
      { app: appPreparation(workspace, scope, signal), inputs },
    );
    repository = opened;
    repository?.schedule("Start");

    readOnly = [INPUTS_DIRECTORY];
    if (!design) readOnly = await appReadOnly(workspace, scope.firstBuild);

    const posixOptions = await executorOptions(scope);
    const executor = await createPosixBuildExecutor(
      workspace,
      CODER_EXECUTION,
      scope.build,
      posixOptions,
    );
    try {
      if (setup) await runSetup(executor, workspace, setup, signal);
    } catch (error) {
      await executor.dispose();
      throw error;
    }

    if (design) {
      const previewImages = options.previewImages ?? false;
      const checkArgs = previewImages
        ? [
            ...DESIGN_PREVIEW_SHOTS.map((shot) => `${shot.flag}=${shot.path}`),
            DESIGNS,
          ]
        : [DESIGNS];
      designSubmission = createDesignSubmission(
        workspace,
        (abortSignal) => executor.command("check-app", checkArgs, abortSignal),
        (submission, abortSignal) =>
          fileDesignOption(capabilities, role, submission, abortSignal),
        { previewImages },
      );
    }
    return executor;
  }

  async function startSandbox(signal: AbortSignal): Promise<BuildExecutor> {
    try {
      return await openSandbox(signal);
    } catch (error) {
      // Allow a subsequent call to retry opening if setup failed transiently.
      sandbox = undefined;
      if (error instanceof WorkflowHttpError && error.refused) {
        throw new Error(
          `workspace_unprepared: the hub refused to prepare the workspace (${error.message}). No tool can read or save files here, and this will not succeed by trying again: stop and reply with what happened.`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  return {
    open: (signal) => {
      if (!sandbox) sandbox = startSandbox(signal);
      return sandbox;
    },
    currentExecutor: () => sandbox,
    repository: () => repository,
    declaredRun: () => declared,
    readOnlyPaths: () => readOnly,
    designSubmission: () => designSubmission,
    consumeSetupFailure: () => {
      const current = setupFailure;
      setupFailure = undefined;
      return current;
    },
    markSetupReady: async () => {
      if (!markReady) return;
      await markReady();
      markReady = undefined;
    },
    fileWorkspace: async (workspace, signal) => {
      const scope = await resolveWorkflowProjectScope(
        capabilities,
        role,
        signal,
      );
      return fileApp(capabilities, scope, workspace, signal);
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
      if (!sandbox) return;
      let executor: BuildExecutor;
      try {
        executor = await sandbox;
      } catch {
        // The tool call that opened the sandbox already reported why it failed, and left nothing to dispose.
        return;
      }
      await executor.dispose();
      // Keep the workspace only when the latest version reached the hub so the next run starts clean.
      if (kept === undefined || repository?.status().state !== "current")
        return;
      try {
        const workspace = await realpath(toolCwd);
        await keepWorkspace(workspace, kept);
      } catch (error) {
        log.warn(
          "Keeping the project workspace failed",
          requestErrorMetadata(error),
        );
      }
    },
  };
}
