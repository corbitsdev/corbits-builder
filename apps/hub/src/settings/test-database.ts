// A database of its own for one settings or credentials test file: Builder's migrated tables, a
// vault on a random key, an install, a workspace and a project tenant, and the access middleware a
// test mounts so it can say who is asking and what they may not do. Dropped afterwards.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import postgres from "postgres";
import {
  createEnvKeyCipher,
  createVault,
  type CredentialCipher,
  type Vault,
} from "@corbits-builder/credential-vault";
import type { AccessEnv, Grant } from "../access/index.ts";
import { createDatabase, type Database } from "../db/index.ts";
import { migrateBuilderSchema } from "../db/migrate.ts";
import { project, tenant, user } from "../db/schema.ts";

export type TestHub = {
  readonly db: Database["db"];
  readonly cipher: CredentialCipher;
  readonly vault: Vault;
  readonly installId: string;
  readonly workspaceId: string;
  readonly projectTenantId: string;
  readonly projectId: string;
  readonly personId: string;
  /**
   * What the tenant middleware sets: the person, the tenant the `x-tenant` header names (else the
   * workspace) and grants that allow everything but `denied`.
   */
  readonly access: ReturnType<typeof createMiddleware<AccessEnv>>;
  /** `<resource> <action>` pairs the person is refused. */
  readonly denied: Set<string>;
  close(): Promise<void>;
};

export async function openTestHub(
  url: string,
  label: string,
): Promise<TestHub> {
  const name = `builder_core_test_${label}_${randomBytes(4).toString("hex")}`;
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${name}"`);
  const own = new URL(url);
  const config = {
    host: own.hostname,
    port: Number(own.port || 5432),
    user: decodeURIComponent(own.username),
    password: decodeURIComponent(own.password),
    database: name,
    max: 4,
  };
  await migrateBuilderSchema(config);
  const database = createDatabase(config);
  const { db } = database;
  const cipher = createEnvKeyCipher(randomBytes(32).toString("hex"));
  const vault = createVault({ db, cipher });
  const suffix = randomBytes(4).toString("hex");
  const installId = `ten_install_${suffix}`;
  const workspaceId = `ten_workspace_${suffix}`;
  const projectTenantId = `ten_project_${suffix}`;
  const projectId = `prj_${suffix}`;
  const personId = `usr_${suffix}`;
  const [person] = await db
    .insert(user)
    .values({
      id: personId,
      name: "Ada",
      email: `ada-${suffix}@example.invalid`,
    })
    .returning();
  await db.insert(tenant).values([
    { id: installId, kind: "install", name: "Install", slug: `i-${suffix}` },
    {
      id: workspaceId,
      kind: "workspace",
      parentId: installId,
      name: "Workspace",
      slug: `w-${suffix}`,
    },
    {
      id: projectTenantId,
      kind: "project",
      parentId: workspaceId,
      name: "Project",
      slug: `p-${suffix}`,
    },
  ]);
  await db
    .insert(project)
    .values({ id: projectId, tenantId: projectTenantId, title: "Project" });
  const denied = new Set<string>();
  const access = createMiddleware<AccessEnv>(async (c, next) => {
    const [asked] = await db
      .select()
      .from(tenant)
      .where(eq(tenant.id, c.req.header("x-tenant") ?? workspaceId));
    if (asked === undefined) throw new Error("x-tenant names no tenant");
    const refused = [...denied].map((pair): Grant => {
      const [resource = "", action = ""] = pair.split(" ");
      return { resource, action, effect: "deny" };
    });
    c.set("user", person!);
    c.set("session", null);
    c.set("tenant", asked);
    c.set("membership", {
      id: `membership_${asked.id}`,
      tenantId: asked.id,
      userId: personId,
      status: "active",
      createdAt: asked.createdAt,
    });
    c.set("grants", [
      ...refused,
      { resource: "*", action: "*", effect: "allow" },
    ]);
    await next();
  });
  return {
    db,
    cipher,
    vault,
    installId,
    workspaceId,
    projectTenantId,
    projectId,
    personId,
    access,
    denied,
    async close() {
      await database.close();
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    },
  };
}
