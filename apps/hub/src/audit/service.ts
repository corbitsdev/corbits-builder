import { type } from "arktype";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  AuditEventType,
  AuditQuery,
  ProjectAuditPage,
} from "@corbits-builder/schemas/audit";
import { ProjectId } from "@corbits-builder/schemas/project";
import type { Database } from "../db/index.ts";
import { outbox, project } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import type { HubServices } from "../services.ts";

function checkedAuditQuery(raw: unknown): AuditQuery {
  const input = AuditQuery(raw);
  if (input instanceof type.errors)
    throw new RequestError(400, "invalid_audit_query");
  if (input.before) {
    const date = new Date(input.before.occurredAt);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString() !== input.before.occurredAt.slice(0, 23) + "Z"
    )
      throw new RequestError(400, "invalid_audit_cursor");
  }
  return input;
}

export function createProjectAuditService(deps: {
  readonly db: Database;
  readonly access: Pick<HubServices["access"], "authorizeProject">;
}) {
  const { db } = deps.db;
  return {
    async read(userId: string, projectId: string, raw: unknown) {
      if (!ProjectId.allows(projectId))
        throw new RequestError(400, "invalid_project_id");
      const input = checkedAuditQuery(raw);
      const requireRead = async () => {
        if (!(await deps.access.authorizeProject(userId, projectId, "read")))
          throw new RequestError(403, "project_audit_refused");
      };
      await requireRead();
      const [parent] = await db
        .select({ id: project.id })
        .from(project)
        .where(eq(project.id, projectId));
      if (!parent) throw new RequestError(404, "project_not_found");
      const limit = input.limit ?? 50;
      // Select no payload column. Even an unknown future event cannot put its
      // private data or arbitrary event label into this redacted surface.
      const rows = await db
        .select({
          id: outbox.id,
          eventType: outbox.eventType,
          occurredAt: sql<string>`to_char(${outbox.occurredAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(outbox)
        .where(
          and(
            eq(outbox.projectId, projectId),
            input.before
              ? sql`(${outbox.occurredAt}, ${outbox.id}) < (${input.before.occurredAt}::timestamptz, ${input.before.id})`
              : undefined,
          ),
        )
        .orderBy(desc(outbox.occurredAt), desc(outbox.id))
        .limit(limit + 1);
      // Authority read again after the rows: a grant revoked while they were read withholds them.
      await requireRead();
      const events = rows.slice(0, limit).map((row) => ({
        ...row,
        eventType: AuditEventType.allows(row.eventType)
          ? row.eventType
          : ("unclassified" as const),
      }));
      const last = events.at(-1);
      return ProjectAuditPage.assert({
        events,
        nextCursor:
          rows.length > limit && last
            ? { occurredAt: last.occurredAt, id: last.id }
            : null,
        coverage: "persisted_product_events",
        payloads: "withheld",
      });
    },
  };
}
