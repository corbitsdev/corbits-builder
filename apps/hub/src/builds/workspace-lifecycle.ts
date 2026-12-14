import { realpath } from "node:fs/promises";
import { getLogger } from "@corbits-builder/log";
import {
  openAppRepository,
  type AppRepository,
} from "@corbits-builder/app-repository";
import type { Workspace, WorkspaceInputs } from "@corbits-builder/plugin";
import type { DoneChecks } from "@corbits-builder/schemas/activity";
import type {
  ArtifactContent,
  ArtifactRef,
  CheckRan,
} from "@corbits-builder/schemas/artifact";
import type { DoneChecksCall } from "@corbits-builder/schemas/check-detail";
import type { ApprovedPackages } from "@corbits-builder/schemas/package-install";
import type {
  AppRun,
  SandboxToolchains,
} from "@corbits-builder/schemas/sandbox";
import type { PreparedDesignSubmission } from "../artifacts/design-draft.ts";
import { DONE_CHECK_HOLDS } from "../config/checks.ts";
import { DESIGNS } from "../config/design.ts";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { CODER_REGISTRY_HOSTS } from "../config/packages.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { requestErrorMetadata } from "../request-error.ts";
import {
  createWorkspaceVersions,
  START,
  type WorkspaceVersions,
} from "./workspace-versions.ts";
import { appContent } from "./app-snapshot.ts";
import {
  createDesignSubmission,
  type DesignSubmission,
} from "./design-submission.ts";
import {
  clearCommandProgress,
  noteCommandProgress,
  type Running,
} from "./posix-sandbox.ts";
import type { SandboxHostConfig } from "./sandbox-protocol.ts";
import { openSandbox, type Sandbox } from "./sandbox-client.ts";
import { prepareWorkspace, sharedBrowser } from "./starter.ts";
import { appReadOnly, toolSucceeded } from "./workspace-paths.ts";

const CODER_EXECUTION = {
  commandTimeoutMs: 120_000,
  maxToolResultBytes: 256 * 1024,
};
const SETUP_OUTPUT_CHARS = 2000;
const SETUP_PROGRESS = "installing the app's packages";
const SETUP_TIMEOUT_MS = 115_000;
const VERSION_CLOSE_MS = 15_000;

const log = getLogger(["corbits-builder", "hub", "workspace"]);

/** The run a slot's workspace is open for. */
export type SlotRun = {
  readonly runId: string;
  readonly projectId: string;
  readonly role: string;
  readonly slot: string;
};

/** What a workspace of a run's project is built with, as the project's settings and values say. */
export type BuildScope = {
  /** Whether the sandbox reaches any public host rather than only the npm registry. */
  readonly openNetwork: boolean;
  /** How the project's code prepares a fresh workspace, from the starter it began from. */
  readonly stack?: { readonly setup: string; readonly setupFailed: string };
  /** The project's stack.run, when it serves a program a person can open. */
  readonly run?: AppRun;
  /** Whether the run builds the project's code for the first time, which writes its checks. */
  readonly firstBuild: boolean;
  /** Who the app repository's versions are by. */
  readonly author: { readonly name: string; readonly email: string };
};

/** The filed design option a check_design pass filed; designChosen when the hub chose it as the design. */
export type FiledDesign = { artifact: ArtifactRef; designChosen?: true };

/**
 * What a workspace needs of the rest of the hub, called as functions. Composition supplies each
 * from the service that owns it.
 */
export interface BuildPorts {
  scope(run: SlotRun): Promise<BuildScope>;
  /** The current version of the project's document of one kind; undefined while none is filed. */
  document(run: SlotRun, kind: string): Promise<ArtifactContent | undefined>;
  /** The design theme a designer run's concept starts from, if it names one. */
  designTheme(
    run: SlotRun,
  ): Promise<Readonly<Record<string, string>> | undefined>;
  /** The draft an earlier designer run left for this run's concept, if any. */
  previousDesignDraft(
    run: SlotRun,
  ): Promise<Readonly<Record<string, string>> | undefined>;
  /** Files the app as the next version of the project's app document; answers its version. */
  fileApp(run: SlotRun, content: string): Promise<number>;
  fileDesignOption(
    run: SlotRun,
    submission: PreparedDesignSubmission,
  ): Promise<FiledDesign>;
  /** The packages the run installs without asking, from the project's approved documents. */
  approvedPackages(run: SlotRun): Promise<ApprovedPackages>;
  /** Runs one of a plugin's checks against the project's code as saved. */
  runCheck(
    run: SlotRun,
    plugin: string,
    check: string,
  ): Promise<typeof CheckRan.infer>;
}

