import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";
import {
  createEnvKeyCipher,
  createVault,
} from "@corbits-builder/credential-vault";
import { createHubAuth } from "../auth.ts";
import { createDatabase, type Database } from "../db/index.ts";
import { migrateBuilderSchema } from "../db/migrate.ts";
import {
  credential,
  membership,
  membershipRole,
  modelProvider,
  project,
  tenant,
  user,
} from "../db/schema.ts";
import { createInvitationRoutes } from "../invitations/routes.ts";
import { RequestError } from "../http/errors.ts";
import { createWorkspaceRoutes } from "../workspaces.ts";
import {
  ADMIN_ROLE,
  MEMBER_ROLE,
  OWNER_ROLE,
  WORKSPACE_CREATOR_ROLE,
  ensureInstallRoot,
  joinInstallRoot,
  requireGrant,
  resolveAccess,
  resolveTenant,
  tenantChainIds,
  type AccessEnv,
  type SessionEnv,
  type SessionUser,
} from "./index.ts";
import { seedServerProviderKeys } from "../credentials/server-provider-keys.ts";
import {
  createAccessService,
  resolveProjectTenant,
} from "../projects/access.ts";
import {
  createMemberRoutes,
  createMembershipRoutes,
  createRoleRoutes,
} from "./routes.ts";
import { createTenant } from "./tenancy.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

