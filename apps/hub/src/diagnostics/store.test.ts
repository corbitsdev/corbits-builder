import { expect, spyOn, test } from "bun:test";
import { AuditQuery, ProjectAuditPage } from "@corbits-builder/schemas/audit";
import { DiagnosticsAudit } from "@corbits-builder/schemas/diagnostics";
import * as auditService from "../audit/service.ts";
import { createPgDiagnosticsStore } from "./store.ts";

test("audit exports read multiple schema-valid pages and retain all 150 events", async () => {
  const events = Array.from({ length: 150 }, (_, index) => ({
    id: `evt_${index}`,
    eventType: "project.updated" as const,
    occurredAt: "2026-04-01T09:00:00.000000Z",
  }));
  const queries: AuditQuery[] = [];
  const factory = spyOn(
    auditService,
    "createProjectAuditService",
  ).mockReturnValue({
    async read(_actor, _projectId, raw) {
      const query = AuditQuery.assert(raw);
      queries.push(structuredClone(query));
      let offset = 0;
      if (query.before)
        offset = events.findIndex(({ id }) => id === query.before?.id) + 1;
      const page = events.slice(offset, offset + (query.limit ?? 50));
      let nextCursor = null;
      const last = page.at(-1);
      if (last && offset + page.length < events.length)
        nextCursor = { occurredAt: last.occurredAt, id: last.id };
      return ProjectAuditPage.assert({
        events: page,
        nextCursor,
        coverage: "persisted_product_events",
        payloads: "withheld",
      });
    },
  });
  try {
    const store = createPgDiagnosticsStore({} as never, {} as never, {
      ofProject: () => [],
    });
    const exported = await store.audit(
      { tenantId: "tnt_bakery", principalId: "prn_ada" },
      "prj_bakery",
    );
    expect(DiagnosticsAudit.assert(exported)).toEqual(events);
    expect(queries).toEqual([
      { limit: 100 },
      {
        limit: 100,
        before: { id: "evt_99", occurredAt: events[99]!.occurredAt },
      },
    ]);
    expect(AuditQuery.allows({ limit: 101 })).toBe(false);
  } finally {
    factory.mockRestore();
  }
});
