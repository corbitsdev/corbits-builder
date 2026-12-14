import type { MaterialReceipt } from "@corbits-builder/schemas/artifact";
import type { StoredPlan } from "@corbits-builder/schemas/plan";
import {
  ProductApiError,
  projectPath,
  type ClientDeps,
  type ProductApiClient,
} from "./shared";

async function downloadArchive(
  deps: ClientDeps,
  path: string,
  fallback: string,
  signal?: AbortSignal,
) {
  const { baseUrl, headers, fetchRequest, options } = deps;
  const response = await fetchRequest(
    new Request(new URL(path, baseUrl).href, {
      headers,
      cache: "no-store",
      credentials: options.credentials ?? "same-origin",
      ...(signal ? { signal } : {}),
    }),
  );
  if (!response.ok) throw new ProductApiError(response);
  const disposition = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]*)"/i.exec(disposition)?.[1];
  const filename =
    encoded === undefined ? (plain ?? fallback) : decodeURIComponent(encoded);
  return { filename, archive: await response.blob() };
}

function buildReadArtifactMethods(deps: ClientDeps): Pick<
  ProductApiClient,
  | "artifact"
  | "projectArtifacts"
  | "projectActivity"
  | "decidedApprovals"
  | "acceptance"
  | "manual"
> {
  const { request } = deps;
  return {
    artifact(tenantId, projectId, artifactId, version, signal) {
      const query =
        version === undefined
          ? ""
          : `?${new URLSearchParams({ version: String(version) })}`;
      return request(
        `${projectPath(tenantId, projectId)}/artifacts/${encodeURIComponent(artifactId)}${query}`,
        signal,
      );
    },
    projectArtifacts: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/artifacts`, signal),
    projectActivity: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/activity`, signal),
    decidedApprovals: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/approvals`, signal),
    acceptance: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/acceptance`, signal),
    manual: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/manual`, signal),
  };
}

function buildLiveAppMethods(deps: ClientDeps): Pick<
  ProductApiClient,
  | "liveApp"
  | "keepLiveApp"
  | "snapshotApp"
  | "appVersions"
  | "downloadApp"
  | "exportProjectArchive"
> {
  const { request } = deps;
  return {
    liveApp: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/app`, signal),
    keepLiveApp: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/app/keep-alive`, signal, {}),
    snapshotApp: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/app/snapshot`, signal, {}),
    appVersions: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/app/versions`, signal),
    downloadApp(tenantId, projectId, version, signal) {
      const query =
        version === undefined
          ? ""
          : `?${new URLSearchParams({ version: String(version) })}`;
      return downloadArchive(
        deps,
        `${projectPath(tenantId, projectId)}/app/archive${query}`,
        "app.zip",
        signal,
      );
    },
    exportProjectArchive(tenantId, projectId, sections, version, signal) {
      const params = new URLSearchParams({
        ...(sections === undefined ? {} : { sections: sections.join(",") }),
        ...(version === undefined ? {} : { version: String(version) }),
      });
      const query = params.size === 0 ? "" : `?${params}`;
      return downloadArchive(
        deps,
        `${projectPath(tenantId, projectId)}/export/archive${query}`,
        "project.zip",
        signal,
      );
    },
  };
}

function buildPlanMethods(deps: ClientDeps): Pick<
  ProductApiClient,
  | "projectPlan"
  | "runPluginAction"
  | "declinePlanStep"
  | "stopRun"
  | "restorePlanStep"
  | "goAheadPlanStep"
  | "setPlanStepAskFirst"
  | "projectValues"
  | "approveDocument"
  | "chooseDesign"
> {
  const { request } = deps;
  const stepPost = (
    tenantId: string,
    projectId: string,
    stepId: string,
    action: string,
    body: unknown,
    signal?: AbortSignal,
  ) =>
    request<StoredPlan>(
      `${projectPath(tenantId, projectId)}/plan/steps/${encodeURIComponent(stepId)}/${action}`,
      signal,
      body,
      "POST",
    );
  return {
    projectPlan: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/plan`, signal),
    async runPluginAction(tenantId, projectId, run, signal) {
      await request(
        `${projectPath(tenantId, projectId)}/plugins/${encodeURIComponent(run.plugin)}/actions/${encodeURIComponent(run.action)}`,
        signal,
        { input: run.input },
      );
    },
    declinePlanStep: (t, p, s, signal) => stepPost(t, p, s, "decline", {}, signal),
    stopRun: (tenantId, projectId, runId, signal) =>
      request(
        `${projectPath(tenantId, projectId)}/runs/${encodeURIComponent(runId)}/stop`,
        signal,
        {},
        "POST",
      ),
    restorePlanStep: (t, p, s, signal) => stepPost(t, p, s, "undecline", {}, signal),
    goAheadPlanStep: (t, p, s, signal) => stepPost(t, p, s, "go", {}, signal),
    setPlanStepAskFirst: (t, p, s, askFirst, signal) =>
      stepPost(t, p, s, "ask-first", { askFirst }, signal),
    projectValues: (tenantId, projectId, keys, signal) =>
      request(
        `${projectPath(tenantId, projectId)}/values?${new URLSearchParams({ keys: keys.join(",") })}`,
        signal,
      ),
    approveDocument: (tenantId, projectId, artifactId, version, signal) =>
      request(
        `${projectPath(tenantId, projectId)}/artifacts/${encodeURIComponent(artifactId)}/approval`,
        signal,
        { version },
      ),
    chooseDesign: (tenantId, projectId, input, signal) =>
      request(`${projectPath(tenantId, projectId)}/design-choice`, signal, input),
  };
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