/** What the agent working in the slot declares of its workspace. */
export type WorkspacePolicy = {
  readonly role: string;
  readonly workspace: Workspace;
  readonly inputs?: WorkspaceInputs | undefined;
};

/** What a reply's finish check reads of the workspace's last check. */
export type FinishState = {
  /** The finish check's last verdict in this run; undefined while it has not run. */
  readonly passed: boolean | undefined;
  /** Whether files changed after the check last passed. */
  readonly changedSinceCheck: boolean;
};

/** Runs each of a plugin's done checks in turn; unrun at the first that has no result. */
export async function runDoneChecks(
  runCheck: (plugin: string, check: string) => Promise<typeof CheckRan.infer>,
  { plugin, checks }: typeof DoneChecksCall.infer,
): Promise<DoneChecks> {
  try {
    const results = [];
    for (const check of checks) {
      const ran = await runCheck(plugin, check);
      if (!("result" in ran))
        return { unrun: DONE_CHECK_HOLDS.noResult(plugin, check) };
      const { result, summary, evidence } = ran;
      results.push({ check, result, summary, evidence });
    }
    return { results };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log.error("Running the done checks failed: {reason}", {
      reason,
      ...requestErrorMetadata(error),
    });
    return { unrun: reason };
  }
}

type Setup = NonNullable<Awaited<ReturnType<typeof prepareWorkspace>>["setup"]>;

export type WorkspaceSession = ReturnType<typeof createWorkspaceSession>;

/**
 * One slot's workspace while a run has it open: the sandbox host opened on its first tool call,
 * the background versions of its app, and what its tools learn along the way.
 */
