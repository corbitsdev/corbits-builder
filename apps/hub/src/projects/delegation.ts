// Which specialist runs a coordinator may start, and the record of each: a start is admitted here
// before the run exists, under the run id it will have, and the worker's delegation layer starts it
// as the coordinator's child. Core knows the run; run_action knows what it was started for.
import { and, desc, eq, sql } from "drizzle-orm";
import type { SpawnRequest } from "@corbits-builder/agent-runtime";
import { StartRefusal, type Working } from "@corbits-builder/plugin";
import type {
  Actor,
  RunControl,
  RunRecord,
} from "@corbits-builder/run-control";
import type { Database } from "../db/index.ts";
import { project, runAction } from "../db/schema.ts";
import type {
  AdmitRequest,
  DelegatedRun,
  HubServices,
  RunAction,
} from "../services.ts";
import { RequestError } from "../http/errors.ts";
import {
  isLive,
  projectRecords,
  startedRecord,
  STARTING_GRACE_MS,
} from "./project-runs.ts";
import { resumeConversation, type ResumeHistory } from "./resume-state.ts";
import { mergeProjectValues } from "../values/store.ts";

/** The refusal of a design concept past the number that may be at work at once. */
export const tooManyConcepts = (atMost: number) =>
  new StartRefusal(
    "too_many_concepts: at most " +
      String(atMost) +
      " design concepts can be at work at a time, counting those already started",
  );

/** Why a start was refused: its slot holds another run, at work, or still starting when undefined. */
export class SlotBusy extends Error {
  constructor(readonly live: Working | undefined) {
    super("slot_busy");
  }
}

/** The run id a start gets, the same for the same call and slot, so a repeated call starts nothing twice. */
export function childRunId(
  parentRunId: string,
  callId: string,
  slot: string,
): string {
  const digest = new Bun.CryptoHasher("sha256")
    .update(parentRunId + "\n" + callId + "\n" + slot)
    .digest("hex");
  return "r-" + digest.slice(0, 32);
}

export type DelegationDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly access: Pick<HubServices["access"], "actorForRun">;
  readonly resumeHistory: ResumeHistory;
  /** A specialist's director ref, as the worker built it from the plugin and agent. */
  specialistRef(plugin: string, agent: string): string;
  readonly now?: () => number;
};

const toAction = (row: typeof runAction.$inferSelect): RunAction => ({
  runId: row.runId,
  projectId: row.projectId,
  parentRunId: row.parentRunId,
  plugin: row.plugin,
  action: row.action,
  role: row.role,
  slot: row.slot,
  planStep: row.planStep,
  concept: row.concept,
  record: row.record,
  createdAt: row.createdAt,
});

const workingState = (record: RunRecord): Working["state"] => {
  if (record.waiting === "approval") return "approval";
  if (record.waiting === "idle" || record.waiting === "question")
    return "waiting";
  return "working";
};

