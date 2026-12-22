import {
  MATERIAL_KIND,
  MaterialReceipt,
} from "@corbits-builder/schemas/artifact";
import type {
  AcceptanceChecklist,
  AcceptedMaterials,
  AppSnapshotReceipt,
  AppVersionList,
  ArtifactContent,
  DocumentApprovalReceipt,
  FailedRun,
  InFlightRun,
  LiveApp,
  ProjectValues,
  UserManual,
} from "@corbits-builder/schemas/artifact";
import type { PlanView } from "@corbits-builder/schemas/plan";
import {
  apiFetch,
  apiRequest,
  downloadArchive,
  ProductApiError,
  projectPath,
  refusalBody,
  serverUrl,
} from "./transport.ts";
import { workspaceTenantId } from "./auth.ts";
import {
  ApiFailure,
  parseRefusal,
  type PackageZipReviewerQuery,
  type ProjectArtifact,
} from "./types.ts";
import { wording } from "../config.ts";

const versionText = wording.appVersion;

export async function listProjectArtifacts(
  projectId: string,
  signal?: AbortSignal,
): Promise<{
  artifacts: ProjectArtifact[];
  inFlight: InFlightRun[];
  failed: FailedRun[];
}> {
  const tenantId = await workspaceTenantId();
  const root = projectPath(tenantId, projectId);
  const list = await apiRequest<
    Awaited<ReturnType<typeof listProjectArtifacts>>
  >(`${root}/artifacts`, signal);
  return {
    ...list,
    artifacts: list.artifacts.map((item) =>
      item.kind === MATERIAL_KIND
        ? {
            ...item,
            materialUrl: serverUrl(
              `${root}/materials/${encodeURIComponent(item.artifactId)}?v=${String(item.version)}`,
            ),
          }
        : item,
    ),
  };
}

export async function readProjectPlan(
  projectId: string,
  signal?: AbortSignal,
): Promise<PlanView> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/plan`, signal);
}

export async function readArtifact(
  projectId: string,
  artifactId: string,
  version?: number,
  signal?: AbortSignal,
): Promise<typeof ArtifactContent.infer> {
  const tenantId = await workspaceTenantId();
  const query =
    version === undefined
      ? ""
      : `?${new URLSearchParams({ version: String(version) })}`;
  return apiRequest(
    `${projectPath(tenantId, projectId)}/artifacts/${encodeURIComponent(artifactId)}${query}`,
    signal,
  );
}

/** The live coder's acceptance checklist as it ticks items, or null until it has written one. */
export async function readAcceptance(projectId: string, signal?: AbortSignal) {
  const tenantId = await workspaceTenantId();
  const read = await apiRequest<AcceptanceChecklist | null>(
    `${projectPath(tenantId, projectId)}/acceptance`,
    signal,
  );
  return read?.markdown ?? null;
}

/** The app's user manual with its pictures, or null until the coder has written one. */
export async function readUserManual(
  projectId: string,
  signal?: AbortSignal,
): Promise<UserManual | null> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/manual`, signal);
}

/** The project's app as the person can open it: running at its own origin, starting, or why not. */
export async function readLiveApp(
  projectId: string,
  signal?: AbortSignal,
): Promise<LiveApp> {
  const tenantId = await workspaceTenantId();
  try {
    return await apiRequest(`${projectPath(tenantId, projectId)}/app`, signal);
  } catch (cause) {
    throw await readableFailure(cause);
  }
}

/** Tells the server the project is open, so it runs the project's app; returns the app's state. */
export async function keepLiveApp(
  projectId: string,
  signal?: AbortSignal,
): Promise<LiveApp> {
  const tenantId = await workspaceTenantId();
  return apiRequest(
    `${projectPath(tenantId, projectId)}/app/keep-alive`,
    signal,
    {},
  );
}

/** A server refusal's status, code and optional text; undefined for other failures. */
async function refusal(cause: unknown) {
  if (!(cause instanceof ProductApiError)) return undefined;
  const { code, text } = parseRefusal(await refusalBody(cause));
  return {
    status: cause.response.status,
    code: code ?? "no readable code",
    text,
  };
}

export async function readableFailure(cause: unknown): Promise<unknown> {
  if (cause instanceof ApiFailure) return cause;
  const failure = await refusal(cause);
  if (failure)
    return new ApiFailure(
      {
        code: failure.code,
        message: versionText.refusals[failure.code] ?? versionText.refused,
        correlationId: "-",
        retryable: false,
      },
      failure.status,
    );
  if (cause instanceof SyntaxError)
    return new ApiFailure({
      code: "unreadable_response",
      message: versionText.unreadable,
      correlationId: "-",
      retryable: false,
    });
  return cause;
}

