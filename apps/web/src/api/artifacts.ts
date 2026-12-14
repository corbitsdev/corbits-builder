import { type } from "arktype";
import {
  ProductApiError,
  type PackageZipReviewerQuery,
} from "../client/index.ts";
import type { UserManual } from "@corbits-builder/schemas/artifact";
import { productClient, refusalBody } from "./transport.ts";
import { workspaceTenantId } from "./auth.ts";
import { ApiFailure } from "./types.ts";
import { wording } from "../config.ts";

const versionText = wording.appVersion;

export async function listProjectArtifacts(projectId: string) {
  const tenantId = await workspaceTenantId();
  return productClient().projectArtifacts(tenantId, projectId);
}

export async function readProjectPlan(projectId: string) {
  const tenantId = await workspaceTenantId();
  return productClient().projectPlan(tenantId, projectId);
}

const RefusalCode = type({ code: "string" });
const RefusalText = type({ text: "string" });

/** Changes a plan step as the person; a refusal throws with the server's own sentence. */
async function changePlanStep<T>(
  send: (
    client: ReturnType<typeof productClient>,
    tenantId: string,
  ) => Promise<T>,
): Promise<T> {
  const tenantId = await workspaceTenantId();
  try {
    return await send(productClient(), tenantId);
  } catch (cause) {
    const text = (await refusal(cause))?.text;
    if (text !== undefined) throw new Error(text);
    throw await readableFailure(cause);
  }
}

export const goAheadPlanStep = (projectId: string, stepId: string) =>
  changePlanStep((client, tenantId) =>
    client.goAheadPlanStep(tenantId, projectId, stepId),
  );

export async function readArtifact(
  projectId: string,
  artifactId: string,
  version?: number,
  signal?: AbortSignal,
) {
  const tenantId = await workspaceTenantId();
  return productClient().artifact(
    tenantId,
    projectId,
    artifactId,
    version,
    signal,
  );
}

async function nullWhenMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (cause) {
    if (cause instanceof ProductApiError && cause.response.status === 404)
      return null;
    throw cause;
  }
}

/** The live coder's acceptance checklist as it ticks items, or null until it has written one. */
export async function readAcceptance(projectId: string, signal?: AbortSignal) {
  const tenantId = await workspaceTenantId();
  const read = await nullWhenMissing(
    productClient().acceptance(tenantId, projectId, signal),
  );
  return read?.markdown ?? null;
}

/** The app's user manual with its pictures, or null until the coder has written one. */
export async function readUserManual(
  projectId: string,
  signal?: AbortSignal,
): Promise<UserManual | null> {
  const tenantId = await workspaceTenantId();
  return nullWhenMissing(productClient().manual(tenantId, projectId, signal));
}

/** The project's app as the person can open it: running at its own origin, starting, or why not. */
export async function readLiveApp(projectId: string, signal?: AbortSignal) {
  const tenantId = await workspaceTenantId();
  try {
    return await productClient().liveApp(tenantId, projectId, signal);
  } catch (cause) {
    throw await readableFailure(cause);
  }
}

/** Tells the server the project is open, so it runs the project's app; returns the app's state. */
export async function keepLiveApp(projectId: string, signal?: AbortSignal) {
  const tenantId = await workspaceTenantId();
  return productClient().keepLiveApp(tenantId, projectId, signal);
}

/** A server refusal's status, code and optional text; undefined for other failures. */
async function refusal(cause: unknown) {
  if (!(cause instanceof ProductApiError)) return undefined;
  const body = await refusalBody(cause);
  const parsedCode = RefusalCode(body);
  const parsedText = RefusalText(body);
  return {
    status: cause.response.status,
    code:
      parsedCode instanceof type.errors
        ? "no readable code"
        : parsedCode.code,
    text: parsedText instanceof type.errors ? undefined : parsedText.text,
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
export async function listAppVersions(projectId: string, signal?: AbortSignal) {
  const tenantId = await workspaceTenantId();
  return productClient().appVersions(tenantId, projectId, signal);
}

/**
 * The app version a download or export carries, with a note saying which it is and whether it is
 * current. While the newest coder run's workspace is on disk, a viewer who can manage the project
 * files it first, so it carries the code whether or not a check passed. With no coder run, or no
 * app in its workspace on disk, there is nothing to file and the server serves the saved app, which is
 * current. A viewer who cannot manage the project, a workspace on another machine, or a snapshot
 * that fails leaves the saved app, labeled as not current.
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
  const tenantId = await workspaceTenantId();
  try {
    const { artifact } = await productClient().snapshotApp(tenantId, projectId);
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
    return {
      ...(await productClient().downloadApp(tenantId, projectId, version)),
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
  const read = await productClient().projectValues(
    tenantId,
    projectId,
    keys,
    signal,
  );
  return read.values;
}

/** The person approves a filed document at the version they read. */
export async function approveDocument(
  projectId: string,
  artifactId: string,
  version: number,
) {
  const tenantId = await workspaceTenantId();
  return productClient().approveDocument(
    tenantId,
    projectId,
    artifactId,
    version,
  );
}

/** The file types the coordinator reads and how many and how large they may be. */
export async function acceptedMaterials(projectId: string) {
  const tenantId = await workspaceTenantId();
  return productClient().acceptedMaterials(tenantId, projectId);
}

/** Files each file as a material and mails them to the coordinator with the message. */
export async function attachMaterials(
  projectId: string,
  files: readonly File[],
  message?: string,
) {
  const tenantId = await workspaceTenantId();
  return productClient().attachMaterials(tenantId, projectId, files, message);
}

export async function packageZipUrl(
  projectId: string,
  version: number,
): Promise<string> {
  const tenantId = await workspaceTenantId();
  return productClient().packageZipUrl(tenantId, projectId, version);
}

export async function downloadPackageZip(
  projectId: string,
  version: number,
  signalOrReviewer?: AbortSignal | PackageZipReviewerQuery,
  signal?: AbortSignal,
) {
  const tenantId = await workspaceTenantId();
  return productClient().downloadPackageZip(
    tenantId,
    projectId,
    version,
    signalOrReviewer,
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
) {
  await productClient().runPluginAction(await workspaceTenantId(), projectId, {
    plugin,
    action,
    input,
  });
}
