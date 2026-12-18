import type { Grant } from "./evaluate.ts";

// The roles every tenant shares. They are rows with no tenant and fixed ids, so a membership in
// any tenant names the same role and an invitation's role snapshot stays stable across tenants.

export type SystemRole = {
  readonly id: string;
  readonly name: string;
  readonly grants: readonly Grant[];
  /** Offered in a workspace or project; the creator role is held only in the install root. */
  readonly tenantRole: boolean;
};

const allow = (resource: string, action: string): Grant => ({
  resource,
  action,
  effect: "allow",
});

export const OWNER_ROLE: SystemRole = {
  id: "role_owner",
  name: "owner",
  grants: [allow("*", "*")],
  tenantRole: true,
};

export const ADMIN_ROLE: SystemRole = {
  id: "role_admin",
  name: "admin",
  grants: [allow("*", "read"), allow("*", "create"), allow("*", "manage")],
  tenantRole: true,
};

export const MEMBER_ROLE: SystemRole = {
  id: "role_member",
  name: "member",
  grants: [allow("*", "read")],
  tenantRole: true,
};

/** The only authority a person holds in the install root: making a workspace under it. */
export const WORKSPACE_CREATOR_ROLE: SystemRole = {
  id: "role_workspace_creator",
  name: "workspace-creator",
  grants: [allow("tenant:*", "create")],
  tenantRole: false,
};

export const SYSTEM_ROLES: readonly SystemRole[] = [
  OWNER_ROLE,
  ADMIN_ROLE,
  MEMBER_ROLE,
  WORKSPACE_CREATOR_ROLE,
];
