import type { RunRecord } from "@corbits-builder/run-control";
import { inArray } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { runAction } from "../db/schema.ts";
import { COORDINATOR } from "../projects/coordinator-role.ts";

/** The role each of these runs was started for, by run id; a run the hub did not start is absent. */
export async function rolesOf(
  db: Database,
  runIds: readonly string[],
): Promise<Map<string, string>> {
  if (runIds.length === 0) return new Map();
  const rows = await db.db
    .select({ runId: runAction.runId, role: runAction.role })
    .from(runAction)
    .where(inArray(runAction.runId, [...runIds]));
  return new Map(rows.map((row) => [row.runId, row.role]));
}

/**
 * The role each run plays, by run id: the coordinator's for a coordinator run, else the one its
 * start recorded. A run the hub did not start is absent.
 */
export async function rolesOfRuns(
  db: Database,
  records: readonly Pick<RunRecord, "runId" | "directorRef">[],
): Promise<Map<string, string>> {
  const coordinator = (record: Pick<RunRecord, "directorRef">) =>
    record.directorRef === COORDINATOR.ref;
  const roles = await rolesOf(
    db,
    records.filter((record) => !coordinator(record)).map((r) => r.runId),
  );
  for (const record of records)
    if (coordinator(record)) roles.set(record.runId, COORDINATOR.name);
  return roles;
}

/** The role a run plays; undefined for a run the hub did not start. */
export const roleOf = async (
  db: Database,
  record: Pick<RunRecord, "runId" | "directorRef">,
): Promise<string | undefined> =>
  (await rolesOfRuns(db, [record])).get(record.runId);