/** Every filed app version, newest first, and whether this viewer can snapshot the code now. */
export async function listAppVersions(
  projectId: string,
  signal?: AbortSignal,
): Promise<AppVersionList> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/app/versions`, signal);
}

/**
 * The app version a download or export carries, with a note saying which it is and whether it is
 * current. While the newest coder run's workspace is on disk, a viewer who can manage the project
 * files it first, so it carries the code whether or not a check passed. With no coder run, or no
 * app in its workspace on disk, there is nothing to file and the server serves the saved app, which is
 * current. A viewer who cannot manage the project, a workspace on another machine, a folder whose
 * coder's work is unfinished, or a snapshot that fails leaves the saved app, labeled as not current.
 */
export async function currentAppVersion(
  projectId: string,
): Promise<{ version?: number; note: string; current: boolean }> {
  const { snapshot } = await listAppVersions(projectId);
  if (!snapshot.ready) {
    if (snapshot.code === "forbidden")
      return { note: versionText.forbidden, current: false };
    return { note: versionText.saved, current: true };
  }
  if (snapshot.held) return { note: versionText.held, current: false };
  const tenantId = await workspaceTenantId();
  try {
    const { artifact, held } = await apiRequest<AppSnapshotReceipt>(
      `${projectPath(tenantId, projectId)}/app/snapshot`,
      undefined,
      {},
    );
    if (held) return { note: versionText.held, current: false };
    return {
      version: artifact.version,
      note: versionText.current(artifact.version),
      current: true,
    };
  } catch (cause) {
    const failure = await refusal(cause);
    if (!failure) throw cause;
    return {
      note: versionText.failed,
      current: false,
    };
  }
}

/** The app version currentAppVersion names, as a zip, with its note and whether it is current. */
export async function downloadApp(projectId: string) {
  try {
    const { version, note, current } = await currentAppVersion(projectId);
    const tenantId = await workspaceTenantId();
    const query =
      version === undefined
        ? ""
        : `?${new URLSearchParams({ version: String(version) })}`;
    return {
      ...(await downloadArchive(
        `${projectPath(tenantId, projectId)}/app/archive${query}`,
        "app.zip",
      )),
      note,
      current,
    };
  } catch (cause) {
    throw await readableFailure(cause);
  }
}

/** The named project values as stored, null where the project has none yet. */
export async function readProjectValues(
  projectId: string,
  keys: readonly string[],
  signal?: AbortSignal,
) {
  const tenantId = await workspaceTenantId();
  const read = await apiRequest<ProjectValues>(
    `${projectPath(tenantId, projectId)}/values?${new URLSearchParams({ keys: keys.join(",") })}`,
    signal,
  );
  return read.values;
}

/** The person approves a filed document at the version they read. */
export async function approveDocument(
  projectId: string,
  artifactId: string,
  version: number,
): Promise<DocumentApprovalReceipt> {
  const tenantId = await workspaceTenantId();
  return apiRequest(
    `${projectPath(tenantId, projectId)}/artifacts/${encodeURIComponent(artifactId)}/approval`,
    undefined,
    { version },
  );
}

/** The file types the coordinator reads and how many and how large they may be. */
export async function acceptedMaterials(
  projectId: string,
): Promise<AcceptedMaterials> {
  const tenantId = await workspaceTenantId();
  return apiRequest(`${projectPath(tenantId, projectId)}/materials/accepted`);
}

/**
 * Files each file as a material and tells the project session, unless `deliver` is false: then the
 * answer that names the files does.
 */
export async function attachMaterials(
  projectId: string,
  files: readonly File[],
  message?: string,
  options?: { deliver?: boolean },
): Promise<MaterialReceipt> {
  const tenantId = await workspaceTenantId();
  const body = new FormData();
  for (const file of files) body.append("file", file);
  if (message !== undefined) body.append("message", message);
  if (options?.deliver === false) body.append("deliver", "false");
  const response = await apiFetch(
    `${projectPath(tenantId, projectId)}/materials`,
    { method: "POST", body },
  );
  return MaterialReceipt.assert(await response.json());
}

function packageSlug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "package"
  );
}

export async function packageZipUrl(
  projectId: string,
  version: number,
): Promise<string> {
  const tenantId = await workspaceTenantId();
  return serverUrl(
    `${projectPath(tenantId, projectId)}/packages/${encodeURIComponent(String(version))}/zip`,
  );
}

export async function downloadPackageZip(
  projectId: string,
  version: number,
  signalOrReviewer?: AbortSignal | PackageZipReviewerQuery,
  maybeSignal?: AbortSignal,
) {
  const tenantId = await workspaceTenantId();
  const isSignal =
    signalOrReviewer instanceof AbortSignal || signalOrReviewer === undefined;
  const reviewer = isSignal ? undefined : signalOrReviewer;
  const signal = isSignal ? signalOrReviewer : maybeSignal;
  const params = new URLSearchParams();
  if (reviewer?.name) params.set("reviewerName", reviewer.name);
  if (reviewer?.persona) params.set("persona", reviewer.persona);
  const query = params.size === 0 ? "" : `?${params.toString()}`;
  const fallback = reviewer?.name?.trim()
    ? `${packageSlug(projectId)}-approval-package-for-${packageSlug(reviewer.name)}-${packageSlug(reviewer.persona ?? "reviewer")}.zip`
    : `package-v${String(version)}.zip`;
  return downloadArchive(
    `${projectPath(tenantId, projectId)}/packages/${encodeURIComponent(String(version))}/zip${query}`,
    fallback,
    signal,
  );
}

export async function downloadApprovalPackageZip(
  projectId: string,
  version: number,
  reviewer?: PackageZipReviewerQuery,
  signal?: AbortSignal,
): Promise<File> {
  const { filename, archive } = await downloadPackageZip(
    projectId,
    version,
    reviewer,
    signal,
  );
  return new File([archive], filename, { type: "application/zip" });
}

export async function runPluginAction(
  projectId: string,
  plugin: string,
  action: string,
  input: object,
): Promise<void> {
  const tenantId = await workspaceTenantId();
  await apiRequest(
    `${projectPath(tenantId, projectId)}/plugins/${encodeURIComponent(plugin)}/actions/${encodeURIComponent(action)}`,
    undefined,
    { input },
  );
}