function buildMaterialAndPackageMethods(deps: ClientDeps): Pick<
  ProductApiClient,
  | "acceptedMaterials"
  | "attachMaterials"
  | "removeMaterial"
  | "packageZipUrl"
  | "downloadPackageZip"
> {
  const { request, baseUrl, headers, fetchRequest, options } = deps;
  return {
    acceptedMaterials: (tenantId, projectId, signal) =>
      request(`${projectPath(tenantId, projectId)}/materials/accepted`, signal),
    removeMaterial: (tenantId, projectId, artifactId, signal) =>
      request(
        `${projectPath(tenantId, projectId)}/materials/${encodeURIComponent(artifactId)}`,
        signal,
        null,
        "DELETE",
      ),
    async attachMaterials(tenantId, projectId, files, message, signal) {
      const body = new FormData();
      for (const file of files) body.append("file", file);
      if (message !== undefined) body.append("message", message);
      const response = await fetchRequest(
        new Request(
          new URL(`${projectPath(tenantId, projectId)}/materials`, baseUrl).href,
          {
            method: "POST",
            headers,
            body,
            cache: "no-store",
            credentials: options.credentials ?? "same-origin",
            ...(signal ? { signal } : {}),
          },
        ),
      );
      if (!response.ok) throw new ProductApiError(response);
      return (await response.json()) as MaterialReceipt;
    },
    packageZipUrl: (tenantId, projectId, version) =>
      new URL(
        `${projectPath(tenantId, projectId)}/packages/${encodeURIComponent(String(version))}/zip`,
        baseUrl,
      ).href,
    downloadPackageZip(tenantId, projectId, version, signalOrReviewer, maybeSignal) {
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
        deps,
        `${projectPath(tenantId, projectId)}/packages/${encodeURIComponent(String(version))}/zip${query}`,
        fallback,
        signal,
      );
    },
  };
}

export function buildArtifactsMethods(deps: ClientDeps) {
  return {
    ...buildReadArtifactMethods(deps),
    ...buildLiveAppMethods(deps),
    ...buildPlanMethods(deps),
    ...buildMaterialAndPackageMethods(deps),
  };
}
