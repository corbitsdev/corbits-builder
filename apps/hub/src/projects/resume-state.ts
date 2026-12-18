import { and, desc, eq, ne } from "drizzle-orm";
import { getLogger } from "@corbits-builder/log";
import type { Actor, RunControl } from "@corbits-builder/run-control";
import type { Database } from "../db/index.ts";
import { runAction } from "../db/schema.ts";
import { requestErrorMetadata } from "../request-error.ts";

/**
 * The worker's resumeHistory with its budget bound: an earlier run's turns, as RunControl reads
 * them opaquely, shortened into the turns a new run opens on. It lives on the worker side of the
 * seam, so the hub is given it.
 */
export type ResumeHistory = (turns: readonly unknown[]) => readonly unknown[];

const log = getLogger(["corbits-builder", "hub", "resume-state"]);

/** The turns a new run carries on from a run's conversation; undefined when there is nothing to carry. */
export async function carriedConversation(
  deps: { runs: RunControl; resumeHistory: ResumeHistory },
  actor: Actor,
  runId: string,
): Promise<readonly unknown[] | undefined> {
  const turns = deps.resumeHistory(await deps.runs.turns(actor, runId));
  return turns.length > 0 ? turns : undefined;
}

/**
 * The conversation a new run of an agent carries on from: the agent's newest run in the project,
 * shortened. None when that run did not complete. A conversation that cannot be read starts the run
 * fresh, so a transient failure never keeps the person's change from starting.
 */
export async function resumeConversation(
  deps: { db: Database; runs: RunControl; resumeHistory: ResumeHistory },
  actor: Actor,
  run: { projectId: string; agent: string; except: string },
): Promise<readonly unknown[] | undefined> {
  const [newest] = await deps.db.db
    .select({ runId: runAction.runId })
    .from(runAction)
    .where(
      and(
        eq(runAction.projectId, run.projectId),
        eq(runAction.agent, run.agent),
        ne(runAction.runId, run.except),
      ),
    )
    .orderBy(desc(runAction.createdAt))
    .limit(1);
  if (newest === undefined) return undefined;
  try {
    const record = await deps.runs.status(actor, newest.runId);
    if (record.status !== "completed") return undefined;
    return await carriedConversation(deps, actor, newest.runId);
  } catch (error) {
    log.warn("Saved conversation could not be read; starting fresh", {
      projectId: run.projectId,
      agent: run.agent,
      ...requestErrorMetadata(error),
    });
    return undefined;
  }
}
