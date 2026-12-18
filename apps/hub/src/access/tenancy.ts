import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { DatabaseExecutor } from "../db/index.ts";
import {
  membership,
  membershipRole,
  role,
  roleGrant,
  tenant,
} from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "../lib/postgres.ts";
import { RequestError } from "../http/errors.ts";
import { allows, type Grant } from "./evaluate.ts";
import { OWNER_ROLE, SYSTEM_ROLES } from "./roles.ts";

export type TenantRow = typeof tenant.$inferSelect;
export type MembershipRow = typeof membership.$inferSelect;
export type TenantKind = TenantRow["kind"];

/** What a person may do in a tenant, or why they may do nothing there. */
export type Access =
  | {
      readonly kind: "ok";
      readonly tenant: TenantRow;
      /** The nearest membership along the chain. */
      readonly membership: MembershipRow;
      readonly roleIds: readonly string[];
      readonly grants: readonly Grant[];
    }
  | { readonly kind: "tenant_not_found" }
  | { readonly kind: "not_member"; readonly tenant: TenantRow }
  | {
      readonly kind: "inactive";
      readonly tenant: TenantRow;
      readonly membership: MembershipRow;
    };

/** The tenant and its ancestors, nearest first, up to the install root. */
export async function tenantChain(
  db: DatabaseExecutor,
  tenantId: string,
): Promise<TenantRow[]> {
  const chain: TenantRow[] = [];
  for (let id: string | null = tenantId; id !== null;) {
    // The tree is at most three deep (install, workspace, project); a cycle cannot be inserted
    // because a parent must exist first, so the bound only guards a corrupted row.
    if (chain.length > 8) throw new Error(`tenant ${tenantId} has no root`);
    const [row]: TenantRow[] = await db
      .select()
      .from(tenant)
      .where(eq(tenant.id, id));
    if (!row) break;
    chain.push(row);
    id = row.parentId;
  }
  return chain;
}

/** The ids of the tenant and its ancestors, nearest first. */
export async function tenantChainIds(
  db: DatabaseExecutor,
  tenantId: string,
): Promise<string[]> {
  return (await tenantChain(db, tenantId)).map(({ id }) => id);
}

/**
 * The tenants whose memberships speak for a person in `chain[0]`. The install root's members are
 * every person who signed up, so the root counts only when it is the tenant itself: its creator
 * role must not reach the workspaces below it.
 */
const membershipTenants = (chain: readonly TenantRow[]): TenantRow[] =>
  chain.filter((row, index) => index === 0 || row.kind !== "install");

/** The grants of the roles. */
export function grantsOfRoles(
  db: DatabaseExecutor,
  roleIds: readonly string[],
) {
  return db
    .select({
      resource: roleGrant.resource,
      action: roleGrant.action,
      effect: roleGrant.effect,
    })
    .from(roleGrant)
    .where(inArray(roleGrant.roleId, [...roleIds]))
    .$dynamic();
}

/** The grants of the roles in a stable order, for a digest that must not depend on row order. */
export const orderedGrantsOfRoles = (
  db: DatabaseExecutor,
  roleIds: readonly string[],
) =>
  grantsOfRoles(db, roleIds).orderBy(
    asc(roleGrant.resource),
    asc(roleGrant.action),
    asc(roleGrant.effect),
  );

/**
 * A person's access to a tenant: their roles in the tenant and in each ancestor below the install
 * root. A project is private to its own members, so in a project tenant only the project's own
 * membership speaks; a workspace role does not reach the projects of the workspace. A suspended
 * membership anywhere along the chain refuses the whole chain, so suspending a person in a
 * workspace also shuts them out of its projects.
 */
