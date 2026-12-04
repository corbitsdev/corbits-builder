import type { PreferenceRegistry } from "@corbits-builder/schemas/preferences";
import type { PluginSettingsList } from "@corbits-builder/schemas/plugin-settings";
import type {
  CustomProviderCreate,
  CustomProviderReceipt,
  CustomProviderUpdate,
  ModelCatalog,
  ModelLoginPlugin,
  ProviderTest,
  ProviderTestResult,
} from "@corbits-builder/schemas/models";
import type {
  PersonServerKeyState,
  PluginCredentials,
  PluginSignInDisconnected,
  PluginSignInStarted,
  PluginSignInState,
  ServerAddress,
  ServerKeyIssue,
  SettingsSave,
  SettingsRecord,
  SettingsReceipt,
} from "@corbits-builder/schemas/settings";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import type { CredentialResponse } from "@intx/types";
import type {
  ExportSection,
  ProjectExport,
  ProjectImportReceipt,
  ProjectMutation,
  ProjectMutationReceipt,
  ProjectSummaryList,
  ProjectLifecycleReceipt,
  ProjectShipReceipt,
  ProjectView,
} from "@corbits-builder/schemas/project";
import type {
  AcceptanceChecklist,
  AcceptedMaterials,
  UserManual,
  AppSnapshotReceipt,
  AppVersionList,
  ArtifactContent,
  ArtifactListItem,
  DecidedApprovalList,
  DesignDraft,
  DesignThemeList,
  DesignChoice,
  DesignChoiceReceipt,
  DesignTweaks,
  DesignTweaksReceipt,
  DocumentApprovalReceipt,
  FailedRun,
  InFlightRun,
  LiveApp,
  MaterialReceipt,
  MaterialRemovedReceipt,
  ProjectValues,
} from "@corbits-builder/schemas/artifact";
import type {
  ApprovalRound,
  ApprovalRoundList,
  RecordReviewerDecision,
  StartApprovalRound,
  TriageDecisionInput,
} from "@corbits-builder/schemas/approval-round";
import type {
  ProjectActivity,
  RunSteps,
} from "@corbits-builder/schemas/activity";
import type { PlanView, StoredPlan } from "@corbits-builder/schemas/plan";
import type {
  LiveRunStates,
  ProjectStatus,
} from "@corbits-builder/schemas/project-status";
import type {
  ConversationMessage,
  ConversationReceipt,
  ConversationEvents,
  GivenQuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import type {
  CreateInvitation,
  Invitation,
  InvitationCreation,
  InvitationList,
} from "@corbits-builder/schemas/invitation";

export type ProductApiClientOptions = Readonly<{
  baseUrl: string | URL;
  headers?: ConstructorParameters<typeof Headers>[0];
  credentials?: Request["credentials"];
  fetch?: (request: Request) => Promise<Response>;
}>;

/** A native approval park: the tool call awaiting a human and its arguments. */
export type NativeApproval = {
  id: string;
  anchorRunId: string;
  status: string;
  toolDefinition: Record<string, unknown>;
  toolArguments: Record<string, unknown>;
  createdAt: string;
};

/** "always" turns the ask into a standing grant for the rest of the run (AUTH.md). */
export type ApprovalScope = "once" | "always";

export type PackageZipReviewerQuery = {
  roundId?: string;
  reviewerId?: string;
  name?: string;
  persona?: string;
};

/** One row of the artifact list route: the current version of a project document. */
export type ProjectArtifact = ArtifactListItem;

export type MePrincipal = Readonly<{
  principalId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  kind: string;
  status: string;
  roles: Readonly<{ id: string; name: string }>[];
}>;

export type MePrincipalsPage = Readonly<{
  data: MePrincipal[];
  nextCursor: string | null;
}>;

/** A root tenant the person belongs to under the install root. */
export type Workspace = Readonly<{
  id: string;
  name: string;
}>;

/** A role from the native Interchange role listing, as the hub returned it. */
export type TenantRoleView = Readonly<{
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}>;

export type TenantRolePage = Readonly<{
  data: TenantRoleView[];
  nextCursor: string | null;
}>;

export type ProjectImportOptions = { file: ProjectExport; profile?: string };

export type ModelCredentialInput = Readonly<{
  plugin: string;
  /** Base URL for the model provider; defaults per plugin. */
  baseURL?: string;
  /** The user's API key. Sent once, encrypted server-side, never returned. */
  secret: string;
  /** Optional display label; a unique default is generated when absent. */
  label?: string;
}>;

export type ModelCredentialReceipt = Readonly<{
  provider: Readonly<{
    id: string;
    name: string;
    plugin: string;
    baseURL: string;
  }>;
  credential: Readonly<{ id: string; name: string }>;
  modelProvider: Readonly<{
    id: string;
    name: string;
    credentialId: string | null;
  }>;
}>;

/** A ChatGPT or xAI sign-in in flight. The authorize URL is opened by the person; no token reaches the client. */
export type ModelLogin = Readonly<{ loginId: string; authorizeUrl: string }>;
export type ModelLoginState = Readonly<
  | { status: "pending" }
  | { status: "completed"; credentialId: string }
  | { status: "failed"; message: string }
>;

/** A plugin credential Interchange holds, without its secret. */
export type HeldCredential = typeof CredentialResponse.infer;

/** Where an API key is sent, and how, as its plugin declares it. */
export type ApiKeySending = Pick<HttpCredentialDeclaration, "origin" | "sends">;

/** The tenant a key is saved in, the project or the workspace, and the workspace that keeps the
 * provider it is sent through. */
export type KeyOwner = { owner: string; workspace: string };

export type ProductApiClient = Readonly<{
  addModelCredential(
    tenantId: string,
    input: ModelCredentialInput,
    signal?: AbortSignal,
  ): Promise<ModelCredentialReceipt>;
  /** `name` labels the stored credential and the catalog connection; a unique suffix is added. */
  startModelLogin(
    tenantId: string,
    plugin: ModelLoginPlugin,
    name: string,
    signal?: AbortSignal,
  ): Promise<ModelLogin>;
  modelLogin(
    tenantId: string,
    loginId: string,
    signal?: AbortSignal,
  ): Promise<ModelLoginState>;
  finishModelLogin(
    tenantId: string,
    plugin: ModelLoginPlugin,
    credentialId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<{ id: string }>;
  /** Revokes the signed-in credential `name` at its provider and here. */
  disconnectPluginSignIn(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<PluginSignInDisconnected>;
  /** Starts a sign-in for the plugin credential `name`, saved in the tenant once the person signs
   * in. */
  startPluginSignIn(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<PluginSignInStarted>;
  pluginSignIn(
    tenantId: string,
    signInId: string,
    signal?: AbortSignal,
  ): Promise<PluginSignInState>;
  cancelPluginSignIn(
    tenantId: string,
    signInId: string,
    signal?: AbortSignal,
  ): Promise<PluginSignInState>;
  /** Every credential the tenant has itself, read page by page. */
  heldCredentials(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<HeldCredential[]>;
  /** The credential the tenant itself has for the plugin credential `name`. Undefined when it has
   * none, even if a tenant above it does. */
  heldCredential(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<HeldCredential | undefined>;
  /** The servers the tenant has keys for: each server's address, keyed by the id of the provider
   * its key is pinned to. */
  heldServers(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<Record<string, string>>;
  /** Saves an API key for the plugin credential `name` in `tenants.owner`, under the workspace's
   * provider for it. */
  saveApiKey(
    tenants: KeyOwner,
    name: string,
    sending: ApiKeySending,
    key: string,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Puts a new key in the owner's credential `credentialId`, sent the way its plugin declares. */
  replaceCredential(
    tenants: KeyOwner,
    credentialId: string,
    name: string,
    sending: ApiKeySending,
    key: string,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Deletes one of the tenant's credentials. For a server key it also deletes the tenant's
   * provider row for that server, so the old address does not shadow a key saved for the next
   * server. */
  revokeCredential(
    tenantId: string,
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<void>;
  /** The server the tenant is connected to under `name`, or the key the person was given to
   * connect one. Reading does not make a key. */
  serverKey(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<PersonServerKeyState>;
  issueServerKey(
    tenantId: string,
    name: string,
    ask: ServerKeyIssue,
    signal?: AbortSignal,
  ): Promise<PersonServerKeyState>;
  /** Has the hub prove the issued key on `server` and save it for the tenant. */
  connectServerKey(
    tenantId: string,
    name: string,
    server: ServerAddress,
    signal?: AbortSignal,
  ): Promise<PersonServerKeyState>;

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

  settings(
    tenantId: string,
    projectId?: string,
    signal?: AbortSignal,
  ): Promise<SettingsRecord>;
  saveSettings(
    tenantId: string,
    projectId: string | undefined,
    input: SettingsSave,
    signal?: AbortSignal,
  ): Promise<SettingsReceipt>;
  preferenceRegistry(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<PreferenceRegistry>;
  pluginSettings(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<PluginSettingsList>;
  pluginCredentials(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<PluginCredentials>;
  modelCatalog(tenantId: string, signal?: AbortSignal): Promise<ModelCatalog>;
  testProvider(
    tenantId: string,
    input: ProviderTest,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult>;
  /** Adds a custom provider: its connection, key and models at once. The key is never returned. */
  createCustomProvider(
    tenantId: string,
    input: CustomProviderCreate,
    signal?: AbortSignal,
  ): Promise<CustomProviderReceipt>;
  /** Renames a custom provider and replaces its models; a given connection replaces its old one. */
  updateCustomProvider(
    tenantId: string,
    providerId: string,
    input: CustomProviderUpdate,
    signal?: AbortSignal,
  ): Promise<CustomProviderReceipt>;
  removeCustomProvider(
    tenantId: string,
    providerId: string,
    signal?: AbortSignal,
  ): Promise<CustomProviderReceipt>;
  personalSettings(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<SettingsRecord>;
  savePersonalSettings(
    tenantId: string,
    input: SettingsSave,
    signal?: AbortSignal,
  ): Promise<SettingsReceipt>;

  tenantRoles(tenantId: string, signal?: AbortSignal): Promise<TenantRolePage>;

  createInvitation(
    tenantId: string,
    invitation: typeof CreateInvitation.infer,
    signal?: AbortSignal,
  ): Promise<InvitationCreation>;
  invitations(tenantId: string, signal?: AbortSignal): Promise<InvitationList>;
  revokeInvitation(
    tenantId: string,
    invitationId: string,
    signal?: AbortSignal,
  ): Promise<Invitation>;
  invitation(invitationId: string, signal?: AbortSignal): Promise<Invitation>;
  acceptInvitation(
    invitationId: string,
    signal?: AbortSignal,
  ): Promise<Invitation>;
  nativeApprovals(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<{ data: NativeApproval[] }>;
  decideNativeApproval(
    tenantId: string,
    approvalId: string,
    decision: "approve" | "reject",
    scope?: ApprovalScope,
    message?: string,
    signal?: AbortSignal,
  ): Promise<NativeApproval>;
  sendMessage(
    projectTenantId: string,
    coordinatorRunId: string,
    message: ConversationMessage,
    signal?: AbortSignal,
  ): Promise<ConversationReceipt>;
  conversationEvents(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<ConversationEvents>;
  /** Every call a workflow run made, from its saved conversation. */
  runSteps(
    tenantId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<RunSteps>;
  /** Answers the coordinator's open question: prompts by the ids the run gave them, or a screen. */
  answerQuestion(
    tenantId: string,
    projectId: string,
    signalName: string,
    answer: GivenQuestionAnswer,
    signal?: AbortSignal,
  ): Promise<void>;
  mePrincipals(
    query?: { cursor?: string; limit?: number },
    signal?: AbortSignal,
  ): Promise<MePrincipalsPage>;
  /** The caller's workspaces under the install root, oldest first. */
  workspaces(signal?: AbortSignal): Promise<{ data: Workspace[] }>;
  /** A new workspace under the install root; the hub picks its slug and makes the caller its owner. */
  createWorkspace(
    input: { name: string },
    signal?: AbortSignal,
  ): Promise<{ id: string }>;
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
  /** Marks the project shipped, or clears the mark; either way it stays active and usable. */
  shipProject(
    tenantId: string,
    projectId: string,
    shipped: boolean,
    signal?: AbortSignal,
  ): Promise<ProjectShipReceipt>;
  /** Starts the project's coordinator when it is not running; a project with filed work resumes. */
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
  /** Without a concept, the designer working on the design itself. */
  designDraft(
    tenantId: string,
    projectId: string,
    concept?: string,
    signal?: AbortSignal,
  ): Promise<DesignDraft>;
  /** The prebuilt design themes a person previews and picks before any design exists. */
  designThemes(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<DesignThemeList>;
  designTheme(
    tenantId: string,
    projectId: string,
    themeId: string,
    signal?: AbortSignal,
  ): Promise<DesignDraft>;
  acceptance(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<AcceptanceChecklist>;
  /** The app's user manual with its pictures, from the live coder or the filed app. */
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
  /** Files the latest coder workspace, live or ended, as the next app version if it changed. */
  snapshotApp(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<AppSnapshotReceipt>;
  /** Every filed app version, newest first. */
  appVersions(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<AppVersionList>;
  /** A filed app version (the saved app when absent) as a zip named after the project. */
  downloadApp(
    tenantId: string,
    projectId: string,
    version?: number,
    signal?: AbortSignal,
  ): Promise<{ filename: string; archive: Blob }>;
  /**
   * The project as a zip of the given sections (all when absent), always with project.json; the
   * app in both is the filed version named, else the saved app.
   */
  exportProjectArchive(
    tenantId: string,
    projectId: string,
    sections?: readonly ExportSection[],
    version?: number,
    signal?: AbortSignal,
  ): Promise<{ filename: string; archive: Blob }>;
  /** Sets look tokens in the design's styles.css; never an approval. */
  saveDesignTweaks(
    tenantId: string,
    projectId: string,
    input: DesignTweaks,
    signal?: AbortSignal,
  ): Promise<DesignTweaksReceipt>;
  /** The project's saved plan, an empty list where it has none. */
  projectPlan(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<PlanView>;
  runPluginAction(
    tenantId: string,
    projectId: string,
    run: { plugin: string; action: string; input: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<void>;
  /** The person declines an optional plan step; it stays in the plan as skipped. Refused for a required step. */
  declinePlanStep(
    tenantId: string,
    projectId: string,
    stepId: string,
    signal?: AbortSignal,
  ): Promise<StoredPlan>;
  /** The person stops a specialist run the coordinator started in the project. */
  stopRun(
    tenantId: string,
    projectId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<{ runId: string }>;
  /** The person brings back a plan step they declined. */
  restorePlanStep(
    tenantId: string,
    projectId: string,
    stepId: string,
    signal?: AbortSignal,
  ): Promise<StoredPlan>;
  /** The person gives the go-ahead on a plan step they asked to be consulted on. Refused for a step not set to ask first. */
  goAheadPlanStep(
    tenantId: string,
    projectId: string,
    stepId: string,
    signal?: AbortSignal,
  ): Promise<StoredPlan>;
  /** The person turns "ask me first" on or off for a plan step; turning it on clears an earlier go-ahead. */
  setPlanStepAskFirst(
    tenantId: string,
    projectId: string,
    stepId: string,
    askFirst: boolean,
    signal?: AbortSignal,
  ): Promise<StoredPlan>;
  /** The named project values as stored, null where the project has none yet. */
  projectValues(
    tenantId: string,
    projectId: string,
    keys: readonly string[],
    signal?: AbortSignal,
  ): Promise<ProjectValues>;
  /** The person approves a filed document at the version they read, with no question asking. */
  approveDocument(
    tenantId: string,
    projectId: string,
    artifactId: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<DocumentApprovalReceipt>;
  /** The person chooses a filed design option at its version; it becomes the approved design. */
  chooseDesign(
    tenantId: string,
    projectId: string,
    input: DesignChoice,
    signal?: AbortSignal,
  ): Promise<DesignChoiceReceipt>;
  /** The file types the coordinator's model reads; an empty list accepts none. */
  acceptedMaterials(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<AcceptedMaterials>;
  /** Files each file as a material and mails them to the coordinator with the message. */
  attachMaterials(
    tenantId: string,
    projectId: string,
    files: readonly File[],
    message?: string,
    signal?: AbortSignal,
  ): Promise<MaterialReceipt>;
  /** Takes an attached file back: the material is archived and the coordinator told. */
  removeMaterial(
    tenantId: string,
    projectId: string,
    artifactId: string,
    signal?: AbortSignal,
  ): Promise<MaterialRemovedReceipt>;
  /** A filed approval_package version as a deterministic zip of its deck, PDF, README, manifest and documents. */
  downloadPackageZip(
    tenantId: string,
    projectId: string,
    version: number,
    signalOrReviewer?: AbortSignal | PackageZipReviewerQuery,
    signal?: AbortSignal,
  ): Promise<{ filename: string; archive: Blob }>;
  /** Every approval round of the project, newest first. */
  approvalRounds(
    tenantId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<ApprovalRoundList>;
  /** Approves the package version as the calling person and opens a review round. */
  startApprovalRound(
    tenantId: string,
    projectId: string,
    input: StartApprovalRound,
    signal?: AbortSignal,
  ): Promise<ApprovalRound>;
  /** Records or amends one reviewer's decision on an open approval round. */
  recordReviewerDecision(
    tenantId: string,
    projectId: string,
    roundId: string,
    reviewerId: string,
    input: RecordReviewerDecision,
    signal?: AbortSignal,
  ): Promise<ApprovalRound>;
  /** Marks the round settled once every reviewer decided or the round expired. */
  settleApprovalRound(
    tenantId: string,
    projectId: string,
    roundId: string,
    signal?: AbortSignal,
  ): Promise<ApprovalRound>;
  /** Records the owner's triage decision on a reviewer feedback bullet, mailing the coordinator when incorporated. */
  triageReviewerFeedback(
    tenantId: string,
    projectId: string,
    roundId: string,
    itemId: string,
    input: TriageDecisionInput,
    signal?: AbortSignal,
  ): Promise<ApprovalRound>;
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
