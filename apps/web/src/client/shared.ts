import type {
  ExportSection,
  ProjectExport,
  ProjectImportReceipt,
  ProjectLifecycleReceipt,
  ProjectMutation,
  ProjectMutationReceipt,
  ProjectShipReceipt,
  ProjectSummaryList,
  ProjectView,
} from "@corbits-builder/schemas/project";
import type {
  AcceptanceChecklist,
  AcceptedMaterials,
  AppSnapshotReceipt,
  AppVersionList,
  ArtifactContent,
  DecidedApprovalList,
  DesignChoice,
  DesignChoiceReceipt,
  DocumentApprovalReceipt,
  FailedRun,
  InFlightRun,
  LiveApp,
  MaterialReceipt,
  MaterialRemovedReceipt,
  ProjectValues,
  UserManual,
} from "@corbits-builder/schemas/artifact";
import type { ProjectActivity } from "@corbits-builder/schemas/activity";
import type { PlanView, StoredPlan } from "@corbits-builder/schemas/plan";
import type {
  LiveRunStates,
  ProjectStatus,
} from "@corbits-builder/schemas/project-status";
import type {
  CredentialsClientMethods,
  PackageZipReviewerQuery,
  ProductApiClientOptions,
  ProjectArtifact,
  ProjectImportOptions,
  SettingsAndTenantClientMethods,
} from "./types";

export type {
  ApiKeySending,
  PackageZipReviewerQuery,
  ProductApiClientOptions,
  ProjectArtifact,
  ProjectImportOptions,
  TenantRoleView,
  Workspace,
} from "./types";

export type ProductApiClient = CredentialsClientMethods &
  SettingsAndTenantClientMethods &
  Readonly<{
    projectArtifacts(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<{
      artifacts: ProjectArtifact[];
      inFlight: InFlightRun[];
      failed: FailedRun[];
    }>;
    projectActivity(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<ProjectActivity>;
    decidedApprovals(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<DecidedApprovalList>;
    project(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<ProjectView>;
    projects(
      tenantId: string,
      query?: { status?: "active" | "archived" | "all" },
      signal?: AbortSignal,
    ): Promise<typeof ProjectSummaryList.infer>;
    archiveProject(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<typeof ProjectLifecycleReceipt.infer>;
    restoreProject(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<typeof ProjectLifecycleReceipt.infer>;
    shipProject(
      tenantId: string,
      projectId: string,
      shipped: boolean,
      signal?: AbortSignal,
    ): Promise<ProjectShipReceipt>;
    startProjectCoordinator(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<{ started: boolean }>;
    projectNextStep(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<ProjectStatus>;
    projectRunStates(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<LiveRunStates>;
    mutateProject(
      tenantId: string,
      projectId: string,
      mutation: ProjectMutation,
      signal?: AbortSignal,
    ): Promise<typeof ProjectMutationReceipt.infer>;
    versionProject(
      tenantId: string,
      sourceProjectId: string,
      input: { title: string },
      signal?: AbortSignal,
    ): Promise<typeof ProjectMutationReceipt.infer>;
    exportProject(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<ProjectExport>;
    importProject(
      tenantId: string,
      options: ProjectImportOptions,
      signal?: AbortSignal,
    ): Promise<ProjectImportReceipt>;
    artifact(
      tenantId: string,
      projectId: string,
      artifactId: string,
      version?: number,
      signal?: AbortSignal,
    ): Promise<typeof ArtifactContent.infer>;
    acceptance(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<AcceptanceChecklist>;
    manual(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<UserManual>;
    liveApp(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<LiveApp>;
    keepLiveApp(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<LiveApp>;
    snapshotApp(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<AppSnapshotReceipt>;
    appVersions(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<AppVersionList>;
    downloadApp(
      tenantId: string,
      projectId: string,
      version?: number,
      signal?: AbortSignal,
    ): Promise<{ filename: string; archive: Blob }>;
    exportProjectArchive(
      tenantId: string,
      projectId: string,
      sections?: readonly ExportSection[],
      version?: number,
      signal?: AbortSignal,
    ): Promise<{ filename: string; archive: Blob }>;
    projectPlan(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<PlanView>;
    runPluginAction(
      tenantId: string,
      projectId: string,
      run: { plugin: string; action: string; input: object },
      signal?: AbortSignal,
    ): Promise<void>;
    declinePlanStep(
      tenantId: string,
      projectId: string,
      stepId: string,
      signal?: AbortSignal,
    ): Promise<StoredPlan>;
    stopRun(
      tenantId: string,
      projectId: string,
      runId: string,
      signal?: AbortSignal,
    ): Promise<{ runId: string }>;
    restorePlanStep(
      tenantId: string,
      projectId: string,
      stepId: string,
      signal?: AbortSignal,
    ): Promise<StoredPlan>;
    goAheadPlanStep(
      tenantId: string,
      projectId: string,
      stepId: string,
      signal?: AbortSignal,
    ): Promise<StoredPlan>;
    setPlanStepAskFirst(
      tenantId: string,
      projectId: string,
      stepId: string,
      askFirst: boolean,
      signal?: AbortSignal,
    ): Promise<StoredPlan>;
    projectValues(
      tenantId: string,
      projectId: string,
      keys: readonly string[],
      signal?: AbortSignal,
    ): Promise<ProjectValues>;
    approveDocument(
      tenantId: string,
      projectId: string,
      artifactId: string,
      version: number,
      signal?: AbortSignal,
    ): Promise<DocumentApprovalReceipt>;
    chooseDesign(
      tenantId: string,
      projectId: string,
      input: DesignChoice,
      signal?: AbortSignal,
    ): Promise<DesignChoiceReceipt>;
    acceptedMaterials(
      tenantId: string,
      projectId: string,
      signal?: AbortSignal,
    ): Promise<AcceptedMaterials>;
    attachMaterials(
      tenantId: string,
      projectId: string,
      files: readonly File[],
      message?: string,
      signal?: AbortSignal,
    ): Promise<MaterialReceipt>;
    removeMaterial(
      tenantId: string,
      projectId: string,
      artifactId: string,
      signal?: AbortSignal,
    ): Promise<MaterialRemovedReceipt>;
    packageZipUrl(tenantId: string, projectId: string, version: number): string;
    downloadPackageZip(
      tenantId: string,
      projectId: string,
      version: number,
      signalOrReviewer?: AbortSignal | PackageZipReviewerQuery,
      signal?: AbortSignal,
    ): Promise<{ filename: string; archive: Blob }>;
  }>;

export type ClientDeps = {
  request: <T>(
    path: string,
    signal?: AbortSignal,
    mutation?: unknown,
    method?: "POST" | "PATCH" | "DELETE",
  ) => Promise<T>;
  baseUrl: URL;
  headers: Headers;
  fetchRequest: (request: Request) => Promise<Response>;
  options: ProductApiClientOptions;
};

export class ProductApiError extends Error {
  constructor(readonly response: Response) {
    super(response.statusText);
    this.name = "ProductApiError";
  }
}

export function tenantPath(tenantId: string): string {
  return `/api/tenants/${encodeURIComponent(tenantId)}`;
}

export function projectPath(tenantId: string, projectId: string): string {
  return `${tenantPath(tenantId)}/projects/${encodeURIComponent(projectId)}`;
}