export function createWorkspaceSession(options: {
  run: SlotRun;
  directory: string;
  home: string;
  repositoryDirectory: string;
  ports: BuildPorts;
  toolchains: SandboxToolchains;
  /** What the agent playing the run's role declares of its workspace. */
  policy: () => Promise<WorkspacePolicy | undefined>;
  /** Whether the run opens the slot for the first time, rather than again after a restart. */
  fresh: boolean;
}) {
  const { run, directory, ports } = options;
  let fresh = options.fresh;
  let policy: WorkspacePolicy | undefined;
  let sandbox: Promise<Sandbox> | undefined;
  let designSubmission: DesignSubmission | undefined;
  let versions: WorkspaceVersions | undefined;
  let setupFailure: string | undefined;
  let markReady: (() => Promise<void>) | undefined;
  let declared: Running | undefined;
  let readOnly: readonly string[] = [];
  let checked: boolean | undefined;
  let changedSinceCheck = false;
  let closed = false;
  let repository: Promise<AppRepository> | undefined;
  const openRepository = () => {
    repository ??= openAppRepository(options.repositoryDirectory);
    return repository;
  };

  const app = () => policy?.workspace.kind === "app";

  async function executorOptions(
    scope: BuildScope,
  ): Promise<SandboxHostConfig["options"]> {
    const workspace = policy!.workspace;
    const opened: SandboxHostConfig["options"] = {
      openNetwork: scope.openNetwork,
      allowedDomains: [],
      toolchains: options.toolchains,
      commands: { ...workspace.commands },
      commandModules: { ...workspace.commandModules },
      browser: workspace.kind === "app" && workspace.browser,
      app: workspace.kind === "app",
      readOnly: [...readOnly],
    };
    const browsers = await sharedBrowser();
    if (browsers !== undefined) opened.browsers = browsers;
    if (workspace.kind === "app") {
      opened.allowedDomains = [...CODER_REGISTRY_HOSTS];
      if (declared) opened.pageWatcher = workspace.pageWatcher;
    }
    return opened;
  }

  async function runSetup(executor: Sandbox, workspace: string, setup: Setup) {
    await noteCommandProgress(workspace, SETUP_PROGRESS);
    let result;
    try {
      result = await executor.run(
        {
          id: "workspace-setup",
          name: "run_shell",
          arguments: { command: setup.command, timeout_ms: SETUP_TIMEOUT_MS },
        },
        AbortSignal.timeout(SETUP_TIMEOUT_MS + 5_000),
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
    setupFailure = `workspace_setup_failed: setup ran ${setup.command} and it did not finish. The files are as saved and every tool works on them. Its output:\n${result.content.slice(-SETUP_OUTPUT_CHARS)}\n${setup.advice}`;
  }

  async function start(): Promise<Sandbox> {
    policy ??= await options.policy();
    if (!policy) throw new Error(`workspace_undeclared: ${run.role}`);
    const scope = await ports.scope(run);
    const workspace = await realpath(directory);
    const role = CATALOG.role(run.role);
    if (!role) throw new Error(`role_unknown:${run.role}`);
    declared = undefined;
    if (app() && scope.run) declared = { run: scope.run, page: true };

    if (app())
      versions ??= createWorkspaceVersions({
        workspace,
        repository: openRepository,
        author: scope.author,
      });
    const { setup } = await prepareWorkspace(
      role,
      workspace,
      (kind) => ports.document(run, kind),
      () => ports.designTheme(run),
      () => ports.previousDesignDraft(run),
      {
        app: app()
          ? { repository: await openRepository(), stack: scope.stack }
          : undefined,
        inputs: policy.inputs,
        fresh,
      },
    );
    fresh = false;
    versions?.schedule(START);

    readOnly = [INPUTS_DIRECTORY];
    if (app()) readOnly = await appReadOnly(workspace, scope.firstBuild);

    const executor = await openSandbox({
      workspace,
      limits: CODER_EXECUTION,
      options: await executorOptions(scope),
    });
    try {
      if (setup) await runSetup(executor, workspace, setup);
    } catch (error) {
      await executor.dispose();
      throw error;
    }
    if (!app())
      designSubmission = createDesignSubmission(
        workspace,
        (signal) => executor.command("check-app", [DESIGNS], signal),
        (submission) => ports.fileDesignOption(run, submission),
      );
    return executor;
  }

  async function open(): Promise<Sandbox> {
    try {
      return await start();
    } catch (error) {
      // A later call opens it again, since setup may have failed for a passing reason.
      sandbox = undefined;
      throw error;
    }
  }

  // A host that failed to open or has since exited is opened again; a live one is kept.
  async function reopen(previous: Promise<Sandbox>): Promise<Sandbox> {
    try {
      const current = await previous;
      if (current.alive()) return current;
    } catch {
      // The call that opened it was told why; this one tries again.
    }
    return open();
  }

  return {
    run,
    directory,
    home: options.home,

    /** The slot's sandbox, opened on the first call that needs it. */
    open(signal: AbortSignal): Promise<Sandbox> {
      if (closed) return Promise.reject(new Error("workspace_closed"));
      signal.throwIfAborted();
      if (sandbox === undefined) sandbox = open();
      else sandbox = reopen(sandbox);
      return sandbox;
    },
    current: () => sandbox,
    versions: () => versions,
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

    /** Records a finish check's verdict, or a change made after it. */
    noteCheck(passed: boolean) {
      checked = passed;
      changedSinceCheck = false;
    },
    noteChange() {
      if (checked) changedSinceCheck = true;
    },
    finish: (): FinishState => ({ passed: checked, changedSinceCheck }),

    /** Files the workspace as the next version of the project's app document. */
    fileWorkspace: async (workspace: string) =>
      ports.fileApp(run, await appContent(workspace)),

    approvedPackages: () => ports.approvedPackages(run),

    /**
     * The plugin's done checks on the project as saved, once the workspace's latest version reached
     * the app repository; unrun while it has not, so a run is never done on work main lacks.
     */
    async runDoneChecks(
      call: typeof DoneChecksCall.infer,
    ): Promise<DoneChecks> {
      await versions?.idle();
      const saved = versions?.status();
      if (saved === undefined)
        return {
          unrun:
            "the workspace's app repository never opened, so none of its work is saved",
        };
      if (saved.state === "failed")
        return {
          unrun: `the workspace's latest version did not reach the project's app repository (${saved.error})`,
        };
      const ran = await runDoneChecks(
        (plugin, check) => ports.runCheck(run, plugin, check),
        call,
      );
      if (!("results" in ran) || saved.commit === undefined) return ran;
      return { commit: saved.commit, ...ran };
    },

    /** Whether the workspace's latest work reached the app repository; a design's never goes there. */
    saved: () => versions === undefined || versions.saved(),

    /** Lets the latest version finish, then stops everything the sandbox runs. */
    async close() {
      if (closed) return;
      closed = true;
      await versions?.close(AbortSignal.timeout(VERSION_CLOSE_MS));
      designSubmission?.dispose();
      const opened = sandbox;
      sandbox = undefined;
      if (!opened) return;
      try {
        await (await opened).dispose();
      } catch {
        // The call that opened the sandbox already reported why it failed, and left nothing to stop.
      }
    },
  };
}
