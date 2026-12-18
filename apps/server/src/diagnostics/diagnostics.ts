import {
  DebugBundleRequest,
  ProjectDiagnostics,
  WorkspaceDiagnostics,
  type RunDiagnostics,
} from "@corbits-builder/schemas/diagnostics";
import { EXPORT_SECTIONS } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { personOf, requireWorkspaceChange } from "../auth/auth.ts";
import { isSingleUserMode } from "../auth/local-session.ts";
import {
  json,
  readJsonBody,
  Refused,
  refuse,
  requireParam,
  type Router,
} from "../auth/router.ts";
import type { Core, CoreRunDiagnostics, RunLog } from "../core/runtime.ts";
import type { PluginCredentials } from "../credentials/plugin-credentials.ts";
import type { Vault } from "../credentials/vault.ts";
import { env, ISOLATION_MODE } from "../db/environment.ts";
import type { ProjectRecord, Store } from "../db/store.ts";
import { CATALOG, isDirectorPlugin } from "../plugins/catalog.ts";
import { isTurnedOff } from "../plugins/settings.ts";
import {
  projectDataFromModuleState,
  readExistingProjectData,
  type ProjectData,
} from "../projects/project.ts";
import { isPrivateValue } from "../projects/session.ts";
import { projectArchive } from "../projects/transfer.ts";
import { WORDING } from "../projects/wording.ts";
import type { Settings } from "../settings/settings.ts";
import { buildInfo } from "./build-info.ts";
import { debugBundleResponse } from "./bundle.ts";
import { scrubber, type Scrub } from "./scrub.ts";
import { serverErrors } from "./server-errors.ts";

export type DiagnosticsDeps = {
  store: Store;
  settings: Settings;
  vault: Vault;
  credentials: PluginCredentials;
  dataDirectory: string;
  core: Core;
};

// A saved value reaches a log as an agent wrote it: a string as it is, anything else as JSON, and
// each string inside it on its own, as when a tool prints just the link it holds.
function writtenForms(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || value === undefined) return [];
  return [
    JSON.stringify(value),
    ...(typeof value === "object"
      ? Object.values(value).flatMap(writtenForms)
      : []),
  ];
}

/**
 * The private values saved in each of the workspace's projects, such as a claim link. A server
 * error or a run log can quote any project's, so a project's diagnostics scrub them all.
 */
async function privateProjectValues(
  deps: DiagnosticsDeps,
  tenantId: string,
): Promise<string[]> {
  const projects = deps.store.state.projects.filter(
    (record) => record.tenantId === tenantId,
  );
  const saved = await Promise.all(
    projects.map(
      async ({ projectId }) =>
        (await readExistingProjectData(projectId, deps.core)).values,
    ),
  );
  return saved.flatMap((values) =>
    Object.entries(values)
      .filter(([name]) => isPrivateValue(name))
      .flatMap(([, value]) => writtenForms(value)),
  );
}

/** Every secret and private value the server knows, which no diagnostics answer may carry. */
async function secretScrub(
  deps: DiagnosticsDeps,
  tenantId: string,
): Promise<Scrub> {
  return scrubber([
    ...(await deps.vault.secretValues()),
    ...(await deps.credentials.issuedSecrets()),
    ...[env.BETTER_AUTH_SECRET, env.CREDENTIAL_ENCRYPTION_KEY].filter(
      (value) => value !== undefined,
    ),
    ...(await privateProjectValues(deps, tenantId)),
  ]);
}

function configuration(
  deps: DiagnosticsDeps,
  tenantId: string,
  userId: string | undefined,
  profileId: string | null,
): WorkspaceDiagnostics["configuration"] {
  const catalog = deps.settings.catalog(tenantId);
  const profile = deps.settings
    .profiles(tenantId, userId)
    .find((candidate) => candidate.id === profileId);
  return {
    profile: profileId,
    roles:
      profile === undefined
        ? []
        : catalog.roles.map((role) => ({
            role: role.id,
            tier: role.tier,
            ...profile.tiers[role.tier],
          })),
    isolation: ISOLATION_MODE,
    credentials: [
      ...catalog.providers.map((provider) => ({
        name: `model:${provider.id}`,
        set: provider.connections.some(
          (connection) =>
            connection.credentialSet || connection.keyless === true,
        ),
      })),
      ...CATALOG.credentials.map((credential) => ({
        name: `plugin:${credential.name}`,
        set: deps.credentials.has(tenantId, credential.name),
      })),
    ],
    userSecrets: deps.vault.data.userSecrets.filter(
      (secret) => secret.tenantId === tenantId,
    ).length,
  };
}

// The Builder run a child director works for: its key is the project and that run's id.
function withAgent(
  run: CoreRunDiagnostics,
  projectId: string,
  data: ProjectData,
): RunDiagnostics {
  const { childKey, ...rest } = run;
  const builderRunId = childKey?.startsWith(`${projectId}/`)
    ? childKey.slice(projectId.length + 1)
    : undefined;
  const record = data.runs.find((each) => each.runId === builderRunId);
  return record === undefined
    ? rest
    : {
        ...rest,
        agent: {
          runId: record.runId,
          plugin: record.plugin,
          action: record.action,
          role: record.role,
          status: record.status,
        },
      };
}

