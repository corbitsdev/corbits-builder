import { type } from "arktype";
import { and, eq, inArray, ne } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { describeRoute } from "hono-openapi";
import type { Database, DatabaseExecutor } from "../db/index.ts";
import {
  membership,
  membershipRole,
  role,
  tenant,
  user,
} from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import { body, security } from "../http/route-parts.ts";
import {
  assertAllowed,
  requireGrant,
  requireSession,
  type AccessEnv,
  type SessionEnv,
} from "./index.ts";
import { after, newestFirst, page, pageQuery, type PageQuery } from "./page.ts";
import { OWNER_ROLE } from "./roles.ts";
import { rolesOffered } from "./tenancy.ts";

/** A person's memberships across tenants, with each tenant's name and the roles held there. */
export async function listMemberships(
  db: DatabaseExecutor,
  userId: string,
  query: PageQuery,
) {
  const rows = await db
    .select({ membership, tenant })
    .from(membership)
    .innerJoin(tenant, eq(tenant.id, membership.tenantId))
    .where(
      and(
        eq(membership.userId, userId),
        after(membership.createdAt, membership.id, query.cursor),
      ),
    )
    .orderBy(...newestFirst(membership.createdAt, membership.id))
    .limit(query.limit);
  const ids = rows.map((row) => row.membership.id);
  const held =
    ids.length === 0
      ? []
      : await db
          .select({
            membershipId: membershipRole.membershipId,
            id: role.id,
            name: role.name,
          })
          .from(membershipRole)
          .innerJoin(role, eq(role.id, membershipRole.roleId))
          .where(inArray(membershipRole.membershipId, ids));
  const data = rows.map((row) => ({
    membershipId: row.membership.id,
    tenantId: row.tenant.id,
    tenantName: row.tenant.name,
    tenantSlug: row.tenant.slug,
    status: row.membership.status,
    roles: held
      .filter((entry) => entry.membershipId === row.membership.id)
      .map(({ id, name }) => ({ id, name })),
  }));
  return page(data, rows.at(-1)?.membership, query.limit);
}

/** `GET /memberships`, mounted at `/api/me`: the caller's memberships, as the web pages them. */
export function createMembershipRoutes(db: DatabaseExecutor) {
  const app = new Hono<SessionEnv>();
  app.get(
    "/memberships",
    describeRoute({
      tags: ["User"],
      operationId: "listMemberships",
      description:
        "The caller's memberships across tenants, with the tenant's name and the roles held there.",
      responses: { 200: { description: "One page, newest first" } },
    }),
    requireSession,
    async (c) =>
      c.json(
        await listMemberships(
          db,
          c.get("user")!.id,
          pageQuery({
            cursor: c.req.query("cursor"),
            limit: c.req.query("limit"),
          }),
        ),
      ),
  );
  return app;
}

/**
 * `GET /`, mounted at `/api/tenants/:tenantId/roles` behind the tenant middleware: the roles a
 * tenant offers.
 */
export function createRoleRoutes(db: DatabaseExecutor) {
  const app = new Hono<AccessEnv>();
  app.get(
    "/",
    describeRoute({
      tags: ["Roles"],
      operationId: "listRoles",
      description: "The shared system roles the tenant offers and its own.",
      responses: { 200: { description: "One page, newest first" } },
    }),
    requireGrant("role:*", "read"),
    async (c) => {
      const current = c.get("tenant");
      const query = pageQuery({
        cursor: c.req.query("cursor"),
        limit: c.req.query("limit"),
      });
      const rows = await db
        .select()
        .from(role)
        .where(
          and(
            rolesOffered(current),
            after(role.createdAt, role.id, query.cursor),
          ),
        )
        .orderBy(...newestFirst(role.createdAt, role.id))
        .limit(query.limit);
      return c.json(
        page(
          rows.map((row) => ({
            id: row.id,
            tenantId: row.tenantId ?? current.id,
            name: row.name,
            isSystem: row.isSystem,
            createdAt: row.createdAt.toISOString(),
          })),
          rows.at(-1),
          query.limit,
        ),
      );
    },
  );
  return app;
}

const MemberChange = type({ "+": "reject", status: "'active' | 'suspended'" });

/** The roles each membership holds, by membership id. */
async function rolesHeld(db: DatabaseExecutor, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return db
    .select({
      membershipId: membershipRole.membershipId,
      id: role.id,
      name: role.name,
    })
    .from(membershipRole)
    .innerJoin(role, eq(role.id, membershipRole.roleId))
    .where(inArray(membershipRole.membershipId, [...ids]));
}

/**
 * The tenant's own members, mounted at `/api/tenants/:tenantId/members` behind the tenant
 * middleware: listed under `membership:*` read, and suspended, reinstated or removed under
 * `membership:<id>` manage. A suspended member keeps their roles but reaches nothing in the tenant
 * or below it until reinstated. The tenant's last active owner can be neither suspended nor
 * removed, so someone can always manage it.
 */