describe.skipIf(PG_TEST_URL === undefined)("on Postgres", () => {
  const databaseName = `builder_core_test_access_${randomBytes(4).toString("hex")}`;
  const admin = postgres(PG_TEST_URL ?? "", { max: 1, onnotice: () => {} });
  let database: Database;
  let rootId: string;
  let auth: ReturnType<typeof createHubAuth>;

  const people = new Map<string, SessionUser>();
  async function signUp(name: string): Promise<SessionUser> {
    const email = `${name}-${randomBytes(3).toString("hex")}@example.invalid`;
    const result = await auth.api.signUpEmail({
      body: { email, password: `password-${name}-1234`, name },
    });
    const [row] = await database.db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, result.user.id))
      .returning();
    people.set(row!.id, row!);
    return row!;
  }

  /** The hub's routes with the session set from the `x-user` header, as the session middleware would. */
  function hub(mount: (app: Hono<SessionEnv>) => void) {
    const app = new Hono<SessionEnv>();
    app.onError((error, c) => {
      if (error instanceof RequestError)
        return c.json({ code: error.code }, error.status);
      throw error;
    });
    app.use("*", async (c, next) => {
      const person = people.get(c.req.header("x-user") ?? "") ?? null;
      c.set("user", person);
      c.set(
        "session",
        person && {
          id: `session-${person.id}`,
          userId: person.id,
          token: "unused",
          expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      );
      await next();
    });
    app.use("/api/tenants/:tenantId/*", resolveTenant(database.db));
    mount(app);
    const call = (
      person: SessionUser,
      method: string,
      path: string,
      body?: unknown,
    ) =>
      app.request(path, {
        method,
        headers: {
          "x-user": person.id,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return call;
  }

  async function workspaceOf(owner: SessionUser): Promise<string> {
    const call = hub((app) =>
      app.route("/api/workspaces", createWorkspaceRoutes(database.db, rootId)),
    );
    const response = await call(owner, "POST", "/api/workspaces", {
      name: `${owner.name}'s workspace`,
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  }

  async function projectIn(workspaceId: string, owner: SessionUser) {
    const created = await createTenant(database.db, {
      kind: "project",
      parentId: workspaceId,
      name: "A project",
      slug: `project-${crypto.randomUUID()}`,
      ownerUserId: owner.id,
    });
    const projectId = `p${randomBytes(6).toString("hex")}`;
    await database.db
      .insert(project)
      .values({ id: projectId, tenantId: created.id, title: "A project" });
    return { projectId, tenantId: created.id };
  }

  beforeAll(async () => {
    await admin.unsafe(`create database "${databaseName}"`);
    const url = new URL(PG_TEST_URL ?? "");
    const config = {
      host: url.hostname,
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: databaseName,
    };
    await migrateBuilderSchema(config);
    database = createDatabase(config);
    const vault = createVault({
      db: database.db,
      cipher: createEnvKeyCipher(randomBytes(32).toString("hex")),
    });
    rootId = await ensureInstallRoot(database.db);
    await seedServerProviderKeys(database.db, vault, rootId, {
      enabled: true,
      keys: [{ env: "ANTHROPIC_API_KEY", provider: "anthropic", secret: "k1" }],
      unsupported: [],
    });
    // A second boot finds what the first made and takes a changed key.
    expect(await ensureInstallRoot(database.db)).toBe(rootId);
    await seedServerProviderKeys(database.db, vault, rootId, {
      enabled: true,
      keys: [{ env: "ANTHROPIC_API_KEY", provider: "anthropic", secret: "k2" }],
      unsupported: [],
    });
    const [key] = await database.db
      .select()
      .from(credential)
      .where(eq(credential.tenantId, rootId));
    expect(await vault.material(key!.id)).toEqual({
      kind: "api-key",
      value: "k2",
    });
    const connections = await database.db
      .select()
      .from(modelProvider)
      .where(eq(modelProvider.tenantId, rootId));
    expect(connections.map((row) => row.credentialId)).toEqual([key!.id]);
    auth = createHubAuth(database.db, {
      baseURL: "http://localhost:3999",
      secret: randomBytes(32).toString("hex"),
      trustedOrigins: ["http://localhost:3999"],
      onUserCreated: (userId) => joinInstallRoot(database.db, rootId, userId),
    });
  });

  afterAll(async () => {
    await database?.close();
    await admin.unsafe(
      `drop database if exists "${databaseName}" with (force)`,
    );
    await admin.end();
  });

  test("an empty database migrates to one install root holding the shared roles", async () => {
    const roots = await database.db
      .select()
      .from(tenant)
      .where(eq(tenant.kind, "install"));
    expect(roots.map((row) => row.id)).toEqual([rootId]);
  });

  test("signing up makes a person a member of the install root who may only create workspaces", async () => {
    const person = await signUp("ada");
    const access = await resolveAccess(database.db, rootId, person.id);
    expect(access.kind).toBe("ok");
    if (access.kind !== "ok") return;
    expect(access.roleIds).toEqual([WORKSPACE_CREATOR_ROLE.id]);
    expect(access.grants).toEqual([
      { resource: "tenant:*", action: "create", effect: "allow" },
    ]);
  });

  test("a workspace is created under the root with its creator as owner, and listed to them only", async () => {
    const owner = await signUp("grace");
    const stranger = await signUp("linus");
    const workspaceId = await workspaceOf(owner);
    const [row] = await database.db
      .select()
      .from(tenant)
      .where(eq(tenant.id, workspaceId));
    expect(row).toMatchObject({ kind: "workspace", parentId: rootId });
    const call = hub((app) =>
      app.route("/api/workspaces", createWorkspaceRoutes(database.db, rootId)),
    );
    expect(await (await call(owner, "GET", "/api/workspaces")).json()).toEqual({
      data: [{ id: workspaceId, name: "grace's workspace" }],
    });
    expect(
      await (await call(stranger, "GET", "/api/workspaces")).json(),
    ).toEqual({
      data: [],
    });
    // The root's creator role does not reach the workspaces below it.
    expect(
      (await resolveAccess(database.db, workspaceId, stranger.id)).kind,
    ).toBe("not_member");
  });

  test("a project is private to its members: a workspace role does not reach it, and suspension in the workspace refuses it", async () => {
    const owner = await signUp("barbara");
    const reader = await signUp("ken");
    const workspaceId = await workspaceOf(owner);
    const { projectId, tenantId } = await projectIn(workspaceId, owner);
    const join = async (tenant: string) => {
      const [joined] = await database.db
        .insert(membership)
        .values({
          id: `m${randomBytes(6).toString("hex")}`,
          tenantId: tenant,
          userId: reader.id,
        })
        .returning();
      await database.db
        .insert(membershipRole)
        .values({ membershipId: joined!.id, roleId: MEMBER_ROLE.id });
      return joined!;
    };
    const inWorkspace = await join(workspaceId);

    const app = new Hono<SessionEnv>();
    app.use("*", async (c, next) => {
      c.set("user", people.get(c.req.header("x-user") ?? "") ?? null);
      c.set("session", null);
      await next();
    });
    app.use("/api/tenants/:tenantId/*", resolveTenant(database.db));
    const scoped = new Hono<AccessEnv>();
    scoped.use("/projects/:projectId", resolveProjectTenant(database.db));
    scoped.get("/projects/:projectId", requireGrant("project:*", "read"), (c) =>
      c.json({ tenant: c.get("tenant").id }),
    );
    scoped.post(
      "/projects/:projectId",
      requireGrant("project:*", "manage"),
      (c) => c.json({ tenant: c.get("tenant").id }),
    );
    app.route("/api/tenants/:tenantId", scoped);
    const request = (person: SessionUser, method: string) =>
      app.request(`/api/tenants/${workspaceId}/projects/${projectId}`, {
        method,
        headers: { "x-user": person.id },
      });
    const service = createAccessService(database.db);

    // A workspace member who is not the project's stays in the workspace, where services refuse it.
    expect(await (await request(reader, "GET")).json()).toEqual({
      tenant: workspaceId,
    });
    expect(await service.authorizeProject(reader.id, projectId, "read")).toBe(
      false,
    );

    await join(tenantId);
    const read = await request(reader, "GET");
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ tenant: tenantId });
    const refused = await request(reader, "POST");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: {
        code: "forbidden",
        message: "You do not have permission to perform this action",
      },
    });
    expect((await request(owner, "POST")).status).toBe(200);
    expect(await service.authorizeProject(reader.id, projectId, "read")).toBe(
      true,
    );
    expect(await service.authorizeProject(reader.id, projectId, "manage")).toBe(
      false,
    );
    expect(await service.authorizeProject(owner.id, projectId, "manage")).toBe(
      true,
    );

    const members = hub((app) =>
      app.route(
        "/api/tenants/:tenantId/members",
        createMemberRoutes(database.db),
      ),
    );
    const membersOf = `/api/tenants/${workspaceId}/members`;
    const listed = (await (await members(owner, "GET", membersOf)).json()) as {
      data: { membershipId: string; userId: string }[];
    };
    expect(listed.data.map((each) => each.userId).sort()).toEqual(
      [owner.id, reader.id].sort(),
    );
    // A member may read who else is a member, but only one who manages memberships changes them.
    expect(
      (
        await members(reader, "PATCH", `${membersOf}/${inWorkspace.id}`, {
          status: "suspended",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await members(owner, "PATCH", `${membersOf}/${inWorkspace.id}`, {
          status: "suspended",
        })
      ).status,
    ).toBe(200);
    expect(await service.authorizeProject(reader.id, projectId, "read")).toBe(
      false,
    );
    const ownersMembership = listed.data.find(
      (each) => each.userId === owner.id,
    )!.membershipId;
    expect(
      (await members(owner, "DELETE", `${membersOf}/${ownersMembership}`))
        .status,
    ).toBe(409);
    expect(
      (await members(owner, "DELETE", `${membersOf}/${inWorkspace.id}`)).status,
    ).toBe(204);
    expect(
      (await resolveAccess(database.db, workspaceId, reader.id)).kind,
    ).toBe("not_member");
  });

  test("RunControl actors are scoped to the tenant's labels", async () => {
    const owner = await signUp("edsger");
    const workspaceId = await workspaceOf(owner);
    const { projectId, tenantId } = await projectIn(workspaceId, owner);
    const service = createAccessService(database.db);
    expect(await service.actorFor(owner.id, workspaceId)).toEqual({
      principal: owner.id,
      scope: { workspace: workspaceId },
    });
    expect(await service.actorFor(owner.id, tenantId, { erase: true })).toEqual(
      {
        principal: owner.id,
        scope: { workspace: workspaceId, project: projectId },
        erase: true,
      },
    );
    const stranger = await signUp("niklaus");
    await expect(service.actorFor(stranger.id, tenantId)).rejects.toThrow(
      "forbidden",
    );
    expect(
      service.actorForRun({
        runId: "r1",
        principal: owner.id,
        labels: { workspace: workspaceId, project: projectId, role: "coder" },
      }),
    ).toEqual({
      principal: owner.id,
      scope: { workspace: workspaceId, project: projectId },
    });
    expect(await tenantChainIds(database.db, tenantId)).toEqual([
      tenantId,
      workspaceId,
      rootId,
    ]);
  });

  test("an invitation makes its recipient a member with the role, once, and an admin cannot invite an owner", async () => {
    const owner = await signUp("frances");
    const recipient = await signUp("donald");
    const workspaceId = await workspaceOf(owner);
    const invitations = createInvitationRoutes({
      db: database.db,
      publicURL: new URL("http://localhost:3999"),
    });
    const call = hub((app) => {
      app.route("/api/tenants/:tenantId/invitations", invitations.management);
      app.route("/api/invitations", invitations.recipient);
      app.route("/api/tenants/:tenantId/roles", createRoleRoutes(database.db));
      app.route("/api/me", createMembershipRoutes(database.db));
    });

    const roles = await call(owner, "GET", `/api/tenants/${workspaceId}/roles`);
    expect(roles.status).toBe(200);
    const listed = (await roles.json()) as { data: { id: string }[] };
    expect(listed.data.map((role) => role.id).sort()).toEqual(
      [ADMIN_ROLE.id, MEMBER_ROLE.id, OWNER_ROLE.id].sort(),
    );

    const invite = {
      idempotencyKey: `k${randomBytes(6).toString("hex")}`,
      email: recipient.email,
      roleId: ADMIN_ROLE.id,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
    const created = await call(
      owner,
      "POST",
      `/api/tenants/${workspaceId}/invitations`,
      invite,
    );
    expect(created.status).toBe(201);
    const { invitation } = (await created.json()) as {
      invitation: { id: string; state: string; invitedBy: string };
    };
    expect(invitation).toMatchObject({ state: "pending", invitedBy: owner.id });
    const replay = await call(
      owner,
      "POST",
      `/api/tenants/${workspaceId}/invitations`,
      invite,
    );
    expect(replay.status).toBe(200);

    const accepted = await call(
      recipient,
      "POST",
      `/api/invitations/${invitation.id}/accept`,
      {},
    );
    expect(accepted.status).toBe(200);
    const body = (await accepted.json()) as {
      state: string;
      membershipId: string;
    };
    expect(body.state).toBe("activated");
    const again = await call(
      recipient,
      "POST",
      `/api/invitations/${invitation.id}/accept`,
      {},
    );
    expect(
      ((await again.json()) as { membershipId: string }).membershipId,
    ).toBe(body.membershipId);

    const access = await resolveAccess(database.db, workspaceId, recipient.id);
    expect(access.kind === "ok" && access.roleIds).toEqual([ADMIN_ROLE.id]);
    const memberships = (await (
      await call(recipient, "GET", "/api/me/memberships")
    ).json()) as {
      data: { tenantId: string; roles: { id: string; name: string }[] }[];
    };
    expect(
      memberships.data.find((row) => row.tenantId === workspaceId)?.roles,
    ).toEqual([{ id: ADMIN_ROLE.id, name: "admin" }]);

    // The new admin may invite a member but not an owner.
    const third = await signUp("alan");
    const ownerInvite = await call(
      recipient,
      "POST",
      `/api/tenants/${workspaceId}/invitations`,
      {
        ...invite,
        idempotencyKey: `k${randomBytes(6).toString("hex")}`,
        email: third.email,
        roleId: OWNER_ROLE.id,
      },
    );
    expect(ownerInvite.status).toBe(403);
    expect(await ownerInvite.json()).toEqual({
      code: "invitation_delegation_refused",
    });
    const memberInvite = await call(
      recipient,
      "POST",
      `/api/tenants/${workspaceId}/invitations`,
      {
        ...invite,
        idempotencyKey: `k${randomBytes(6).toString("hex")}`,
        email: third.email,
        roleId: MEMBER_ROLE.id,
      },
    );
    expect(memberInvite.status).toBe(201);

    // Someone else cannot read or accept an invitation that names another address.
    const stranger = await signUp("barbara-l");
    const peek = await call(
      stranger,
      "GET",
      `/api/invitations/${invitation.id}`,
    );
    expect(peek.status).toBe(404);
  });
});
