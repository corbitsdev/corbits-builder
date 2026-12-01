import { and, desc, eq } from "drizzle-orm";
import type { DB } from "@intx/db";
import { principal, tenant, workflowRun } from "@intx/db/schema";
import {
  WORKFLOW_RUN_REF,
  workflowRunRepoIdForAddress,
  type WorkflowRunReader,
} from "@intx/hub-sessions";
import { AuditQuery } from "@corbits-builder/schemas/audit";
import type { DiagnosticsAudit } from "@corbits-builder/schemas/diagnostics";
import { createProjectAuditService } from "../audit/service.ts";
import { project } from "../db/schema.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  authorizeProject,
  grantAuthorization,
  reportAuthorization,
} from "../projects/authorization.ts";
import { ProjectError, projectResource } from "../projects/errors.ts";
import type { createRecentSpans } from "../telemetry/run-spans.ts";
import type { DiagnosticsStore } from "./service.ts";

// An export is for a problem at hand, so it carries each project's latest runs and audit events.
const MAX_RUNS = 50;
const AUDIT_PAGE = 100;
const MAX_AUDIT_PAGES = 10;

export function createPgDiagnosticsStore(
  db: DB["db"],
  runs: WorkflowRunReader,
  recentSpans: Pick<ReturnType<typeof createRecentSpans>, "ofProject">,
): DiagnosticsStore {
  const audit = createProjectAuditService(db);
  return {
    now: () => new Date(),
    async project(actor, projectId) {
      await authorizeProject(db, actor, projectId, "read");
      const [row] = await db
        .select({ title: project.title, values: project.values })
        .from(project)
        .where(
          and(eq(project.id, projectId), eq(project.tenantId, actor.tenantId)),
        );
      if (!row) throw new ProjectError(404, "project_not_found");
      return {
        title: row.title,
        // A value no installed plugin declares cannot be shown to be public, so it is private too.
        privateValues: Object.fromEntries(
          Object.entries(row.values).filter(([name]) => {
            const declared = CATALOG.values.get(name);
            return declared === undefined || declared.private === true;
          }),
        ),
      };
    },
    async workspaceProjects(actor, userId) {
      const allowed = await reportAuthorization(db, actor);
      if (!(await allowed("sb-settings:tenant", "manage")))
        throw new ProjectError(403, "diagnostics_management_required");
      const rows = await db
        .select({
          projectId: project.id,
          tenantId: project.tenantId,
          principalId: principal.id,
        })
        .from(project)
        .innerJoin(tenant, eq(tenant.id, project.tenantId))
        .innerJoin(
          principal,
          and(
            eq(principal.tenantId, project.tenantId),
            eq(principal.kind, "user"),
            eq(principal.refId, userId),
            eq(principal.status, "active"),
          ),
        )
        .where(eq(tenant.parentId, actor.tenantId))
        .orderBy(project.createdAt, project.id);
      const projects = [];
      for (const row of rows) {
        const member = { tenantId: row.tenantId, principalId: row.principalId };
        const reads = await grantAuthorization(db, member);
        if (await reads(projectResource(row.projectId), "read"))
          projects.push({ projectId: row.projectId, actor: member });
      }
      return projects;
    },
    async runs(actor) {
      const rows = await db
        .select({
          runId: workflowRun.id,
          address: workflowRun.address,
          status: workflowRun.status,
          createdAt: workflowRun.createdAt,
          endedAt: workflowRun.endedAt,
          failureCode: workflowRun.failureCode,
          failureMessage: workflowRun.failureMessage,
        })
        .from(workflowRun)
        .where(eq(workflowRun.tenantId, actor.tenantId))
        .orderBy(desc(workflowRun.createdAt), desc(workflowRun.id))
        .limit(MAX_RUNS);
      return rows.map((row) => ({
        runId: row.runId,
        address: row.address ?? undefined,
        status: row.status,
        createdAt: row.createdAt,
        endedAt: row.endedAt ?? undefined,
        failureCode: row.failureCode ?? undefined,
        failureMessage: row.failureMessage ?? undefined,
      }));
    },
    async runEvents(run) {
      if (run.address === undefined) return [];
      return runs.readRunEvents(
        workflowRunRepoIdForAddress(run.address),
        WORKFLOW_RUN_REF,
        run.runId,
      );
    },
    async audit(actor, projectId) {
      const events: DiagnosticsAudit = [];
      const query: AuditQuery = AuditQuery.assert({ limit: AUDIT_PAGE });
      for (let page = 0; page < MAX_AUDIT_PAGES; page += 1) {
        const read = await audit.read(actor, projectId, query);
        events.push(...read.events);
        if (read.nextCursor === null) break;
        query.before = read.nextCursor;
      }
      return events;
    },
    spans: (projectId) => recentSpans.ofProject(projectId),
  };
}
