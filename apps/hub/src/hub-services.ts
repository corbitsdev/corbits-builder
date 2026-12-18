// HubServices and the hub features both the routes and the worker's tools call, built once per
// process: the hub's (app.ts) on its own node, an external worker's (worker.ts) on its node.
import { resolve } from "node:path";
import { type } from "arktype";
import { eq } from "drizzle-orm";
import {
  createEnvKeyCipher,
  createVault,
  type CredentialCipher,
  type Vault,
} from "@corbits-builder/credential-vault";
import { getLogger } from "@corbits-builder/log";
import { declaredRun } from "@corbits-builder/plugin";
import type { Project } from "@corbits-builder/plugin-host/coordinator";
import type { RunControl } from "@corbits-builder/run-control";
import { PACKAGE_INSTALL_TOOL } from "@corbits-builder/schemas/package-install";
import { DiscoverContext } from "@corbits-builder/schemas/plan";
import type { SandboxToolchains } from "@corbits-builder/schemas/sandbox";
import type { InferenceDeltaSink } from "@corbits-builder/worker-host";
import { ensureInstallRoot, tenantChainIds } from "./access/index.ts";
import { enabledConnections } from "./credentials/model-providers.ts";
import { approvedPackages } from "./artifacts/approvals.ts";
import { createAppBuilds } from "./artifacts/app-build.ts";
import { createArtifactService } from "./artifacts/service.ts";
import {
  createProjectWorkspaces,
  type ProjectWorkspaces,
} from "./builds/project-workspace.ts";
import {
  runDoneChecks,
  type BuildPorts,
} from "./builds/workspace-lifecycle.ts";
import {
  frozenModelChoice,
  modelProvider,
  tierBinding,
} from "./config/models.ts";
import { opensNetwork } from "./config/preferences.ts";
import { createCredentialsForRun } from "./credentials/for-run.ts";
import { createServerKeys } from "./credentials/server-keys.ts";
import type { Database } from "./db/index.ts";
import { project } from "./db/schema.ts";
import type { HubEnvironment } from "./environment.ts";
import { errorMetadata } from "./request-error.ts";
import { HOST_PRINCIPAL, type Actor } from "./lib/actor.ts";
import type { LiveApps } from "./live-app/runner.ts";
import { createPlanService } from "./plans/service.ts";
import { createRunPlan } from "./plans/run-plan.ts";
import { projectPluginSettings } from "./plugins/availability.ts";
import {
  agentWorkspace,
  CATALOG,
  roleModel,
  seedsStarter,
} from "./plugins/catalog.ts";
import { createChecks } from "./plugins/checks.ts";
import { createCommandRunner } from "./builds/command-runner.ts";
import { withPluginHint } from "./plugins/tools.ts";
import {
  HUB_AUTHOR,
  readAppRepository,
  saveAppFolder,
} from "./projects/app-repository.ts";
import { COORDINATOR } from "./projects/coordinator-role.ts";
import { createCoordinators } from "./projects/coordinators.ts";
import { createDelegation } from "./projects/delegation.ts";
import { RequestError } from "./http/errors.ts";
import { projectModelChoice, projectModels } from "./projects/model-choice.ts";
import { createProjectAccess } from "./projects/project-access.ts";
import { createProjectRuns } from "./projects/project-runs.ts";
import { createRunActivity } from "./projects/run-activity.ts";
import { projectSession } from "./projects/project-session.ts";
import { projectPort } from "./projects/project-port.ts";
import { createStandingApprovals } from "./runs/standing-approvals.ts";
import { createModelBinding } from "./inference/model-binding.ts";
import { modelDirectory } from "./settings/custom-providers.ts";
import { loadSettings } from "./settings/policy.ts";
import { readProjectValues } from "./values/project-values.ts";
import { createRunValues } from "./values/run-values.ts";
import { mergeProjectValues, readStoredValues } from "./values/store.ts";
import type { HubServices } from "./services.ts";
import type { AgentWorkerServices } from "./worker/index.ts";
import { resumeConversation, specialistRef } from "./worker/directors.ts";
import type {
  HostPorts,
  ServerKeyOwner as RunKeyOwner,
} from "./worker/tools/ports.ts";

const log = getLogger(["corbits-builder", "hub"]);

export type HubComposition = Awaited<ReturnType<typeof createHubServices>>;

// A document target read_artifact names is a kind ("prd", "design_option") or an artifact id.
const DOCUMENT_KIND = /^[a-z_]+$/u;