export function createMemberRoutes(db: Database["db"]) {
  const app = new Hono<AccessEnv>();

  // A membership of the path's tenant itself; one up the chain is not found here.
  async function member(tx: DatabaseExecutor, c: Context<AccessEnv>) {
    const id = c.req.param("membershipId") ?? "";
    const [row] = await tx
      .select()
      .from(membership)
      .where(
        and(eq(membership.id, id), eq(membership.tenantId, c.get("tenant").id)),
      )
      .for("update");
    if (!row) throw new RequestError(404, "membership_not_found");
    return row;
  }

  // Locks the tenant's active owners, so two owners cannot each take the other out at once.
  async function keepsAnOwner(
    tx: DatabaseExecutor,
    row: { id: string; tenantId: string },
  ) {
    const others = await tx
      .select({ id: membership.id })
      .from(membership)
      .innerJoin(membershipRole, eq(membershipRole.membershipId, membership.id))
      .where(
        and(
          eq(membership.tenantId, row.tenantId),
          eq(membership.status, "active"),
          eq(membershipRole.roleId, OWNER_ROLE.id),
          ne(membership.id, row.id),
        ),
      )
      .for("update", { of: membership });
    const [owns] = await tx
      .select({ roleId: membershipRole.roleId })
      .from(membershipRole)
      .where(
        and(
          eq(membershipRole.membershipId, row.id),
          eq(membershipRole.roleId, OWNER_ROLE.id),
        ),
      );
    if (owns !== undefined && others.length === 0)
      throw new RequestError(409, "membership_last_owner");
  }

  app.get(
    "/",
    describeRoute({
      tags: ["Members"],
      operationId: "listMembers",
      description:
        "The people who are members of the tenant itself, with their status and the roles they hold there.",
      security,
      responses: { 200: { description: "One page, newest first" } },
    }),
    requireGrant("membership:*", "read"),
    async (c) => {
      const query = pageQuery({
        cursor: c.req.query("cursor"),
        limit: c.req.query("limit"),
      });
      const rows = await db
        .select({ membership, user: { name: user.name, email: user.email } })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(
          and(
            eq(membership.tenantId, c.get("tenant").id),
            after(membership.createdAt, membership.id, query.cursor),
          ),
        )
        .orderBy(...newestFirst(membership.createdAt, membership.id))
        .limit(query.limit);
      const held = await rolesHeld(
        db,
        rows.map((row) => row.membership.id),
      );
      return c.json(
        page(
          rows.map((row) => ({
            membershipId: row.membership.id,
            userId: row.membership.userId,
            name: row.user.name,
            email: row.user.email,
            status: row.membership.status,
            roles: held
              .filter((entry) => entry.membershipId === row.membership.id)
              .map(({ id, name }) => ({ id, name })),
            createdAt: row.membership.createdAt.toISOString(),
          })),
          rows.at(-1)?.membership,
          query.limit,
        ),
      );
    },
  );

  app.patch(
    "/:membershipId",
    describeRoute({
      tags: ["Members"],
      operationId: "updateMember",
      description:
        "Suspends a member, cutting them off from the tenant and everything below it, or reinstates one.",
      security,
      responses: {
        200: { description: "The membership's id and status as now kept" },
        404: { description: "The tenant has no such member" },
        409: { description: "The member is the tenant's last active owner" },
      },
    }),
    async (c) => {
      assertAllowed(c, `membership:${c.req.param("membershipId")}`, "manage");
      const input = MemberChange(await body(c));
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_member_change", {
          issues: input,
        });
      const changed = await db.transaction(async (tx) => {
        const row = await member(tx, c);
        if (input.status === "suspended" && row.status === "active")
          await keepsAnOwner(tx, row);
        await tx
          .update(membership)
          .set({ status: input.status })
          .where(eq(membership.id, row.id));
        return { membershipId: row.id, status: input.status };
      });
      return c.json(changed);
    },
  );

  app.delete(
    "/:membershipId",
    describeRoute({
      tags: ["Members"],
      operationId: "removeMember",
      description:
        "Removes a member and the roles they held in the tenant. Removing does not reach their memberships of the tenants below.",
      security,
      responses: {
        204: { description: "Removed" },
        404: { description: "The tenant has no such member" },
        409: { description: "The member is the tenant's last active owner" },
      },
    }),
    async (c) => {
      assertAllowed(c, `membership:${c.req.param("membershipId")}`, "manage");
      await db.transaction(async (tx) => {
        const row = await member(tx, c);
        if (row.status === "active") await keepsAnOwner(tx, row);
        await tx.delete(membership).where(eq(membership.id, row.id));
      });
      return c.body(null, 204);
    },
  );
  return app;
}
