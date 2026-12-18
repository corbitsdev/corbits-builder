import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import {
  RunNotFound,
  type Actor,
  type RunControl,
  type RunRecord,
  type StartRun,
} from "@corbits-builder/run-control";
import { createDatabase, type Database } from "../db/index.ts";
import { migrateBuilderSchema } from "../db/migrate.ts";
import { project, settingsRecord, tenant } from "../db/schema.ts";
import { fakeRunControl } from "../runs/run-control.testing.ts";
import { defaultSettings, scopeKey } from "../settings/policy.ts";

/** A fresh `builder_core_test_*` database with Builder's schema on the server at `url`, dropped by `drop`. */
export async function testDatabase(url: string, suffix: string) {
  const name = `builder_core_test_${suffix}_${randomBytes(4).toString("hex")}`;
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${name}"`);
  const server = new URL(url);
  const config = {
    host: server.hostname,
    port: Number(server.port || 5432),
    user: decodeURIComponent(server.username),
    password: decodeURIComponent(server.password),
    database: name,
  };
  await migrateBuilderSchema(config);
  const database = createDatabase(config);
  return {
    database,
    async drop() {
      await database.close();
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    },
  };
}

/** A workspace tenant with one active project in a tenant of its own. */
export async function seedProject(db: Database) {
  const suffix = randomBytes(6).toString("hex");
  const workspaceId = `w_${suffix}`;
  const tenantId = `t_${suffix}`;
  const projectId = `p_${suffix}`;
  // A database holds one install root; every workspace sits under it.
  await db.db
    .insert(tenant)
    .values({ id: "i_root", kind: "install", name: "I", slug: "i-root" })
    .onConflictDoNothing();
  const [root] = await db.db
    .select({ id: tenant.id })
    .from(tenant)
    .where(eq(tenant.kind, "install"));
  const rootId = root!.id;
  await db.db.insert(tenant).values([
    {
      id: workspaceId,
      kind: "workspace",
      parentId: rootId,
      name: "W",
      slug: `w-${suffix}`,
    },
    {
      id: tenantId,
      kind: "project",
      parentId: workspaceId,
      name: "P",
      slug: `p-${suffix}`,
    },
  ]);
  await db.db
    .insert(project)
    .values({ id: projectId, tenantId, title: "A project" });
  await db.db.insert(settingsRecord).values({
    tenantId,
    scopeKey: scopeKey({ kind: "project", projectId }),
    projectId,
    fields: defaultSettings(),
  });
  return { workspaceId, tenantId, projectId };
}

type Run = {
  -readonly [K in keyof RunRecord]: RunRecord[K];
} & { start: StartRun; sent: string[] };

/**
 * An in-memory Core: the runs started through it, scoped by the actor's labels as Core scopes them.
 * Tests move a run on by writing its record.
 */
export function memoryRunControl() {
  const runs = new Map<string, Run>();
  const erased: string[] = [];
  const cancelled: { runId: string; reason: string }[] = [];
  const inScope = (actor: Actor, run: Run) =>
    Object.entries(actor.scope).every(
      ([key, value]) => run.labels[key] === value,
    );
  const find = (actor: Actor, runId: string) => {
    const run = runs.get(runId);
    if (!run || !inScope(actor, run)) throw new RunNotFound(runId);
    return run;
  };
  const control: RunControl = fakeRunControl({
    async start(actor, start) {
      const runId = start.runId ?? `r-${runs.size + 1}`;
      if (!runs.has(runId))
        runs.set(runId, {
          runId,
          rootRunId: runId,
          directorRef: start.ref,
          status: "running",
          waiting: "working",
          labels: start.labels,
          principal: actor.principal,
          startedAt: new Date().toISOString(),
          head: 1,
          start,
          sent: [],
        });
      return runId;
    },
    async send(actor, runId, message) {
      find(actor, runId).sent.push(message.content);
      return { messageId: `m-${runId}` };
    },
    async status(actor, runId) {
      return find(actor, runId);
    },
    async cancel(actor, runId, reason) {
      const run = find(actor, runId);
      run.status = "cancelled";
      run.cancelReason = reason;
      cancelled.push({ runId, reason });
    },
    async list(actor, query) {
      return {
        runs: [...runs.values()].filter(
          (run) =>
            inScope(actor, run) &&
            Object.entries(query.labels).every(
              ([key, value]) => run.labels[key] === value,
            ) &&
            (!query.live ||
              run.status === "running" ||
              run.status === "pending"),
        ),
      };
    },
    async turns(actor, runId) {
      find(actor, runId);
      return [{ role: "user", content: `turns of ${runId}` }];
    },
    async erase(actor, labels) {
      const gone = [...runs.values()]
        .filter(
          (run) =>
            inScope(actor, run) &&
            Object.entries(labels).every(
              ([key, value]) => run.labels[key] === value,
            ),
        )
        .map((run) => run.runId);
      for (const runId of gone) runs.delete(runId);
      erased.push(...gone);
      return { erased: gone };
    },
  });
  /** A run Core holds as started under the given record, without going through start. */
  const put = (record: Partial<Run> & Pick<Run, "runId" | "labels">) =>
    runs.set(record.runId, {
      rootRunId: record.runId,
      directorRef: "specialist/test/agent",
      status: "running",
      waiting: "working",
      startedAt: new Date().toISOString(),
      head: 1,
      start: {} as StartRun,
      sent: [],
      ...record,
    });
  return { control, runs, put, erased, cancelled };
}

/** The access the hub's services read runs with, as access.actorForRun answers it. */
export const runAccess = {
  actorForRun: (run: {
    runId: string;
    labels: Readonly<Record<string, string>>;
  }): Actor => ({
    principal: "host",
    scope: { project: run.labels["project"]! },
  }),
};