const notFiled = (error: unknown) =>
  error instanceof RequestError && error.status === 404;

async function orUndefined<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (notFiled(error)) return undefined;
    throw error;
  }
}

/**
 * HubServices and the hub features both the routes and the worker's tools call, on one database and
 * RunControl. The hub passes its own node's control; an external worker passes its node's.
 */
export async function createHubServices(
  env: HubEnvironment,
  core: {
    db: Database;
    runs: RunControl;
    access: HubServices["access"];
    deltas: InferenceDeltaSink;
  },
  extras: {
    liveApps?: LiveApps;
    toolReplay?: string | undefined;
  } = {},
) {
  const { db, runs, access, deltas } = core;
  const dataDir = env.HUB_DATA_DIR;
  const cipher: CredentialCipher = createEnvKeyCipher(
    env.CREDENTIAL_ENCRYPTION_KEY,
  );
  const vault: Vault = createVault({ db: db.db, cipher });
  const installRootId = await ensureInstallRoot(db.db);

  const projectTenant = async (projectId: string) => {
    const [row] = await db.db
      .select({ tenantId: project.tenantId })
      .from(project)
      .where(eq(project.id, projectId));
    if (!row) throw new RequestError(404, "project_not_found");
    return row.tenantId;
  };
  // What the hub does in a project on no one's behalf, scoped to that project's runs.
  const hostActor = async (projectId: string): Promise<Actor> => ({
    kind: "host",
    id: HOST_PRINCIPAL,
    tenantId: await projectTenant(projectId),
  });
  // A run acts in its project's own tenant, as its workspace's sandbox does.
  const asRun = async (runId: string, projectId: string): Promise<Actor> => ({
    kind: "run",
    id: runId,
    tenantId: await projectTenant(projectId),
  });

  const coordinators = createCoordinators({
    db,
    runs,
    access,
    resumeHistory: resumeConversation,
    hint: async (projectId, content) =>
      withPluginHint(
        env.PLUGIN_HINT,
        content,
        await projectPluginSettings(db.db, projectId),
      ),
    chooseModel: async (projectId, userId) =>
      projectModelChoice(db.db, await projectModels(db.db, projectId), userId),
  });
  const delegation = createDelegation({
    db,
    runs,
    access,
    resumeHistory: resumeConversation,
    specialistRef,
  });

  const toolchains: SandboxToolchains = {
    paths: env.SANDBOX_TOOLCHAIN_PATHS,
    dataDir: resolve(dataDir),
  };
  // oxlint-disable-next-line corbits-builder/no-tool-replay
  if (extras.toolReplay) toolchains.replay = extras.toolReplay;

  // The ports below call artifacts and checks, built further down, only when a run calls.
  const buildPorts: BuildPorts = {
    async scope(run) {
      const tenantId = await projectTenant(run.projectId);
      const { preferences } = await loadSettings(
        db.db,
        tenantId,
        run.projectId,
      );
      const values = await readStoredValues(db.db, run.projectId);
      const starterName = values["stack.starter"];
      const starter =
        typeof starterName === "string"
          ? CATALOG.appStarters.get(starterName)
          : undefined;
      const declared = declaredRun(values);
      // A stack.run that is not a run serves nothing, so the coder still starts and can report one.
      if (declared instanceof type.errors)
        log.warn("The project's stack.run is not a run: {issues}", {
          projectId: run.projectId,
          issues: declared.summary,
        });
      const action = await delegation.actionOf(run.runId);
      return {
        openNetwork: opensNetwork(preferences.value),
        ...(starter
          ? {
              stack: {
                setup: starter.setup,
                setupFailed: starter.setupFailed,
              },
            }
          : {}),
        ...(declared === undefined || declared instanceof type.errors
          ? {}
          : { run: declared }),
        firstBuild: action !== undefined && seedsStarter(action),
        author: HUB_AUTHOR,
      };
    },
    document: async (run, kind) =>
      orUndefined(async () =>
        artifacts.read(await asRun(run.runId, run.projectId), run.projectId, {
          kind,
        }),
      ),
    designTheme: async (run) =>
      (
        await orUndefined(async () =>
          artifacts.runDesignTheme(
            await asRun(run.runId, run.projectId),
            run.projectId,
          ),
        )
      )?.files,
    previousDesignDraft: async (run) =>
      (
        await orUndefined(async () =>
          artifacts.previousDesignDraft(
            await asRun(run.runId, run.projectId),
            run.projectId,
          ),
        )
      )?.files,
    async fileApp(run, content) {
      const { artifact } = await artifacts.write(
        await asRun(run.runId, run.projectId),
        run.projectId,
        { kind: "app", title: "App", content },
      );
      return artifact.version;
    },
    // Filed as the designer's own write of its concept's option.
    fileDesignOption: async (run, { title, content }) =>
      artifacts.write(await asRun(run.runId, run.projectId), run.projectId, {
        kind: "design_option",
        title,
        content,
      }),
    async approvedPackages(run) {
      const installsFreely = await approvals.standing(
        run.runId,
        run.projectId,
        PACKAGE_INSTALL_TOOL,
      );
      return approvedPackages(
        db.db,
        await projectTenant(run.projectId),
        installsFreely,
      );
    },
    runCheck: async (run, plugin, check) =>
      checkAsRun(await asRun(run.runId, run.projectId), run.projectId, {
        plugin,
        action: check,
      }),
  };
  const opened = createProjectWorkspaces({
    dataDir,
    ports: buildPorts,
    toolchains,
    role: (name) => CATALOG.role(name),
    policy: agentWorkspace,
  });
  // A run that saved its work moved the app repository's main, which makes checks stale.
  const workspaces: ProjectWorkspaces = {
    ...opened,
    async close(run, outcome) {
      await opened.close(run, outcome);
      // A failed rerun costs one check's freshness, never the process: an unhandled rejection
      // stops it.
      if (outcome.saved)
        void (async () => {
          try {
            await checks.pushed(run.projectId);
          } catch (error) {
            log.error("Rerunning the project's checks failed", {
              projectId: run.projectId,
              ...errorMetadata(error),
            });
          }
        })();
    },
  };

  const approvals = createStandingApprovals({ db, tenantOf: projectTenant });

  const services: HubServices = {
    db,
    runs,
    dataDir,
    access,
    coordinators,
    delegation,
    credentials: {
      forRun: createCredentialsForRun({
        db: db.db,
        vault,
        catalog: CATALOG,
      }),
    },
    models: createModelBinding({ db: db.db, vault }),
    workspaces,
    deltas,
    approvals,
  };

  const grants = createProjectAccess({ db, access });
  const activity = createRunActivity(runs);
  const projectRuns = createProjectRuns({
    services,
    grants,
    activity,
    hubNote: coordinators.hubNote,
  });
  const artifacts = createArtifactService({
    services,
    grants,
    projectRuns,
    appRepository: {
      async main(projectId) {
        const main = await readAppRepository(dataDir, projectId);
        if (!main) return undefined;
        return main.app
          ? { commit: main.commit, app: { bundle: main.app.bundle } }
          : { commit: main.commit };
      },
      saveFolder: (projectId, folder, files) =>
        saveAppFolder(dataDir, { projectId, folder, files }),
    },
    // What the coordinator's model takes as input, from the provider its role is bound to.
    async coordinatorInputs(projectId) {
      const tenantId = await projectTenant(projectId);
      const directory = await modelDirectory(
        db.db,
        await enabledConnections(db.db, await tenantChainIds(db.db, tenantId)),
      );
      const { models } = await loadSettings(db.db, tenantId, projectId);
      const choice = frozenModelChoice(directory, models.value);
      if (!choice) return [];
      const binding = tierBinding(directory, choice, roleModel(COORDINATOR));
      return modelProvider(directory, binding.provider)?.capabilities ?? [];
    },
    ...(extras.liveApps ? { liveApps: extras.liveApps } : {}),
  });
  const commands = createCommandRunner();
  const checks = createChecks({
    db: db.db,
    toolchains,
    artifacts,
    commands,
    tell: async (by, projectId, content) => {
      if (by.kind === "person") await projectRuns.tell(by, projectId, content);
      else await coordinators.hubNote(projectId, content);
    },
  });
  const appBuilds = createAppBuilds({
    db,
    grants,
    artifacts,
    commands,
    toolchains,
  });
  const merge = (
    projectId: string,
    values: Readonly<Record<string, unknown>>,
  ) => mergeProjectValues(db.db, projectId, values);
  const runValues = createRunValues({ merge, artifacts, runs: projectRuns });
  const plans = createPlanService({
    db,
    grants,
    runs: projectRuns,
    checks,
    tell: (actor, projectId, note) => projectRuns.tell(actor, projectId, note),
  });
  const runPlan = createRunPlan({
    service: plans,
    artifacts,
    runs: projectRuns,
  });
  const serverKeys = createServerKeys(db.db, cipher, {
    allowPrivateAddresses: env.SSH_ALLOW_PRIVATE_ADDRESSES,
  });

  // A check a run waits on: its result goes to the run, not to the coordinator as a note.
  const checkAsRun = (
    caller: Actor,
    projectId: string,
    check: { plugin: string; action: string; input?: unknown },
  ) =>
    checks.run(caller, projectId, check, {
      triggeredBy: `run:${caller.id}`,
      waited: true,
    });

  const keyOwner = async (owner: RunKeyOwner) => ({
    ...owner,
    tenantId: await projectTenant(owner.projectId),
  });

  const host: HostPorts = {
    projects: {
      coordinatorProject: (scope, callId): Project<never> =>
        projectSession(
          { delegation, catalog: CATALOG, dataDir },
          {
            projectId: scope.projectId,
            parentRunId: scope.run.runId,
            callId,
            actor: scope.actor,
          },
          projectPort(
            {
              artifacts,
              runs: projectRuns,
              checks,
              plans,
              runPlan,
              runCheck: checkAsRun,
              hasCredential: async (projectId, name) =>
                (await vault.resolve(
                  await tenantChainIds(db.db, await projectTenant(projectId)),
                  name,
                )) !== undefined,
            },
            () => asRun(scope.run.runId, scope.projectId),
            scope.projectId,
          ),
        ) as never,
      discoverContext: async (scope) =>
        DiscoverContext.assert(
          await runPlan.discoverContext(
            await asRun(scope.run.runId, scope.projectId),
            scope.projectId,
          ),
        ),
    },
    documents: {
      list: async (scope) =>
        artifacts.list(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
        ),
      read: async (scope, target, at) =>
        artifacts.read(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
          {
            ...(DOCUMENT_KIND.test(target)
              ? { kind: target }
              : { artifactId: target }),
            ...(at === undefined ? {} : { version: at }),
          },
        ),
      file: async (scope, artifact) =>
        (
          await artifacts.write(
            await asRun(scope.run.runId, scope.projectId),
            scope.projectId,
            artifact,
          )
        ).artifact,
    },
    values: {
      read: async (scope, names) =>
        runValues.read(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
          names,
        ),
      selections: async (scope, names) =>
        readProjectValues(
          names,
          await artifacts.projectState(
            await asRun(scope.run.runId, scope.projectId),
            scope.projectId,
          ),
          CATALOG.values,
        ),
      save: async (scope, saved) =>
        runValues.save(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
          {
            values: saved,
          },
        ),
    },
    app: {
      files: async (scope) =>
        orUndefined(async () =>
          artifacts.appFiles(
            await asRun(scope.run.runId, scope.projectId),
            scope.projectId,
          ),
        ),
      build: async (scope, paths, signal) =>
        appBuilds.build(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
          paths,
          signal,
        ),
      saveFolder: async (scope, folder, files) => {
        const saved = await artifacts.saveAppFolder(
          await asRun(scope.run.runId, scope.projectId),
          scope.projectId,
          folder,
          files,
        );
        return { version: String(saved.version) };
      },
    },
    serverKeys: {
      key: async (owner, name) => serverKeys.key(await keyOwner(owner), name),
      state: async (owner, name) =>
        serverKeys.state(await keyOwner(owner), name),
      bind: async (owner, name, server) =>
        serverKeys.bind(await keyOwner(owner), name, server),
      revoke: async (owner, name) =>
        serverKeys.revoke(await keyOwner(owner), name),
    },
  };

  const worker: AgentWorkerServices = {
    ...services,
    checks: {
      // A run with a workspace open is checked once its work reached the app repository.
      async run(run, projectId, call) {
        const session = workspaces.sessionOf(run.runId);
        if (session) return session.runDoneChecks(call);
        const caller = await asRun(run.runId, projectId);
        return runDoneChecks(
          (plugin, action) => checkAsRun(caller, projectId, { plugin, action }),
          call,
        );
      },
    },
    host,
    codingWorkspaces: workspaces,
    ssh: { allowPrivateAddresses: env.SSH_ALLOW_PRIVATE_ADDRESSES },
  };

  return {
    services,
    worker,
    installRootId,
    vault,
    cipher,
    grants,
    projectRuns,
    artifacts,
    checks,
    plans,
    merge,
    serverKeys,
    hostActor,
    close: () => workspaces.closeAll(),
  };
}
