import { constants } from "node:fs";
import { chmod, link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type } from "arktype";
import { user as userTable } from "./auth-schema.ts";
import { db, drizzleDb, readDoc } from "./db.ts";
import { env } from "./environment.ts";
import { migrateLegacyProjects } from "./migrate-legacy-projects.ts";
import { rolesIn, type Member, type Role, type Store, type Workspace } from "./store.ts";

const LegacyUser = type({
  id: "string > 0",
  name: "string",
  email: "string > 0",
  "createdAt?": "string",
});

type LegacyUserRecord = typeof LegacyUser.infer;

const LegacyHubDoc = type({
  "users?": LegacyUser.array(),
});

const LegacyTenantPrincipalRow = type({
  id: "string > 0",
  name: "string > 0",
  created_at: "unknown",
  user_id: "string > 0",
  principal_created_at: "unknown",
  "role_name?": "string | null",
});

const LegacyTableUserRow = type({
  id: "string > 0",
  name: "string",
  email: "string > 0",
  "created_at?": "unknown",
});

type LegacyTenantData = {
  workspace: Workspace;
  members: Member[];
};

const isErrnoCode = (cause: unknown, code: string) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === code;

function normalizeRole(roleName: string | null | undefined): Role | undefined {
  if (roleName === null || roleName === undefined) return undefined;
  const normalized = roleName.trim().toLowerCase();
  if (normalized === "owner" || normalized === "admin" || normalized === "member") return normalized;
  return undefined;
}

export type LegacyMigrationResult = {
  usersMigrated: number;
  workspacesEnsured: number;
  projectsMigrated: number;
  artifactsImported: number;
  filesImported: number;
  vaultKeyStatus: "unchanged" | "hinted" | "copied";
};

function defaultLog(line: string): void {
  process.stderr.write(`${line}\n`);
}

