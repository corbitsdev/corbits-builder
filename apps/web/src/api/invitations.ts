import type {
  CreateInvitation,
  Invitation,
  InvitationCreation,
  InvitationList,
} from "@corbits-builder/schemas/invitation";
import { apiRequest, tenantPath } from "./transport.ts";

/** A role from the server role listing, as returned by the API. */
export type TenantRoleView = Readonly<{
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}>;

type Page<T> = { data: T[]; nextCursor: string | null };

/** Page cap for a full listing; exceeding it fails loudly rather than lying by truncation. */
const MAX_PAGES = 10;

export async function tenantRoles(
  tenantId: string,
  signal?: AbortSignal,
): Promise<{ data: TenantRoleView[]; nextCursor: null }> {
  const basePath = `${tenantPath(tenantId)}/roles`;
  const rows: TenantRoleView[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const search = new URLSearchParams({ limit: "100" });
    if (cursor !== null) search.set("cursor", cursor);
    const result = await apiRequest<Page<TenantRoleView>>(
      `${basePath}?${search.toString()}`,
      signal,
    );
    rows.push(...result.data);
    if (!result.nextCursor) return { data: rows, nextCursor: null };
    cursor = result.nextCursor;
  }
  throw new Error(`${basePath} listing exceeded ${MAX_PAGES} pages`);
}

export function createInvitation(
  tenantId: string,
  input: typeof CreateInvitation.infer,
  signal?: AbortSignal,
): Promise<InvitationCreation> {
  return apiRequest(`${tenantPath(tenantId)}/invitations`, signal, input);
}

export function invitations(
  tenantId: string,
  signal?: AbortSignal,
): Promise<InvitationList> {
  return apiRequest(`${tenantPath(tenantId)}/invitations`, signal);
}

export function revokeInvitation(
  tenantId: string,
  invitationId: string,
  signal?: AbortSignal,
): Promise<Invitation> {
  return apiRequest(
    `${tenantPath(tenantId)}/invitations/${encodeURIComponent(invitationId)}/revoke`,
    signal,
    {},
  );
}

export function invitation(
  invitationId: string,
  signal?: AbortSignal,
): Promise<Invitation> {
  return apiRequest(
    `/api/invitations/${encodeURIComponent(invitationId)}`,
    signal,
  );
}

export function acceptInvitation(
  invitationId: string,
  signal?: AbortSignal,
): Promise<Invitation> {
  return apiRequest(
    `/api/invitations/${encodeURIComponent(invitationId)}/accept`,
    signal,
    {},
  );
}
