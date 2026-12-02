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

  async function startSandbox(signal: AbortSignal): Promise<BuildExecutor> {
    try {
      const scope = await resolveWorkflowProjectScope(
        capabilities,
        role,
        signal,
      );
      const workspace = await realpath(toolCwd);
      const declaredRole = CATALOG.role(role);
      if (!declaredRole) throw new Error(`role_unknown:${role}`);

      const run = appWorkspace && scope.run;
      if (run) declared = { run, page: true };
      else declared = undefined;

      let app: AppRepository | undefined;
      if (appWorkspace) {
        if (!opened) {
          opened = createAppRepository({
            workspace,
            access: (abortSignal) =>
              requestAppPushAccess(capabilities, scope, abortSignal),
            revoke: (abortSignal) =>
              revokeAppPushAccess(capabilities, scope, abortSignal),
            sign: signWithSidecarKey,
          });
        }
        app = opened;
      }

      let appPrep:
        | {
            repository: AppRepository;
            signal: AbortSignal;
            stack: typeof scope.stack;
            serves: boolean;
            kit: string;
          }
        | undefined;
      if (app && appWorkspace) {
        appPrep = {
          repository: app,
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

      repository = app;
      repository?.schedule("Start");

      if (design) readOnly = [INPUTS_DIRECTORY];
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

      const executor = await createPosixBuildExecutor(
        workspace,
        CODER_EXECUTION,
        scope.build,
        executorOptions,
      );

      try {
        const { setup } = prepared;
        if (setup) {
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
            await setup.done();
          } else {
            log.warn("Workspace setup failed: {command}", {
              command: setup.command,
            });
            markReady = setup.done;
            setupFailure = `workspace_setup_failed: setup ran ${setup.command} and it did not finish. The files are as saved and every tool works on them. Its output:\n${String(result.content).slice(-2000)}\n${setup.advice}`;
          }
        }
      } catch (error) {
        await executor.dispose();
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
    fileWorkspace: async (workspace, signal) =>
      fileApp(
        capabilities,
        await resolveWorkflowProjectScope(capabilities, role, signal),
        workspace,
        signal,
      ),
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
      await sandbox?.then(
        (executor) => executor.dispose(),
        () => undefined,
      );
    },
  };
}