/** What the form reads where it was opened: the workspace, or one of its projects. */
type Diagnosis = {
  snapshot: WorkspaceDiagnostics | ProjectDiagnostics;
  // Inside a project: its record and state, and each of its runs' whole log.
  project?: ProjectLogs;
};

type ProjectLogs = {
  record: ProjectRecord;
  data: ProjectData;
  coordinatorRunId: string | null;
  logs: readonly RunLog[];
};

/**
 * The server as a workspace sees it: build, plugins, settings' shape and recent failures; inside a
 * project, also where its runs are and what each did last.
 */
async function diagnose(
  deps: DiagnosticsDeps,
  tenantId: string,
  userId: string | undefined,
  record: ProjectRecord | undefined,
): Promise<Diagnosis> {
  const pluginSettings = deps.settings.pluginSettings(tenantId);
  const profileId =
    record?.profile ?? deps.settings.profileFor(tenantId, userId) ?? null;
  const workspace: WorkspaceDiagnostics = {
    capturedAt: new Date().toISOString(),
    tenantId,
    build: buildInfo(),
    // The installed plugins: a ready-made plan is one of a plugin's offers, with no version of its own.
    plugins: CATALOG.plugins
      .filter(isDirectorPlugin)
      .map(({ builder: { handle } }) => ({
        handle,
        version: CATALOG.versions.get(handle) ?? null,
        enabled: !isTurnedOff(pluginSettings, handle),
      })),
    configuration: configuration(deps, tenantId, userId, profileId),
    serverErrors: serverErrors.for(tenantId, isSingleUserMode()),
  };
  if (record === undefined) return { snapshot: workspace };
  const { core } = deps;
  const { projectId } = record;
  const [state, coordinatorRunId = null, logs] = await Promise.all([
    core.readSnapshotByProject(projectId),
    core.findProjectRun(projectId),
    core.readRunLogs(projectId),
  ]);
  const data = projectDataFromModuleState(state.state);
  const lastAt = (run: RunDiagnostics) => run.lastEvent?.at ?? "";
  return {
    snapshot: {
      ...workspace,
      project: {
        projectId,
        status: record.status,
        coordinatorRunId,
        openQuestions: state.openQuestions.map((question) => question.id),
        valuesSet: Object.entries(data.values)
          .filter(([, value]) => value !== null && value !== undefined)
          .map(([key]) => key)
          .sort(),
        runs: logs
          .map((log) => withAgent(log.summary, projectId, data))
          .sort((a, b) =>
            a.runId === coordinatorRunId
              ? -1
              : b.runId === coordinatorRunId
                ? 1
                : lastAt(a).localeCompare(lastAt(b)),
          ),
      },
    },
    project: { record, data, coordinatorRunId, logs },
  };
}

/** The project's export with every section, as the Export menu makes it, or why it failed. */
async function projectExport(
  core: Core,
  { record, data }: ProjectLogs,
  dataDirectory: string,
) {
  try {
    return await projectArchive(
      core,
      record,
      data,
      dataDirectory,
      EXPORT_SECTIONS,
      undefined,
    );
  } catch (cause) {
    if (cause instanceof Error) return cause;
    throw cause;
  }
}

/**
 * Diagnostics a developer asks a person for, where the form was opened: the snapshot to paste, and
 * the debug bundle, which inside a project adds every run's log and the project's export.
 */
export function mountDiagnostics(router: Router, deps: DiagnosticsDeps) {
  const { store } = deps;
  const read = (request: Request, params: Record<string, string>) => {
    const tenantId = params["tenantId"] ?? "";
    const projectId = params["projectId"];
    const record =
      projectId === undefined
        ? undefined
        : store.state.projects.find(
            (each) =>
              each.tenantId === tenantId && each.projectId === projectId,
          );
    if (projectId !== undefined && record === undefined)
      throw new Refused(404, "project_not_found", WORDING.projectMissing);
    return diagnose(deps, tenantId, personOf(store, request)?.id, record);
  };

  for (const at of [
    "/api/tenants/:tenantId/diagnostics",
    "/api/tenants/:tenantId/projects/:projectId/diagnostics",
  ]) {
    router.get(at, async (request, params) => {
      const { snapshot } = await read(request, params);
      const checked =
        "project" in snapshot
          ? ProjectDiagnostics.assert(snapshot)
          : WorkspaceDiagnostics.assert(snapshot);
      // A failure message can quote what a request carried, so even the snapshot is scrubbed.
      const scrub = await secretScrub(deps, snapshot.tenantId);
      return json(JSON.parse(scrub.text(JSON.stringify(checked))));
    });

    // The bundle holds every run's whole log: only someone who may change the workspace packs it.
    router.post(`${at}/bundle`, async (request, params) => {
      requireWorkspaceChange(
        store,
        request,
        requireParam(params, "tenantId"),
        WORDING.debugBundleDenied,
      );
      const { snapshot, project } = await read(request, params);
      const body = DebugBundleRequest(await readJsonBody(request));
      if (body instanceof type.errors)
        return refuse(400, "invalid_debug_bundle_request", body.summary);
      return debugBundleResponse({
        request: body,
        snapshot,
        scrub: await secretScrub(deps, snapshot.tenantId),
        project: project && {
          ...project,
          files: await projectExport(deps.core, project, deps.dataDirectory),
        },
      });
    });
  }
}
