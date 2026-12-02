import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { type } from "arktype";
import { contentDispositionHeader } from "@corbits/artifacts";
import type { DB } from "@intx/db";
import {
  createResolveTenant,
  requireAuth,
  type TenantEnv,
} from "@intx/hub-api";
import { DiagnosticsExportQuery } from "@corbits-builder/schemas/diagnostics";
import { actorOf } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import type { DiagnosticsService } from "./service.ts";

const ARCHIVE = "/diagnostics/archive";

export function createDiagnosticsRoutes(
  db: DB["db"],
  service: DiagnosticsService,
) {
  const app = new Hono<TenantEnv>();
  // A named path, not a wildcard: this app is mounted on the tenant path other routes share.
  app.use(ARCHIVE, requireAuth, createResolveTenant({ db }));
  mountDiagnosticsRoutes(app, service);
  return app;
}

export function mountDiagnosticsRoutes(
  app: Hono<TenantEnv>,
  service: DiagnosticsService,
) {
  app.get(
    ARCHIVE,
    describeRoute({
      tags: ["Diagnostics"],
      operationId: "exportDiagnostics",
      description:
        "Downloads a zip of diagnostics for the projects of the workspace the person reads, or only those named by a repeated projectId query parameter; an id that is not one of them is left out. The zip holds each project's latest run logs, the agent spans the hub has seen since it started, and its audit events, listed in manifest.json. Every file is redacted first: credentials, Authorization and Cookie headers, keys and tokens, and each project's private values are removed. Only a person who may manage the workspace's settings can download it.",
      security: [{ sessionCookie: [] }, { deviceBearer: [] }],
      responses: {
        200: {
          description: "The workspace's diagnostics zip",
          content: {
            "application/zip": { schema: { type: "string", format: "binary" } },
          },
        },
        400: {
          description:
            "A query parameter other than projectId was sent, or a projectId is invalid",
        },
        401: { description: "Authentication required" },
        403: { description: "Workspace settings management required" },
      },
    }),
    async (c) => {
      try {
        const query = DiagnosticsExportQuery(c.req.queries());
        if (query instanceof type.errors)
          throw new ProjectError(400, "invalid_diagnostics_query");
        // An export is a person's own download: an agent's token never reads one.
        const user = c.get("user");
        if (!user || c.get("principal").kind !== "user")
          throw new ProjectError(403, "diagnostics_requires_user");
        const { filename, archive } = await service.workspace(
          actorOf(c),
          user.id,
          query.projectId,
        );
        return new Response(archive, {
          headers: {
            "content-type": "application/zip",
            "content-disposition": contentDispositionHeader(
              "attachment",
              filename,
            ),
            "cache-control": "no-store",
          },
        });
      } catch (error) {
        if (error instanceof ProjectError)
          return c.json({ code: error.code }, error.status);
        throw error;
      }
    },
  );
}