export async function resolveAccess(
  db: DatabaseExecutor,
  tenantId: string,
  userId: string,
): Promise<Access> {
  const chain = await tenantChain(db, tenantId);
  const target = chain[0];
  if (!target) return { kind: "tenant_not_found" };
  const tenants = membershipTenants(chain);
  const rows = await db
    .select()
    .from(membership)
    .where(
      and(
        eq(membership.userId, userId),
        inArray(
          membership.tenantId,
          tenants.map((row) => row.id),
        ),
      ),
    );
  const depth = (row: MembershipRow) =>
    tenants.findIndex((candidate) => candidate.id === row.tenantId);
  const ordered = rows.sort((a, b) => depth(a) - depth(b));
  const speaking =
    target.kind === "project"
      ? ordered.filter((row) => row.tenantId === target.id)
      : ordered;
  const nearest = speaking[0];
  if (!nearest) return { kind: "not_member", tenant: target };
  const suspended = ordered.find((row) => row.status !== "active");
  if (suspended)
    return { kind: "inactive", tenant: target, membership: suspended };
  const roles = await db
    .select({ roleId: membershipRole.roleId })
    .from(membershipRole)
    .where(
      inArray(
        membershipRole.membershipId,
        speaking.map((row) => row.id),
      ),
    );
  const roleIds = [...new Set(roles.map((row) => row.roleId))];
  return {
    kind: "ok",
    tenant: target,
    membership: nearest,
    roleIds,
    grants: roleIds.length === 0 ? [] : await grantsOfRoles(db, roleIds),
  };
}

/** Adds a person to a tenant with a role; a membership they already hold gains the role. */
export async function addMember(
  db: DatabaseExecutor,
  input: { tenantId: string; userId: string; roleId: string },
): Promise<MembershipRow> {
  await db
    .insert(membership)
    .values({ id: newId("membership"), ...input, status: "active" })
    .onConflictDoNothing({ target: [membership.tenantId, membership.userId] });
  const [row] = await db
    .select()
    .from(membership)
    .where(
      and(
        eq(membership.tenantId, input.tenantId),
        eq(membership.userId, input.userId),
      ),
    );
  await db
    .insert(membershipRole)
    .values({ membershipId: row!.id, roleId: input.roleId })
    .onConflictDoNothing();
  return row!;
}

/**
 * A new tenant under `parentId`, its creator its owner. Authorization is the caller's;
 * `createChildTenant` is the checked form a person's request uses.
 */
export async function createTenant(
  db: DatabaseExecutor,
  input: {
    kind: Exclude<TenantKind, "install">;
    parentId: string;
    name: string;
    slug: string;
    ownerUserId: string;
    config?: Record<string, unknown>;
  },
): Promise<TenantRow> {
  const run = async (tx: DatabaseExecutor) => {
    const [row] = await tx
      .insert(tenant)
      .values({
        id: newId("tenant"),
        kind: input.kind,
        parentId: input.parentId,
        name: input.name,
        slug: input.slug,
        config: input.config ?? {},
      })
      .returning();
    await addMember(tx, {
      tenantId: row!.id,
      userId: input.ownerUserId,
      roleId: OWNER_ROLE.id,
    });
    return row!;
  };
  try {
    // A savepoint inside a caller's transaction, so a slug conflict leaves that transaction usable.
    return await db.transaction(run);
  } catch (error) {
    if (pgErrorCode(error) === PG_UNIQUE_VIOLATION)
      throw new RequestError(409, "tenant_slug_taken");
    throw error;
  }
}

/** `createTenant` for a person, who needs `create` on `tenant:*` in the parent. */
export async function createChildTenant(
  db: DatabaseExecutor,
  input: Omit<Parameters<typeof createTenant>[1], "ownerUserId"> & {
    userId: string;
  },
): Promise<TenantRow> {
  const access = await resolveAccess(db, input.parentId, input.userId);
  if (access.kind === "tenant_not_found")
    throw new RequestError(404, "tenant_not_found");
  if (access.kind !== "ok" || !allows(access.grants, "tenant:*", "create"))
    throw new RequestError(403, "forbidden");
  const { userId, ...rest } = input;
  return createTenant(db, { ...rest, ownerUserId: userId });
}

/** The tenant's own roles and the shared ones it offers, as invitations and the roles list read them. */
export function rolesOffered(tenantRow: TenantRow) {
  const shared = SYSTEM_ROLES.filter(
    (system) => system.tenantRole === (tenantRow.kind !== "install"),
  ).map((system) => system.id);
  return or(
    eq(role.tenantId, tenantRow.id),
    and(isNull(role.tenantId), inArray(role.id, shared)),
  );
}
