export type {
  InvitationCreation,
  InvitationList,
} from "@corbits-builder/schemas/invitation";

import { buildArtifactsMethods } from "./client/artifacts";
import { buildAuthMethods } from "./client/auth";
import { buildCredentialsMethods } from "./client/credentials";
import { buildConversationMethods } from "./client/conversations";
import { buildInvitationMethods } from "./client/invitations";
import { buildProjectsMethods } from "./client/projects";
import { buildReviewsMethods } from "./client/reviews";
import { buildRoleMethods } from "./client/roles";
import { buildSettingsMethods } from "./client/settings";
import {
  ProductApiError,
  type ClientDeps,
  type ProductApiClient,
  type ProductApiClientOptions,
} from "./client/shared";

export type {
  ApprovalScope,
  MePrincipal,
  MePrincipalsPage,
  ModelCredentialInput,
  ModelCredentialReceipt,
  ModelLogin,
  ModelLoginState,
  NativeApproval,
  PackageZipReviewerQuery,
  ProductApiClient,
  ProductApiClientOptions,
  ProjectArtifact,
  ProjectImportOptions,
  Workspace,
} from "./client/shared";
export type { ModelLoginPlugin } from "@corbits-builder/schemas/models";
export type {
  ActivityTool,
  AgentActivity,
  ProjectActivity,
} from "@corbits-builder/schemas/activity";
export type {
  ApprovalReviewer,
  ApprovalRound,
  ApprovalRoundList,
  ApprovalRoundStatus,
  ExpiryPreset,
  RecordReviewerDecision,
  ReviewerDecision,
  ReviewerInput,
  ReviewerOutcome,
  ReviewerState,
  SlideNote,
  StartApprovalRound,
  TriageAction,
  TriageDecisionInput,
  TriageItem,
  TriageItemStatus,
  WorkspaceReviewer,
} from "@corbits-builder/schemas/approval-round";
export { ProductApiError };

export function createProductApiClient(
  options: ProductApiClientOptions,
): ProductApiClient {
  const baseUrl = new URL(options.baseUrl);
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const fetchRequest = options.fetch ?? ((request: Request) => fetch(request));

  async function request<T>(
    path: string,
    signal?: AbortSignal,
    mutation?: unknown,
    method: "POST" | "PATCH" | "DELETE" = "POST",
  ): Promise<T> {
    const requestHeaders = new Headers(headers);
    if (mutation !== undefined)
      requestHeaders.set("Content-Type", "application/json");
    const response = await fetchRequest(
      new Request(new URL(path, baseUrl).href, {
        method: mutation === undefined ? "GET" : method,
        headers: requestHeaders,
        cache: "no-store",
        credentials: options.credentials ?? "same-origin",
        ...(signal ? { signal } : {}),
        ...(mutation === undefined ? {} : { body: JSON.stringify(mutation) }),
      }),
    );
    if (!response.ok) throw new ProductApiError(response);
    return (await response.json()) as T;
  }

  async function download(
    path: string,
    fallback: string,
    signal?: AbortSignal,
  ) {
    const init: RequestInit = {
      headers,
      cache: "no-store",
      credentials: options.credentials ?? "same-origin",
    };
    if (signal) init.signal = signal;
    const response = await fetchRequest(
      new Request(new URL(path, baseUrl).href, init),
    );
    if (!response.ok) throw new ProductApiError(response);
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const plain = /filename="([^"]*)"/i.exec(disposition)?.[1];
    let filename = plain ?? fallback;
    if (encoded !== undefined) filename = decodeURIComponent(encoded);
    return { filename, archive: await response.blob() };
  }

  const deps: ClientDeps = {
    request,
    download,
    baseUrl,
    headers,
    fetchRequest,
    options,
  };
  return Object.freeze({
    ...buildCredentialsMethods(deps),
    ...buildArtifactsMethods(deps),
    ...buildSettingsMethods(deps),
    ...buildInvitationMethods(deps),
    ...buildReviewsMethods(deps),
    ...buildRoleMethods(deps),
    ...buildAuthMethods(deps),
    ...buildConversationMethods(deps),
    ...buildProjectsMethods(deps),
  });
}