export function createDelegation(deps: DelegationDeps) {
  const { db, runs } = deps;
  const now = deps.now ?? Date.now;
  // The admission reads Core as the coordinator run, within its project.
  const actorOf = (parentRunId: string, projectId: string) =>
    deps.access.actorForRun({
      runId: parentRunId,
      labels: { project: projectId },
    });

  const records = (actor: Actor, projectId: string, live?: true) =>
    projectRecords(runs, actor, projectId, live);

  const rowsOf = (projectId: string) =>
    db.db
      .select()
      .from(runAction)
      .where(eq(runAction.projectId, projectId))
      .orderBy(desc(runAction.createdAt));

  // The run that holds the slot, if any: one Core has live, or one admitted so lately it may not
  // have reached Core yet.
  async function holder(
    actor: Actor,
    request: AdmitRequest,
    id: string,
  ): Promise<{ busy: false } | { busy: true; live: Working | undefined }> {
    const rows = await db.db
      .select()
      .from(runAction)
      .where(
        and(
          eq(runAction.projectId, request.projectId),
          eq(runAction.slot, request.slot),
        ),
      );
    const others = rows.filter((row) => row.runId !== id);
    if (others.length === 0) return { busy: false };
    const live = await records(actor, request.projectId, true);
    for (const row of others) {
      const record = live.get(row.runId);
      if (record && isLive(record.status))
        return {
          busy: true,
          live: {
            runId: row.runId,
            role: row.role,
            state: workingState(record),
            ...(row.concept === null ? {} : { concept: row.concept }),
          },
        };
    }
    const all = await records(actor, request.projectId);
    return others.some((row) => starting(row, all))
      ? { busy: true, live: undefined }
      : { busy: false };
  }

  // A start Core has not heard of yet, admitted so lately it may still reach Core.
  const starting = (
    row: typeof runAction.$inferSelect,
    known: ReadonlyMap<string, RunRecord>,
  ) =>
    !known.has(row.runId) &&
    now() - row.createdAt.getTime() < STARTING_GRACE_MS;

  // The concepts of the role at work or still starting in the project, besides the run `id`.
  async function conceptsAtWork(
    actor: Actor,
    request: AdmitRequest,
    id: string,
  ) {
    const rows = (await rowsOf(request.projectId)).filter(
      (row) =>
        row.runId !== id && row.role === request.role && row.concept !== null,
    );
    if (rows.length === 0) return new Set<string>();
    const known = await records(actor, request.projectId);
    return new Set(
      rows
        .filter((row) => {
          const record = known.get(row.runId);
          return record ? isLive(record.status) : starting(row, known);
        })
        .map((row) => row.concept!),
    );
  }

  const spawnOf = (
    request: AdmitRequest,
    id: string,
    conversation: readonly unknown[] | undefined,
  ): SpawnRequest => ({
    childRunId: id,
    ref: deps.specialistRef(request.plugin, request.agent),
    content: request.assignment,
    plugin: request.plugin,
    action: request.action,
    ...(conversation === undefined ? {} : { conversation }),
    ...(request.presents === undefined ? {} : { presents: request.presents }),
    ...(request.concept === undefined ? {} : { concept: request.concept }),
  });

  const delegation = {
    async admit(request: AdmitRequest): Promise<SpawnRequest> {
      const id = childRunId(request.parentRunId, request.callId, request.slot);
      const actor = actorOf(request.parentRunId, request.projectId);
      const [owner] = await db.db
        .select({ id: project.id })
        .from(project)
        .where(eq(project.id, request.projectId));
      if (owner === undefined) throw new RequestError(404, "project_not_found");
      // One admission per slot at a time across every hub and worker process: the check and the
      // record are one step. A concept's admission also holds the project's concepts, so starts of
      // one turn, which no one of them sees the others of yet, count each other.
      await db.transaction(async (tx) => {
        if (request.conceptsAtMost !== undefined)
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${"concepts\n" + request.projectId}, 0))`,
          );
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${request.projectId + "\n" + request.slot}, 0))`,
        );
        const [existing] = await tx
          .select({ runId: runAction.runId })
          .from(runAction)
          .where(eq(runAction.runId, id));
        if (existing) return;
        const held = await holder(actor, request, id);
        if (held.busy) throw new SlotBusy(held.live);
        if (
          request.conceptsAtMost !== undefined &&
          request.concept !== undefined
        ) {
          const concepts = await conceptsAtWork(actor, request, id);
          concepts.add(request.concept);
          if (concepts.size > request.conceptsAtMost)
            throw tooManyConcepts(request.conceptsAtMost);
        }
        await tx.insert(runAction).values({
          runId: id,
          projectId: request.projectId,
          parentRunId: request.parentRunId,
          plugin: request.plugin,
          action: request.action,
          agent: request.agent,
          role: request.role,
          slot: request.slot,
          planStep: request.planStep ?? null,
          concept: request.concept ?? null,
          record: request.kept?.record ?? null,
        });
        const values = request.kept?.values;
        if (values !== undefined && Object.keys(values).length > 0)
          await mergeProjectValues(tx, request.projectId, values);
      });
      // A repeated call answers the same spawn, with the same earlier conversation: the call may be
      // redelivered after its admission committed but before its spawn was recorded.
      const conversation = request.resume
        ? await resumeConversation(deps, actor, {
            projectId: request.projectId,
            agent: request.agent,
            except: id,
          })
        : undefined;
      return spawnOf(request, id, conversation);
    },

    /** Forgets a start whose call failed after admitting it, so its slot is free at once. */
    async withdraw(runId: string): Promise<void> {
      await db.db.delete(runAction).where(eq(runAction.runId, runId));
    },

    async runs(actor: Actor, projectId: string): Promise<DelegatedRun[]> {
      const rows = await rowsOf(projectId);
      if (rows.length === 0) return [];
      const known = await records(actor, projectId);
      return rows.map((row): DelegatedRun => {
        const record = known.get(row.runId);
        if (record === undefined)
          return { ...toAction(row), status: "not-started", blocked: false };
        return {
          ...toAction(row),
          status: record.status,
          blocked: record.failure?.code === "blocked",
          ...(record.failure === undefined ? {} : { failure: record.failure }),
        };
      });
    },

    async stop(
      actor: Actor,
      projectId: string,
      runId: string,
      reason: string,
    ): Promise<void> {
      const [row] = await db.db
        .select({ runId: runAction.runId })
        .from(runAction)
        .where(
          and(eq(runAction.runId, runId), eq(runAction.projectId, projectId)),
        );
      if (row === undefined)
        throw new RequestError(404, "run_not_found", { runId });
      const record = await startedRecord(runs, actor, runId);
      // Admitted, but its spawn has not reached Core yet.
      if (record === undefined)
        throw new RequestError(409, "run_not_started", { runId });
      if (!isLive(record.status))
        throw new RequestError(409, "run_ended", {
          runId,
          status: record.status,
        });
      await runs.cancel(actor, runId, reason);
    },

    async actionOf(runId: string): Promise<RunAction | undefined> {
      const [row] = await db.db
        .select()
        .from(runAction)
        .where(eq(runAction.runId, runId));
      return row === undefined ? undefined : toAction(row);
    },

    /**
     * The specialist runs at work in the project, whoever started them, as a starter reads them; a
     * start still on its way to Core counts as working.
     */
    async working(actor: Actor, projectId: string): Promise<Working[]> {
      const rows = await rowsOf(projectId);
      if (rows.length === 0) return [];
      const known = await records(actor, projectId);
      return rows.flatMap((row) => {
        const record = known.get(row.runId);
        const state = record
          ? isLive(record.status) && workingState(record)
          : starting(row, known) && "working";
        if (!state) return [];
        return [
          {
            runId: row.runId,
            role: row.role,
            state,
            ...(row.concept === null ? {} : { concept: row.concept }),
          },
        ];
      });
    },
  };
  return delegation satisfies HubServices["delegation"];
}

export type Delegation = ReturnType<typeof createDelegation>;
