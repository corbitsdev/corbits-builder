import { buildArtifactsMethods } from "./artifacts";
import { buildAuthMethods } from "./auth";
import { buildCredentialsMethods } from "./credentials";
import { buildConversationMethods } from "./conversations";
import { buildInvitationMethods } from "./invitations";
import { buildProjectsMethods } from "./projects";
import { buildReviewsMethods } from "./reviews";
import { buildRoleMethods } from "./roles";
import { buildSettingsMethods } from "./settings";
import {
  ProductApiError,
  type ClientDeps,
  type ProductApiClient,
  type ProductApiClientOptions,
} from "./shared";

export type {
  ApiKeySending,
  PackageZipReviewerQuery,
  ProductApiClient,
  ProductApiClientOptions,
  ProjectArtifact,
  ProjectImportOptions,
  Workspace,
} from "./shared";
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
    // A delete answers with no body.
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  const deps: ClientDeps = {
    request,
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
