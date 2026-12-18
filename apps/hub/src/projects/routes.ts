import { type } from "arktype";
import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { getLogger } from "@corbits-builder/log";
import type { Actor } from "@corbits-builder/run-control";
import {
  ProjectExport,
  ProjectImportReceipt,
  ProjectLifecycleReceipt,
  ProjectMutation,
  ProjectMutationReceipt,
  ProjectShipReceipt,
  ProjectView,
  ProjectSummaryList,
  type ProjectExport as ProjectExportFile,
} from "@corbits-builder/schemas/project";
import { readProjectImport } from "@corbits-builder/schemas/project-import";
import {
  PLANNED_DOCUMENT_KINDS,
  importedProjectMessage,
} from "../config/import.ts";
import { MODEL_CHOICE_REFUSALS } from "../config/models.ts";
import { readJson } from "../lib/json.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import type { HubServices } from "../services.ts";
import { RequestError } from "../http/errors.ts";
import { requireJson } from "../http/route-parts.ts";
import { actorOf } from "../access/index.ts";
import { resolveProjectTenant } from "./access.ts";
import { answer, type ProjectContext, type ProjectEnv } from "./http.ts";
import { createProjectLifecycle } from "./lifecycle.ts";
import {
  createProjectNextStep,
  mountProjectNextStepRoutes,
  type LiveAppStates,
} from "./next-step.ts";
import { createProjectService, type ProjectCaller } from "./service.ts";

const log = getLogger(["corbits-builder", "hub", "projects"]);

/** Files an imported project's documents and materials, marking those approved in the file as the person's. */
export type ProjectImports = {
  file(
    caller: ProjectCaller,
    projectId: string,
    file: ProjectExportFile,
  ): Promise<void>;
};

export type ProjectRoutesDeps = {
  readonly services: HubServices;
  readonly liveApps: LiveAppStates;
  readonly imports: ProjectImports;
  /** Runs after each project write that succeeded, such as re-running the checks it made stale. */
  afterWrite?(c: ProjectContext, projectId: string): void;
  /** Mounts the other features that live under a project's path on this router. */
  features?(app: Hono<ProjectEnv>): void;
};

const caller = (c: ProjectContext): ProjectCaller => actorOf(c);

const security = [{ sessionCookie: [] }, { deviceBearer: [] }];
const tenantParameter = {
  name: "tenantId",
  in: "path" as const,
  required: true,
  schema: { type: "string" as const },
};
const projectParameter = {
  name: "projectId",
  in: "path" as const,
  required: true,
  schema: { type: "string" as const },
};

