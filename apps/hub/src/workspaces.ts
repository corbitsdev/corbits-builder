import { type } from "arktype";
import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import {
  createChildTenant,
  requireSession,
  type SessionEnv,
} from "./access/index.ts";
import type { DatabaseExecutor } from "./db/index.ts";
import { membership, tenant } from "./db/schema.ts";
import { RequestError } from "./http/errors.ts";
import { security } from "./http/route-parts.ts";

const WorkspaceCreate = type({ name: "string > 0" });

/** Lists and creates a person's workspaces under the install root. */
export function createWorkspaceRoutes(db: DatabaseExecutor, rootId: string) {
  const app = new Hono<SessionEnv>();
  app.use("*", requireSession);
  app.get(
    "/",
    describeRoute({
      tags: ["Workspaces"],
      operationId: "listWorkspaces",
      security,
      responses: {
        200: { description: "The caller's workspaces, oldest first" },
      },
    }),
    async (c) => {
      const data = await db
        .select({ id: tenant.id, name: tenant.name })
        .from(membership)
        .innerJoin(tenant, eq(tenant.id, membership.tenantId))
        .where(
          and(
            eq(membership.userId, c.get("user")!.id),
            eq(membership.status, "active"),
            eq(tenant.kind, "workspace"),
            eq(tenant.parentId, rootId),
          ),
        )
        .orderBy(asc(tenant.createdAt), asc(tenant.id));
      return c.json({ data });
    },
  );
  app.post(
    "/",
    describeRoute({
      tags: ["Workspaces"],
      operationId: "createWorkspace",
      security,
      responses: {
        201: {
          description:
            "The workspace, under the install root; the caller owns it",
        },
        403: {
          description: "The caller may not create a workspace in the root",
        },
      },
    }),
    async (c) => {
      const input = WorkspaceCreate(await c.req.json().catch(() => null));
      if (input instanceof type.errors)
        throw new RequestError(400, "invalid_workspace");
      const created = await createChildTenant(db, {
        kind: "workspace",
        parentId: rootId,
        name: input.name,
        slug: `workspace-${crypto.randomUUID()}`,
        userId: c.get("user")!.id,
      });
      return c.json({ id: created.id }, 201);
    },
  );
  return app;
}
