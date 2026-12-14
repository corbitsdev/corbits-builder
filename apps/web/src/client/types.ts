import type {
  JsonObject,
  PluginSettingsList,
} from "@corbits-builder/schemas/plugin-settings";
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
  SettingsReceipt,
  SettingsRecord,
  SettingsSave,
} from "@corbits-builder/schemas/settings";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import type { CredentialResponse } from "@intx/types";
import type { ProjectExport } from "@corbits-builder/schemas/project";
import type { ArtifactListItem } from "@corbits-builder/schemas/artifact";
import type { RunSteps } from "@corbits-builder/schemas/activity";
import type {
  ConversationEvents,
  ConversationMessage,
  ConversationReceipt,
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
type NativeApproval = {
  id: string;
  anchorRunId: string;
  status: string;
  toolDefinition: JsonObject;
  toolArguments: JsonObject;
  createdAt: string;
};

/** "always" turns the ask into a standing grant for the rest of the run (AUTH.md). */
type ApprovalScope = "once" | "always";

export type PackageZipReviewerQuery = {
  name?: string;
  persona?: string;
};

/** One row of the artifact list route: the current version of a project document. */
export type ProjectArtifact = ArtifactListItem;

type MePrincipal = Readonly<{
  principalId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  kind: string;
  status: string;
  roles: Readonly<{ id: string; name: string }>[];
}>;

type MePrincipalsPage = Readonly<{
  data: MePrincipal[];
  nextCursor: string | null;
}>;

/** A root tenant the person belongs to under the install root. */
export type Workspace = Readonly<{
  id: string;
  name: string;
}>;

/** A role from the native Interchange role listing, as the server returned it. */
export type TenantRoleView = Readonly<{
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}>;

type TenantRolePage = Readonly<{
  data: TenantRoleView[];
  nextCursor: string | null;
}>;

export type ProjectImportOptions = { file: ProjectExport; profile?: string };

type ModelCredentialInput = Readonly<{
  plugin: string;
  /** Base URL for the model provider; defaults per plugin. */
  baseURL?: string;
  /** The user's API key. Sent once, encrypted server-side, never returned. */
  secret: string;
  /** Optional display label; a unique default is generated when absent. */
  label?: string;
}>;

type ModelCredentialReceipt = Readonly<{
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
type ModelLogin = Readonly<{ loginId: string; authorizeUrl: string }>;
type ModelLoginState = Readonly<
  | { status: "pending" }
  | {
      status: "completed";
      credentialId: string;
      providerId?: string;
      profileId?: string;
    }
  | { status: "failed"; message: string }
>;

/** A plugin credential Interchange holds, without its secret. */
type HeldCredential = typeof CredentialResponse.infer;

/** Where an API key is sent, and how, as its plugin declares it. */
export type ApiKeySending = Pick<HttpCredentialDeclaration, "origin" | "sends">;

/** The tenant a key is saved in, the project or the workspace, and the workspace that keeps the
 * provider it is sent through. */
type KeyOwner = { owner: string; workspace: string };

export type CredentialsClientMethods = Readonly<{
  addModelCredential(
    tenantId: string,
    input: ModelCredentialInput,
    signal?: AbortSignal,
  ): Promise<ModelCredentialReceipt>;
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
  disconnectPluginSignIn(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<PluginSignInDisconnected>;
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
  heldCredentials(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<HeldCredential[]>;
  heldCredential(
    tenantId: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<HeldCredential | undefined>;
  heldServers(
    tenantId: string,
    signal?: AbortSignal,
  ): Promise<Record<string, string>>;
  saveApiKey(
    tenants: KeyOwner,
    name: string,
    sending: ApiKeySending,
    key: string,
    signal?: AbortSignal,
  ): Promise<void>;
  replaceCredential(
    tenants: KeyOwner,
    credentialId: string,
    name: string,
    sending: ApiKeySending,
    key: string,
    signal?: AbortSignal,
  ): Promise<void>;
  revokeCredential(
    tenantId: string,
    credentialId: string,
    signal?: AbortSignal,
  ): Promise<void>;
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
  connectServerKey(
    tenantId: string,
    name: string,
    server: ServerAddress,
    signal?: AbortSignal,
  ): Promise<PersonServerKeyState>;
}>;

export type SettingsAndTenantClientMethods = Readonly<{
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
  createCustomProvider(
    tenantId: string,
    input: CustomProviderCreate,
    signal?: AbortSignal,
  ): Promise<CustomProviderReceipt>;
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
  runSteps(
    tenantId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<RunSteps>;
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
  workspaces(signal?: AbortSignal): Promise<{ data: Workspace[] }>;
  createWorkspace(
    input: { name: string },
    signal?: AbortSignal,
  ): Promise<{ id: string }>;
}>;
