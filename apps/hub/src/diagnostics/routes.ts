import { Hono, type Context } from "hono";
import { describeRoute } from "hono-openapi";
import { type } from "arktype";
import { contentDispositionHeader } from "@corbits/artifacts";
import type { DB } from "@intx/db";
import {
  createResolveTenant,
  requireAuth,
  type TenantEnv,
} from "@intx/hub-api";
import {
  DiagnosticsExportQuery,
  DiagnosticsQuery,
} from "@corbits-builder/schemas/diagnostics";
import { actorOf, resolveProjectTenant } from "../projects/authorization.ts";
import { ProjectError } from "../projects/errors.ts";
import type { DiagnosticsService } from "./service.ts";

const WORKSPACE_ARCHIVE = "/diagnostics/archive";
const PROJECT_ARCHIVE = "/projects/:projectId/trace/archive";

const security = [{ sessionCookie: [] }, { deviceBearer: [] }];

const zipContent = {
  "application/zip": { schema: { type: "string" as const, format: "binary" } },
};

// An export is a person's own download: an agent's token never reads one.
async function download<Query>(
  c: Context<TenantEnv>,
  readQuery: (queries: Record<string, string[]>) => Query | type.errors,
  build: (
    userId: string,
    query: Query,
  ) => Promise<{
    filename: string;
    archive: Uint8Array<ArrayBuffer>;
  }>,
) {
  try {
    const query = readQuery(c.req.queries());
    if (query instanceof type.errors)
      throw new ProjectError(400, "invalid_diagnostics_query");
    const user = c.get("user");
    if (!user || c.get("principal").kind !== "user")
      throw new ProjectError(403, "diagnostics_requires_user");
    const built = await build(user.id, query);
    return new Response(built.archive, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": contentDispositionHeader(
          "attachment",
          built.filename,
        ),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof ProjectError)
      return c.json({ code: error.code }, error.status);
    throw error;
  }
}

export function createDiagnosticsRoutes(
  db: DB["db"],
  service: DiagnosticsService,
) {
  const app = new Hono<TenantEnv>();
  // Named paths, not a wildcard: this app is mounted on the tenant path other routes share.
  app.use(WORKSPACE_ARCHIVE, requireAuth, createResolveTenant({ db }));
  app.use(
    PROJECT_ARCHIVE,
    requireAuth,
    createResolveTenant({ db }),
    resolveProjectTenant(db),
  );
  mountDiagnosticsRoutes(app, service);
  return app;
}

export function mountDiagnosticsRoutes(
  app: Hono<TenantEnv>,
  service: DiagnosticsService,
) {
  app.get(
    WORKSPACE_ARCHIVE,
    describeRoute({
      tags: ["Diagnostics"],
      operationId: "exportDiagnostics",
      description:
        "Downloads a zip of diagnostics for the projects of the workspace the person reads, or only those named by a repeated projectId query parameter; an id that is not one of them is left out. The zip holds each project's latest run logs, the agent spans the hub has seen since it started, and its audit events, listed in manifest.json. Every file is redacted first: credentials, Authorization and Cookie headers, keys and tokens, and each project's private values are removed. Only a person who may manage the workspace's settings can download it.",
      security,
      responses: {
        200: {
          description: "The workspace's diagnostics zip",
          content: zipContent,
        },
        400: {
          description:
            "A query parameter other than projectId was sent, or a projectId is invalid",
        },
        401: { description: "Authentication required" },
        403: { description: "Workspace settings management required" },
      },
    }),
    (c) =>
      download(c, DiagnosticsExportQuery, (userId, query) =>
        service.workspace(actorOf(c), userId, query.projectId),
      ),
  );
  app.get(
    PROJECT_ARCHIVE,
    describeRoute({
      tags: ["Diagnostics"],
      operationId: "exportProjectTrace",
      description:
        "Downloads a zip of one project's trace: its latest run logs, the agent spans the hub has seen since it started, and its audit events, listed in manifest.json. Every file is redacted first: credentials, Authorization and Cookie headers, keys and tokens, and the project's private values are removed.",
      security,
      responses: {
        200: { description: "The project's trace zip", content: zipContent },
        400: {
          description: "A query parameter was sent, or the id is invalid",
        },
        401: { description: "Authentication required" },
        403: { description: "Project read authority required" },
        404: { description: "Project unavailable in this tenant" },
      },
    }),
    (c) =>
      download(c, DiagnosticsQuery, () =>
        service.projectTrace(actorOf(c), c.req.param("projectId")),
      ),
  );
}
