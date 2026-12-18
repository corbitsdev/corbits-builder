import { eq } from "drizzle-orm";
import { installRoot } from "../config/install-root.ts";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import { role, roleGrant, tenant } from "../db/schema.ts";
import { newId } from "../lib/id.ts";
import { SYSTEM_ROLES, WORKSPACE_CREATOR_ROLE } from "./roles.ts";
import { addMember } from "./tenancy.ts";

/** Writes the shared roles and their grants; a second boot changes nothing. */
async function ensureSystemRoles(db: DatabaseExecutor): Promise<void> {
  for (const system of SYSTEM_ROLES) {
    await db
      .insert(role)
      .values({
        id: system.id,
        tenantId: null,
        name: system.name,
        isSystem: true,
      })
      .onConflictDoNothing();
    for (const grant of system.grants)
      await db
        .insert(roleGrant)
        .values({ id: newId("grant"), roleId: system.id, ...grant })
        .onConflictDoNothing();
  }
}

async function ensureRootTenant(db: DatabaseExecutor): Promise<string> {
  // Two processes booting at once race here; the one-install index lets only one insert land.
  await db
    .insert(tenant)
    .values({
      id: newId("tenant"),
      kind: "install",
      parentId: null,
      name: installRoot.name,
      slug: installRoot.slug,
    })
    .onConflictDoNothing();
  const [root] = await db
    .select({ id: tenant.id })
    .from(tenant)
    .where(eq(tenant.kind, "install"));
  if (!root) throw new Error("the install root was not created");
  return root.id;
}

/** The install root's id, made on first boot with the shared roles; a second boot changes nothing. */
export function ensureInstallRoot(db: Database["db"]): Promise<string> {
  return db.transaction(async (tx) => {
    await ensureSystemRoles(tx);
    return ensureRootTenant(tx);
  });
}

/** Makes a person a member of the root whose only authority is creating a workspace under it. */
export async function joinInstallRoot(
  db: DatabaseExecutor,
  rootId: string,
  userId: string,
): Promise<void> {
  await addMember(db, {
    tenantId: rootId,
    userId,
    roleId: WORKSPACE_CREATOR_ROLE.id,
  });
}
