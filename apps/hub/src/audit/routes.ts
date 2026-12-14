import type { Env, Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { ProjectAuditPage } from "@corbits-builder/schemas/audit";
import { actorOf } from "../access/index.ts";
import { RequestError } from "../http/errors.ts";
import { security } from "../http/route-parts.ts";
import { renderProjectError } from "../http/refusal.ts";
import type { createProjectAuditService } from "./service.ts";

const QUERY_KEYS = ["beforeTime", "beforeId", "limit"];

/** `GET /:projectId/audit`, mounted on the projects router. */
export function mountProjectAuditRoutes<E extends Env>(
  app: Hono<E>,
  service: ReturnType<typeof createProjectAuditService>,
): void {
  app.get(
    "/:projectId/audit",
    describeRoute({
      tags: ["Projects"],
      operationId: "readProjectAudit",
      security,
      parameters: [
        ...["tenantId", "projectId"].map((name) => ({
          name,
          in: "path" as const,
          required: true,
          schema: { type: "string" as const },
        })),
        { name: "beforeTime", in: "query", schema: { type: "string" } },
        { name: "beforeId", in: "query", schema: { type: "string" } },
        {
          name: "limit",
          in: "query",
          schema: { type: "integer", minimum: 1, maximum: 100 },
        },
      ],
      responses: {
        200: {
          description: "Redacted persisted product events, newest first",
          content: {
            "application/json": { schema: resolver(ProjectAuditPage) },
          },
        },
        400: { description: "Invalid query or incomplete cursor" },
        403: { description: "Current project read authority required" },
        404: { description: "Project not found" },
      },
    }),
    async (c) => {
      try {
        const query = c.req.query();
        if (Object.keys(query).some((key) => !QUERY_KEYS.includes(key)))
          throw new RequestError(400, "invalid_audit_query");
        const page = await service.read(
          actorOf(c).id,
          c.req.param("projectId") ?? "",
          {
            ...(query["beforeTime"] !== undefined ||
            query["beforeId"] !== undefined
              ? {
                  before: {
                    occurredAt: query["beforeTime"],
                    id: query["beforeId"],
                  },
                }
              : {}),
            ...(query["limit"] !== undefined
              ? { limit: Number(query["limit"]) }
              : {}),
          },
        );
        c.header("cache-control", "no-store");
        return c.json(page);
      } catch (error) {
        return renderProjectError(c, error);
      }
    },
  );
}