function parseTimestamp(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function toIsoTimestamp(value: unknown): string {
  return parseTimestamp(value).toISOString();
}

async function tableExists(tableName: string): Promise<boolean> {
  const rows: unknown = await db`select to_regclass(${`public.${tableName}`}) as reg`;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const first: unknown = rows[0];
  if (typeof first !== "object" || first === null || !("reg" in first)) return false;
  return first.reg !== null && first.reg !== undefined;
}

async function readLegacyHubUsers(): Promise<LegacyUserRecord[]> {
  const rawHub = await readDoc<unknown>("hub");
  if (rawHub === undefined) return [];
  if (typeof rawHub !== "object" || rawHub === null || !("users" in rawHub) || rawHub.users === undefined) {
    return [];
  }
  const parsed = LegacyHubDoc(rawHub);
  if (parsed instanceof type.errors) {
    throw new Error(`Refusing to overwrite docs["hub"]: legacy users failed validation (${parsed.summary}).`);
  }
  return parsed.users ?? [];
}

async function readLegacyTableUsers(): Promise<LegacyUserRecord[]> {
  if (!(await tableExists("users"))) return [];
  const rows: unknown = await db`select id, name, email, created_at from users`;
  if (!Array.isArray(rows)) return [];
  const users: LegacyUserRecord[] = [];
  for (const row of rows) {
    const parsed = LegacyTableUserRow(row);
    if (parsed instanceof type.errors) continue;
    users.push({
      id: parsed.id,
      name: parsed.name,
      email: parsed.email,
      createdAt: toIsoTimestamp(parsed.created_at),
    });
  }
  return users;
}

async function queryLegacyTenantPrincipals(): Promise<unknown> {
  const hasRoles = (await tableExists("principal_role")) && (await tableExists("role"));
  if (hasRoles) {
    return db`
      select t.id, t.name, t.created_at, p.ref_id as user_id, p.created_at as principal_created_at, r.name as role_name
      from tenant t
      inner join principal p on p.tenant_id = t.id and p.kind = 'user' and p.status = 'active'
      left join principal_role pr on pr.principal_id = p.id
      left join role r on r.id = pr.role_id
      where t.parent_id is null
      order by t.id, p.created_at asc, p.id asc
    `;
  }
  return db`
    select t.id, t.name, t.created_at, p.ref_id as user_id, p.created_at as principal_created_at, null as role_name
    from tenant t
    inner join principal p on p.tenant_id = t.id and p.kind = 'user' and p.status = 'active'
    where t.parent_id is null
    order by t.id, p.created_at asc, p.id asc
  `;
}

type TenantGroup = {
  id: string;
  name: string;
  createdAt: string;
  principals: Map<string, { userId: string; joinedAt: string; roles: Set<Role> }>;
};

function groupLegacyTenantRows(rows: readonly unknown[]): Map<string, TenantGroup> {
  const grouped = new Map<string, TenantGroup>();
  for (const row of rows) {
    const parsed = LegacyTenantPrincipalRow(row);
    if (parsed instanceof type.errors) continue;
    let group = grouped.get(parsed.id);
    if (!group) {
      group = { id: parsed.id, name: parsed.name, createdAt: toIsoTimestamp(parsed.created_at), principals: new Map() };
      grouped.set(parsed.id, group);
    }
    let principal = group.principals.get(parsed.user_id);
    if (!principal) {
      principal = { userId: parsed.user_id, joinedAt: toIsoTimestamp(parsed.principal_created_at), roles: new Set() };
      group.principals.set(parsed.user_id, principal);
    }
    const role = normalizeRole(parsed.role_name);
    if (role !== undefined) principal.roles.add(role);
  }
  return grouped;
}

async function readLegacyTenants(): Promise<LegacyTenantData[]> {
  if (!(await tableExists("tenant")) || !(await tableExists("principal"))) return [];
  const rows = await queryLegacyTenantPrincipals();
  if (!Array.isArray(rows)) return [];
  const tenants: LegacyTenantData[] = [];
  for (const group of groupLegacyTenantRows(rows).values()) {
    const ordered = [...group.principals.values()];
    const owner = ordered.find((candidate) => candidate.roles.has("owner")) ?? ordered[0];
    if (!owner) continue;
    const workspace: Workspace = { id: group.id, name: group.name, ownerId: owner.userId, createdAt: group.createdAt };
    const members: Member[] = [];
    for (const principal of ordered) {
      const roles: Role[] = principal.roles.size > 0 ? [...principal.roles] : ["member"];
      const keptRoles = principal.userId === owner.userId ? roles.filter((role) => role !== "owner") : roles;
      if (keptRoles.length > 0) {
        members.push({ tenantId: group.id, userId: principal.userId, roles: keptRoles, joinedAt: principal.joinedAt });
      }
    }
    tenants.push({ workspace, members });
  }
  return tenants;
}

function mergeMember(store: Store, member: Member): number {
  const existing = store.state.members.find(
    (candidate) => candidate.tenantId === member.tenantId && candidate.userId === member.userId,
  );
  if (!existing) {
    store.state.members.push({ ...member, roles: [...member.roles] });
    return 1;
  }
  let added = 0;
  for (const role of member.roles) {
    if (!existing.roles.includes(role)) {
      existing.roles.push(role);
      added += 1;
    }
  }
  return added;
}

async function upsertLegacyUsers(users: readonly LegacyUserRecord[]): Promise<number> {
  let migrated = 0;
  for (const legacyUser of users) {
    const createdAt = parseTimestamp(legacyUser.createdAt);
    const displayName = legacyUser.name.trim() === "" ? legacyUser.email : legacyUser.name;
    const inserted = await drizzleDb
      .insert(userTable)
      .values({
        id: legacyUser.id,
        name: displayName,
        email: legacyUser.email.trim().toLowerCase(),
        emailVerified: true,
        createdAt,
        updatedAt: createdAt,
      })
      .onConflictDoNothing()
      .returning({ id: userTable.id });
    if (inserted.length > 0) migrated += 1;
  }
  return migrated;
}

function ensureWorkspaces(
  store: Store,
  legacyUsers: readonly LegacyUserRecord[],
  legacyTenants: readonly LegacyTenantData[],
): { workspacesEnsured: number; membersAdded: number } {
  let workspacesEnsured = 0;
  let membersAdded = 0;
  for (const tenant of legacyTenants) {
    if (!store.state.workspaces.some((existing) => existing.id === tenant.workspace.id)) {
      store.state.workspaces.push(tenant.workspace);
      workspacesEnsured += 1;
    }
    for (const member of tenant.members) {
      membersAdded += mergeMember(store, member);
    }
  }
  for (const legacyUser of legacyUsers) {
    const hasWorkspace = store.state.workspaces.some(
      (workspace) => rolesIn(store.state, workspace.id, legacyUser.id).length > 0,
    );
    if (hasWorkspace) continue;
    store.state.workspaces.push({
      id: `ws-${crypto.randomUUID().slice(0, 8)}`,
      name: "Workspace",
      ownerId: legacyUser.id,
      createdAt: toIsoTimestamp(legacyUser.createdAt),
    });
    workspacesEnsured += 1;
  }
  return { workspacesEnsured, membersAdded };
}

async function migrateLegacyVaultKey(
  dataDir: string,
  log: (line: string) => void,
): Promise<LegacyMigrationResult["vaultKeyStatus"]> {
  const targetKeyPath = resolve(dataDir, "vault.key");
  const legacyKeyPath = resolve(process.cwd(), "data", "vault.key");
  if (targetKeyPath === legacyKeyPath) return "unchanged";
  if (await Bun.file(targetKeyPath).exists()) return "unchanged";
  if (!(await Bun.file(legacyKeyPath).exists())) return "unchanged";
  if (env.BUILDER_MIGRATE_LEGACY !== true) {
    log(
      `Found legacy vault key at ${legacyKeyPath}, but none at ${targetKeyPath}. Re-run with BUILDER_MIGRATE_LEGACY=1 to copy it with 0600 permissions, or set BUILDER_DATA=${dirname(legacyKeyPath)}.`,
    );
    return "hinted";
  }
  await mkdir(dirname(targetKeyPath), { recursive: true });
  const keyBytes = await readFile(legacyKeyPath);
  const tmpPath = join(dirname(targetKeyPath), `.vault.key.${crypto.randomUUID()}.tmp`);
  const handle = await open(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    await handle.writeFile(keyBytes);
    await handle.chmod(0o600);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await link(tmpPath, targetKeyPath);
  } catch (cause) {
    if (isErrnoCode(cause, "EEXIST")) return "unchanged";
    throw cause;
  } finally {
    try {
      await unlink(tmpPath);
    } catch {
      // Temporary file already linked or removed.
    }
  }
  await chmod(targetKeyPath, 0o600);
  log(`Migrated legacy vault key from ${legacyKeyPath} to ${targetKeyPath} (0600).`);
  return "copied";
}

/** Migrates legacy hub/table users, workspaces, projects, artifacts, and vault.key without overwriting existing state. */
export async function migrateLegacyData(
  store: Store,
  dataDir: string,
  log: (line: string) => void = defaultLog,
): Promise<LegacyMigrationResult> {
  const [hubUsers, tableUsers, legacyTenants] = await Promise.all([
    readLegacyHubUsers(),
    readLegacyTableUsers(),
    readLegacyTenants(),
  ]);
  const mergedUsers = [...hubUsers, ...tableUsers];
  const usersMigrated = await upsertLegacyUsers(mergedUsers);
  const { workspacesEnsured, membersAdded } = ensureWorkspaces(store, mergedUsers, legacyTenants);
  if (workspacesEnsured > 0 || membersAdded > 0) await store.save();
  const { projectsMigrated, artifactsImported, filesImported } = await migrateLegacyProjects(store, dataDir);
  const vaultKeyStatus = await migrateLegacyVaultKey(dataDir, log);
  if (usersMigrated > 0 || workspacesEnsured > 0 || membersAdded > 0 || projectsMigrated > 0) {
    log(
      `Legacy data migration complete: ${String(usersMigrated)} user(s) inserted, ${String(workspacesEnsured)} workspace(s) ensured, ${String(projectsMigrated)} project(s) migrated (${String(artifactsImported)} artifact(s), ${String(filesImported)} file(s)).`,
    );
  }
  return { usersMigrated, workspacesEnsured, projectsMigrated, artifactsImported, filesImported, vaultKeyStatus };
}