export function createProjectRoutes(deps: ProjectRoutesDeps) {
  const { services } = deps;
  const { coordinators } = services;
  const app = new Hono<ProjectEnv>();
  const codeRoles = CATALOG.roles
    .filter((role) => role.writesCode === true)
    .map((role) => role.name);
  const service = createProjectService({
    db: services.db,
    access: services.access,
    coordinators,
    codeRoles,
  });
  const lifecycle = createProjectLifecycle({
    db: services.db,
    runs: services.runs,
    dataDir: services.dataDir,
    access: services.access,
    coordinators,
    workspaces: services.workspaces,
    service,
  });
  const nextStep = createProjectNextStep({
    db: services.db,
    runs: services.runs,
    liveApps: deps.liveApps,
    writesCode: (role) => CATALOG.role(role)?.writesCode === true,
  });

  // The person, acting in the project's own tenant, once they may read it.
  const projectActor = async (c: ProjectContext, projectId: string) => {
    const view = await service.read(caller(c), projectId);
    return {
      view,
      actor: await services.access.actorFor(caller(c).id, view.tenantId),
    };
  };

  // The create's own failure is what the caller sees; a project left unarchived only keeps its card.
  async function archiveFailedCreate(c: ProjectContext, projectId: string) {
    try {
      await lifecycle.archive(caller(c), projectId);
    } catch (error) {
      log.warn("Archiving failed project create {projectId} failed", {
        projectId,
        ...errorCode(error),
        ...requestErrorMetadata(error),
      });
    }
  }

  // A new project gets its coordinator and, when the person typed one, its opening message. A
  // project whose coordinator cannot start is archived, so the failed create leaves no card behind;
  // a retry replays the receipt and starts it again. One refused only for want of a model profile
  // stays, and starts once one resolves.
  async function startNewProject(
    c: ProjectContext,
    projectId: string,
    opening: string | undefined,
  ) {
    let actor: Actor;
    try {
      ({ actor } = await projectActor(c, projectId));
      await coordinators.ensure(actor, projectId);
    } catch (error) {
      if (
        !(error instanceof RequestError && error.code in MODEL_CHOICE_REFUSALS)
      )
        await archiveFailedCreate(c, projectId);
      throw error;
    }
    if (opening === undefined) return;
    try {
      await coordinators.message(actor, projectId, opening);
    } catch (error) {
      await archiveFailedCreate(c, projectId);
      throw error;
    }
  }

  // Every route under a project acts in the project's own tenant.
  app.use("/:projectId", resolveProjectTenant(services.db.db));
  app.use("/:projectId/*", resolveProjectTenant(services.db.db));
  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });
  if (deps.afterWrite) {
    const afterWrite = deps.afterWrite;
    app.use("/:projectId/*", async (c, next) => {
      await next();
      if (c.req.method === "GET" || !c.res.ok) return;
      afterWrite(c, c.req.param("projectId"));
    });
  }

  app.post(
    "/import",
    describeRoute({
      tags: ["Projects"],
      operationId: "importProject",
      description:
        "Creates a new project from a project.json file exported from another project, and starts its coordinator. Each document in the file is saved as version 1, and documents that were approved in the original are marked as approved by you. Each entry in `materials` is saved as a material. A file in the older solutions-builder.project format is converted first, and any document type this app does not have is saved as a material instead.",
      security,
      parameters: [
        tenantParameter,
        {
          name: "profile",
          in: "query",
          required: false,
          schema: { type: "string" },
        },
      ],
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ProjectExport) } },
      },
      responses: {
        200: {
          description:
            "The new project's id. For a converted file, `omitted` lists the document types that were left out.",
          content: {
            "application/json": { schema: resolver(ProjectImportReceipt) },
          },
        },
        400: {
          description: "Invalid project file, or two documents of one kind",
        },
        401: { description: "Authentication required" },
        403: { description: "Project create or artifact write refused" },
        409: {
          description: "Tenant slug conflict or coordinator start failed",
        },
        415: { description: "JSON content type required" },
      },
    }),
    (c) =>
      answer(c, async () => {
        const refused = requireJson(c);
        if (refused) return refused;
        const input = await readJson(c.req);
        if (input === undefined) throw new RequestError(400, "invalid_json");
        const read = readProjectImport(input);
        if (read instanceof type.errors)
          throw new RequestError(400, "invalid_project_import", {
            issues: read,
          });
        const { file, omitted } = read;
        const materials = file.materials ?? [];
        const kinds = file.documents.map((document) => document.kind);
        if (new Set(kinds).size !== kinds.length)
          throw new RequestError(400, "duplicate_document_kind");
        const profile = c.req.query("profile");
        const projectId = `i-${crypto.randomUUID().replaceAll("-", "")}`;
        await service.mutate(caller(c), projectId, {
          mutationId: crypto.randomUUID(),
          idempotencyKey: crypto.randomUUID(),
          command: "create_project",
          payload: {
            title: file.title,
            ...(profile === undefined ? {} : { profile }),
          },
        });
        try {
          await deps.imports.file(caller(c), projectId, file);
        } catch (error) {
          await archiveFailedCreate(c, projectId);
          throw error;
        }
        // The coordinator starts after filing, so its first look at the document list already
        // shows every imported document. Without its opening message it never takes a turn.
        await startNewProject(
          c,
          projectId,
          importedProjectMessage(
            materials.map(({ title }) => title),
            kinds.includes("app"),
            PLANNED_DOCUMENT_KINDS.filter((kind) => !kinds.includes(kind)),
          ),
        );
        return c.json(ProjectImportReceipt.assert({ projectId, omitted }));
      }),
  );

  app.get(
    "/",
    describeRoute({
      tags: ["Projects"],
      operationId: "listProjects",
      security,
      parameters: [
        tenantParameter,
        {
          name: "status",
          in: "query",
          schema: { type: "string", enum: ["active", "archived", "all"] },
        },
      ],
      responses: {
        200: {
          description:
            "The workspace's projects the caller may read, oldest first; other projects are absent, never redacted. Each carries its stage: shipped when the person marked it, building once any coder run was started, even one that failed or was refused, else idea; and its last activity, the latest of a project change, a run starting or ending, and a document filed",
          content: {
            "application/json": { schema: resolver(ProjectSummaryList) },
          },
        },
        400: { description: "Invalid status filter" },
        401: { description: "Authentication required" },
        403: { description: "Tenant membership required" },
      },
    }),
    (c) =>
      answer(c, async () =>
        c.json(await service.list(caller(c), c.req.query("status"))),
      ),
  );

  app.get(
    "/:projectId",
    describeRoute({
      tags: ["Projects"],
      operationId: "readProjectStatus",
      security,
      parameters: [tenantParameter, projectParameter],
      responses: {
        200: {
          description:
            "Project identity, its tenant, lifecycle status, its active coordinator run and version lineage",
          content: { "application/json": { schema: resolver(ProjectView) } },
        },
        400: { description: "Invalid project ID" },
        401: { description: "Authentication required" },
        403: { description: "Project read refused" },
        404: { description: "Project not found in tenant" },
      },
    }),
    (c) =>
      answer(c, async () =>
        c.json(await service.read(caller(c), c.req.param("projectId"))),
      ),
  );

  app.delete(
    "/:projectId",
    describeRoute({
      tags: ["Projects"],
      operationId: "deleteProject",
      description:
        "Deletes the project for good: its runs and their logs, its documents, settings, connections, workspaces and saved app.",
      security,
      parameters: [tenantParameter, projectParameter],
      responses: {
        200: { description: "The project was deleted" },
        401: { description: "Authentication required" },
        403: { description: "Project manage authority required" },
        404: { description: "Project not found in tenant" },
      },
    }),
    (c) =>
      answer(c, async () => {
        const projectId = c.req.param("projectId");
        await service.read(caller(c), projectId);
        return c.json(await lifecycle.remove(caller(c), projectId));
      }),
  );

  app.post(
    "/:projectId/mutations",
    describeRoute({
      tags: ["Projects"],
      operationId: "mutateProject",
      security,
      parameters: [tenantParameter, projectParameter],
      requestBody: {
        required: true,
        content: { "application/json": { schema: resolver(ProjectMutation) } },
      },
      responses: {
        200: {
          description:
            "Committed or byte-identically replayed mutation receipt",
          content: {
            "application/json": { schema: resolver(ProjectMutationReceipt) },
          },
        },
        400: {
          description:
            "Invalid typed mutation; protected fields are not writable",
        },
        401: { description: "Authentication required" },
        403: { description: "Project or workspace create grant refused" },
        404: { description: "Project not found in tenant" },
        409: {
          description:
            "Project, tenant slug or idempotency conflict, or the new project's coordinator could not start; a project refused with model_provider_missing or model_profile_required is kept",
        },
        415: { description: "JSON content type required" },
      },
    }),
    (c) =>
      answer(c, async () => {
        const refused = requireJson(c);
        if (refused) return refused;
        const input = await readJson(c.req);
        if (input === undefined) throw new RequestError(400, "invalid_json");
        const result = await service.mutate(
          caller(c),
          c.req.param("projectId"),
          input,
        );
        // The idea typed to start the project is the coordinator's first message, sent in the
        // request that committed the project, so a reload or a lost browser send cannot drop it.
        if (result.created)
          await startNewProject(c, result.projectId, result.opening);
        return c.body(result.body, 200, { "content-type": "application/json" });
      }),
  );

  // A project's own transition, which needs manage authority on it and repeats idempotently.
  const projectAction = (
    path: `/:projectId/${string}`,
    operationId: string,
    outcome: { description: string; schema: Parameters<typeof resolver>[0] },
    archived: string | undefined,
    act: (c: ProjectContext, projectId: string) => Promise<unknown>,
  ) =>
    app.post(
      path,
      describeRoute({
        tags: ["Projects"],
        operationId,
        security,
        parameters: [tenantParameter, projectParameter],
        responses: {
          200: {
            description: outcome.description,
            content: {
              "application/json": { schema: resolver(outcome.schema) },
            },
          },
          400: { description: "Invalid project ID" },
          401: { description: "Authentication required" },
          403: { description: "Project manage authority required" },
          404: { description: "Project not found in tenant" },
          ...(archived ? { 409: { description: archived } } : {}),
        },
      }),
      (c) =>
        answer(c, async () => c.json(await act(c, c.req.param("projectId")))),
    );
  const lifecycleOutcome = {
    description:
      "Current lifecycle receipt; repeating the same transition is idempotent, and archived projects refuse mutations until restored",
    schema: ProjectLifecycleReceipt,
  };
  projectAction(
    "/:projectId/archive",
    "archiveProject",
    lifecycleOutcome,
    undefined,
    (c, id) => lifecycle.archive(caller(c), id),
  );
  projectAction(
    "/:projectId/restore",
    "restoreProject",
    lifecycleOutcome,
    undefined,
    (c, id) => lifecycle.restore(caller(c), id),
  );
  const ship = {
    description:
      "The person's shipped mark, set or cleared; repeating it is idempotent. The project stays active, so its documents, app and coordinator stay usable",
    schema: ProjectShipReceipt,
  };
  for (const [path, operationId, shipped] of [
    ["/:projectId/ship", "shipProject", true],
    ["/:projectId/unship", "unshipProject", false],
  ] as const)
    projectAction(path, operationId, ship, "Project archived", (c, id) =>
      service.ship(caller(c), id, shipped),
    );

  app.post(
    "/:projectId/coordinator",
    describeRoute({
      tags: ["Projects"],
      operationId: "startProjectCoordinator",
      security,
      parameters: [tenantParameter, projectParameter],
      responses: {
        200: {
          description:
            "The project has a coordinator to write to, on a model profile it can run; started says whether this request started its run, which otherwise starts on the person's next message",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { started: { type: "boolean" } },
              },
            },
          },
        },
        400: { description: "Invalid project ID" },
        401: { description: "Authentication required" },
        403: { description: "Project read authority required" },
        404: { description: "Project not found in tenant" },
        409: {
          description:
            "Project archived, or the project has no model profile it can run; model_provider_missing and model_profile_required carry a message saying what to set up",
        },
      },
    }),
    (c) =>
      answer(c, async () => {
        const projectId = c.req.param("projectId");
        const { view, actor } = await projectActor(c, projectId);
        if (view.status !== "active")
          throw new RequestError(409, "project_archived");
        const { started } = await coordinators.ensure(actor, projectId);
        return c.json({ started });
      }),
  );

  mountProjectNextStepRoutes(app, nextStep, async (c) => {
    const projectId = c.req.param("projectId") ?? "";
    const { actor } = await projectActor(c, projectId);
    return { actor, projectId };
  });

  deps.features?.(app);
  return app;
}
