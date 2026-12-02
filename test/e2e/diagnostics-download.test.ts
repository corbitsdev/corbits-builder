import { afterAll, beforeAll, expect, test } from "bun:test";
import { type } from "arktype";
import { randomUUID } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import JSZip from "jszip";
import {
  agentSession,
  inferenceTurn,
  principal,
  turnPart,
  workflowRun,
} from "@intx/db/schema";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

test("a person downloads their workspace's runs with secrets and private values removed", async () => {
  const workspace = type({ id: "string > 0" }).assert(
    await hub.json(
      hub.call("POST", "/api/workspaces", { name: "Diagnostics" }),
    ),
  );
  const { projectId, person, path } = await hub.seedProject(
    "Bakery",
    workspace.id,
  );
  const link = "https://dash.example.com/claim?id=e2e-only-private-link";
  await hub.call("POST", `${path}/values`, {
    values: {
      "publish.keep": {
        link,
        until: "2026-11-18T12:00:00.000Z",
        place: "Example Host",
      },
    },
  });
  const run = await hub.seedRun(person, "coordinator");
  await hub.db
    .update(workflowRun)
    .set({
      failureCode: "deploy_failed",
      failureMessage: `Deploy to ${link} refused Bearer e2e-only-bearer-token`,
    })
    .where(eq(workflowRun.id, run.id));
  // As Interchange records a model turn the run's agent took.
  await hub.db.insert(agentSession).values({
    id: run.id,
    tenantId: person.tenantId,
    agentId: run.id,
    principalId: run.principalId,
  });
  const turnId = randomUUID();
  await hub.db.insert(inferenceTurn).values({
    id: turnId,
    sessionId: run.id,
    runId: run.id,
    tenantId: person.tenantId,
    model: "gpt-e2e",
    status: "failed",
    startedAt: new Date("2026-11-17T09:00:00.000Z"),
    endedAt: new Date("2026-11-17T09:00:02.000Z"),
  });
  await hub.db.insert(turnPart).values([
    {
      id: randomUUID(),
      turnId,
      sessionId: run.id,
      type: "tool",
      content: JSON.stringify({ link }),
      metadata: { toolName: "publish", apiKey: "e2e-only-api-key" },
      ordinal: 0,
    },
    {
      id: randomUUID(),
      turnId,
      sessionId: run.id,
      type: "error",
      content: "Upstream refused Bearer e2e-only-part-token",
      ordinal: 1,
    },
  ]);
  await hub.db.execute(
    sql`insert into outbox (id, project_id, event_type, payload) values (${randomUUID()}, ${projectId}, 'project.shipped', ${JSON.stringify({ note: "e2e-only-audit-payload" })}::jsonb)`,
  );

  const response = await hub.call(
    "GET",
    `/api/tenants/${workspace.id}/settings/diagnostics`,
  );
  expect(response.headers.get("content-type")).toBe("application/zip");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const zip = await JSZip.loadAsync(await response.arrayBuffer());
  expect(Object.keys(zip.files)).toEqual([`projects/${projectId}.json`]);
  const file = zip.file(`projects/${projectId}.json`);
  if (file === null) throw new Error("The download holds no project file");
  const text = await file.async("text");
  expect(JSON.parse(text)).toMatchObject({
    projectId,
    title: "Bakery",
    runs: [
      {
        runId: run.id,
        status: "cancelled",
        failureCode: "deploy_failed",
        failureMessage: "Deploy to [redacted] refused [redacted]",
        inferenceTurns: [
          {
            turnId,
            model: "gpt-e2e",
            status: "failed",
            startedAt: "2026-11-17T09:00:00.000Z",
            endedAt: "2026-11-17T09:00:02.000Z",
            parts: [
              {
                type: "tool",
                content: JSON.stringify({ link: "[redacted]" }),
                metadata: { toolName: "publish", apiKey: "[redacted]" },
              },
              { type: "error", content: "Upstream refused [redacted]" },
            ],
          },
        ],
      },
    ],
    audit: [{ eventType: "project.shipped" }],
  });
  expect(text).not.toContain("e2e-only");
});

test("each project's file holds only its own runs, and a reader who does not manage the workspace gets the projects they read", async () => {
  const workspace = type({ id: "string > 0" }).assert(
    await hub.json(hub.call("POST", "/api/workspaces", { name: "Two shops" })),
  );
  const bakery = await hub.seedProject("Bakery", workspace.id);
  const florist = await hub.seedProject("Florist", workspace.id);
  const bakeryRun = await hub.seedRun(bakery.person, "coordinator");
  const floristRun = await hub.seedRun(florist.person, "coordinator");
  const reader = await hub.seedMember(bakery.person, bakery.projectId, [
    "read",
  ]);
  // The reader belongs to the workspace with no grant of their own there.
  const [readerPrincipal] = await hub.db
    .select({ userId: principal.refId })
    .from(principal)
    .where(
      and(
        eq(principal.tenantId, bakery.person.tenantId),
        eq(principal.kind, "user"),
        ne(principal.id, bakery.person.principalId),
      ),
    );
  if (readerPrincipal === undefined) throw new Error("The reader is missing");
  await hub.db.insert(principal).values({
    id: randomUUID(),
    tenantId: workspace.id,
    kind: "user",
    refId: readerPrincipal.userId,
    status: "active",
  });
  const runsIn = async (credentials?: Record<string, string>) => {
    const response = await hub.call(
      "GET",
      `/api/tenants/${workspace.id}/settings/diagnostics`,
      undefined,
      credentials,
    );
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    const runs: Record<string, string[]> = {};
    for (const [path, file] of Object.entries(zip.files)) {
      const { runs: listed } = type({
        runs: type({ runId: "string" }).array(),
      }).assert(JSON.parse(await file.async("text")));
      runs[path] = listed.map(({ runId }) => runId);
    }
    return runs;
  };

  expect(await runsIn()).toEqual({
    [`projects/${bakery.projectId}.json`]: [bakeryRun.id],
    [`projects/${florist.projectId}.json`]: [floristRun.id],
  });
  expect(await runsIn(reader)).toEqual({
    [`projects/${bakery.projectId}.json`]: [bakeryRun.id],
  });
});
