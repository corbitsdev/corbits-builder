// A project's coordinator runs. Each project has one open row in project_coordinator, its active
// run. The row is opened before the run exists, so the person has a run to write to, and the run
// starts on the first message sent to it: a coordinator takes a turn only when the person writes.
// A run that ended, or that rests long past COORDINATOR_ROTATE_AT_EVENTS with no child at work, is
// closed on the next message, and that message starts its successor on the earlier conversation.
import { and, asc, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { getLogger } from "@corbits-builder/log";
import {
  runEnded,
  type Actor,
  type Attachment,
  type RunControl,
  type RunRecord,
} from "@corbits-builder/run-control";
import type { Preferences } from "@corbits-builder/schemas/preferences";
import {
  preferenceGuidance,
  resolvePreferences,
} from "../config/preferences.ts";
import { preferenceContext, resumeMessage } from "../config/resume.ts";
import type { Database } from "../db/index.ts";
import { project, projectCoordinator, tenant } from "../db/schema.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { HubServices } from "../services.ts";
import { loadSettings } from "../settings/policy.ts";
import { projectRecords, startedRecord } from "./project-runs.ts";
import { COORDINATOR } from "./coordinator-role.ts";
import { RequestError } from "../http/errors.ts";
import { carriedConversation, type ResumeHistory } from "./resume-state.ts";

/** Events after which a resting coordinator run gives way to a fresh one on its next message. */
export const COORDINATOR_ROTATE_AT_EVENTS = 20_000;

const log = getLogger(["corbits-builder", "hub", "coordinators"]);

export type CoordinatorDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly access: Pick<HubServices["access"], "actorForRun">;
  /** The worker's resumeHistory with the coordinator's budget bound. */
  readonly resumeHistory: ResumeHistory;
  /** The person's words with the plugin hint this deployment has switched on. */
  hint(projectId: string, content: string): Promise<string>;
  /** Resolves and keeps the profile the project runs on; throws the refusal when there is none. */
  chooseModel(projectId: string, userId: string): Promise<unknown>;
  readonly rotateAtEvents?: number;
};

// Core's id alphabet, with room for the prefix.
const newRunId = () => "c-" + crypto.randomUUID().replaceAll("-", "");

// The lock every change to a project's coordinator rows and starts takes, across processes.
const coordinatorLock = (projectId: string) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${"coordinator\n" + projectId}, 0))`;

export function createCoordinators(deps: CoordinatorDeps) {
  const { db, runs } = deps;
  const rotateAt = deps.rotateAtEvents ?? COORDINATOR_ROTATE_AT_EVENTS;
  // The hub reads a coordinator run as the run itself, within its project.
  const actorOf = (runId: string, projectId: string) =>
    deps.access.actorForRun({ runId, labels: { project: projectId } });
  // One ensure per project at a time in this process; the open-row index guards the rest.
  const inflight = new Map<
    string,
    Promise<{ runId: string; started: boolean }>
  >();

  const openRow = async (projectId: string) =>
    (
      await db.db
        .select()
        .from(projectCoordinator)
        .where(
          and(
            eq(projectCoordinator.projectId, projectId),
            isNull(projectCoordinator.endedAt),
          ),
        )
    )[0];

  const recordOf = (actor: Actor, runId: string) =>
    startedRecord(runs, actor, runId);

  // Whether the resting run has grown past the rotation point with no child still at work.
  async function due(actor: Actor, projectId: string, record: RunRecord) {
    if (record.waiting !== "idle" || record.head < rotateAt) return false;
    const live = await projectRecords(runs, actor, projectId, true);
    return ![...live.values()].some((run) => run.parentRunId === record.runId);
  }

  async function open(projectId: string) {
    return db.transaction(async (tx) => {
      await tx.execute(coordinatorLock(projectId));
      const [current] = await tx
        .select()
        .from(projectCoordinator)
        .where(
          and(
            eq(projectCoordinator.projectId, projectId),
            isNull(projectCoordinator.endedAt),
          ),
        );
      if (current) return current;
      const [last] = await tx
        .select({ ordinal: projectCoordinator.ordinal })
        .from(projectCoordinator)
        .where(eq(projectCoordinator.projectId, projectId))
        .orderBy(desc(projectCoordinator.ordinal))
        .limit(1);
      const [opened] = await tx
        .insert(projectCoordinator)
        .values({
          runId: newRunId(),
          projectId,
          ordinal: (last?.ordinal ?? 0) + 1,
        })
        .returning();
      return opened!;
    });
  }

  const close = (runId: string) =>
    db.db
      .update(projectCoordinator)
      .set({ endedAt: new Date() })
      .where(
        and(
          eq(projectCoordinator.runId, runId),
          isNull(projectCoordinator.endedAt),
        ),
      );

  async function preferencesOf(
    tenantId: string,
    projectId: string,
  ): Promise<Preferences> {
    const settings = await loadSettings(db.db, tenantId, projectId);
    return resolvePreferences(settings.preferences.value);
  }

  // A run's opening: the person's standing preferences, then their words as any message carries
  // them.
  async function firstMessage(
    tenantId: string,
    projectId: string,
    content: string,
  ) {
    const guidance = preferenceGuidance(
      await preferencesOf(tenantId, projectId),
      COORDINATOR,
    );
    return resumeMessage(preferenceContext(guidance), content);
  }

  // The earlier conversation a successor opens on; a run that cannot be read starts fresh.
  async function carried(actor: Actor, projectId: string, ordinal: number) {
    const [previous] = await db.db
      .select({ runId: projectCoordinator.runId })
      .from(projectCoordinator)
      .where(
        and(
          eq(projectCoordinator.projectId, projectId),
          lt(projectCoordinator.ordinal, ordinal),
        ),
      )
      .orderBy(desc(projectCoordinator.ordinal))
      .limit(1);
    if (previous === undefined) return undefined;
    try {
      return await carriedConversation(deps, actor, previous.runId);
    } catch (error) {
      log.warn("Earlier coordinator conversation could not be read", {
        projectId,
        runId: previous.runId,
        ...requestErrorMetadata(error),
      });
      return undefined;
    }
  }

  async function ensureOnce(
    actor: Actor,
    projectId: string,
    message: string | undefined,
    attachments: readonly Attachment[],
  ): Promise<{ runId: string; started: boolean }> {
    const [row] = await db.db
      .select({
        status: project.status,
        tenantId: project.tenantId,
        workspaceId: tenant.parentId,
      })
      .from(project)
      .innerJoin(tenant, eq(tenant.id, project.tenantId))
      .where(eq(project.id, projectId));
    if (row === undefined) throw new RequestError(404, "project_not_found");
    if (row.status !== "active")
      throw new RequestError(409, "project_archived");
    let active = await openRow(projectId);
    if (active) {
      const record = await recordOf(actor, active.runId);
      if (record !== undefined) {
        const ended = runEnded(record.status);
        if (
          !ended &&
          (message === undefined || !(await due(actor, projectId, record)))
        )
          return { runId: active.runId, started: false };
        if (!ended)
          await runs.cancel(actor, active.runId, "coordinator_rotated");
        await close(active.runId);
        active = undefined;
      }
    }
    const current = active ?? (await open(projectId));
    await deps.chooseModel(projectId, actor.principal);
    if (message === undefined) return { runId: current.runId, started: false };
    const conversation = await carried(actor, projectId, current.ordinal);
    const content = await firstMessage(row.tenantId, projectId, message);
    // Core answers a start of a run it already has as that start, dropping the content, so a start
    // another process made first leaves this message to be sent.
    const started = await db.transaction(async (tx) => {
      await tx.execute(coordinatorLock(projectId));
      if ((await recordOf(actor, current.runId)) !== undefined) return false;
      await runs.start(actor, {
        ref: COORDINATOR.ref,
        labels: {
          ...(row.workspaceId === null ? {} : { workspace: row.workspaceId }),
          project: projectId,
        },
        content,
        ...(attachments.length === 0 ? {} : { attachments }),
        runId: current.runId,
        ...(conversation === undefined ? {} : { conversation }),
      });
      return true;
    });
    return { runId: current.runId, started };
  }

  // Content to the project's coordinator as the actor: the opening of a run it starts, or a
  // message to its live run.
  async function deliver(
    actor: Actor,
    projectId: string,
    content: string,
    attachments: readonly Attachment[],
  ): Promise<{ runId: string; messageId: string; started: boolean }> {
    const target = await coordinators.ensure(
      actor,
      projectId,
      content,
      attachments,
    );
    if (target.started)
      return { runId: target.runId, messageId: target.runId, started: true };
    const sent = await runs.send(actor, target.runId, {
      content,
      ...(attachments.length === 0 ? {} : { attachments }),
    });
    return {
      runId: target.runId,
      messageId: sent.messageId,
      started: false,
    };
  }

  const coordinators = {
    async active(projectId: string) {
      const row = await openRow(projectId);
      return row === undefined ? undefined : { runId: row.runId };
    },

    /**
     * Whether the run is a coordinator of the project that the project moved on from. Its cancel
     * is recorded by Core only when a worker takes it, so until then it still lists its gates.
     */
    async replaced(projectId: string, runId: string) {
      const [row] = await db.db
        .select({ endedAt: projectCoordinator.endedAt })
        .from(projectCoordinator)
        .where(
          and(
            eq(projectCoordinator.projectId, projectId),
            eq(projectCoordinator.runId, runId),
          ),
        );
      return row !== undefined && row.endedAt !== null;
    },

    async ensure(
      actor: Actor,
      projectId: string,
      message?: string,
      attachments: readonly Attachment[] = [],
    ) {
      const before = inflight.get(projectId);
      const work = (async () => {
        try {
          await before;
        } catch {
          // The earlier ensure's caller has its failure; this one starts afresh.
        }
        return ensureOnce(actor, projectId, message, attachments);
      })();
      inflight.set(projectId, work);
      try {
        return await work;
      } finally {
        if (inflight.get(projectId) === work) inflight.delete(projectId);
      }
    },

    // Only runs Core knows: the open row's run is left out until its first message starts it.
    async history(projectId: string) {
      const rows = await db.db
        .select({
          runId: projectCoordinator.runId,
          startedAt: projectCoordinator.startedAt,
          endedAt: projectCoordinator.endedAt,
        })
        .from(projectCoordinator)
        .where(eq(projectCoordinator.projectId, projectId))
        .orderBy(asc(projectCoordinator.ordinal));
      const last = rows.at(-1);
      if (
        last !== undefined &&
        last.endedAt === null &&
        (await recordOf(actorOf(last.runId, projectId), last.runId)) ===
          undefined
      )
        rows.pop();
      return rows.map(({ runId, startedAt }) => ({ runId, startedAt }));
    },

    /** A person's message, with the plugin hint this deployment has switched on. */
    async message(
      actor: Actor,
      projectId: string,
      content: string,
      attachments: readonly Attachment[] = [],
    ) {
      return deliver(
        actor,
        projectId,
        await deps.hint(projectId, content),
        attachments,
      );
    },

    async note(
      actor: Actor,
      projectId: string,
      content: string,
      attachments: readonly Attachment[] = [],
    ) {
      await deliver(actor, projectId, content, attachments);
    },

    /**
     * A note from the hub itself, spoken for the person the project's coordinator runs work for: the
     * principal of its latest run Core knows, so a successor the note starts works for that person.
     * A project whose coordinator never started has no one to speak for, and the note is dropped.
     */
    async hubNote(
      projectId: string,
      content: string,
      attachments?: readonly Attachment[],
    ) {
      const rows = await db.db
        .select({ runId: projectCoordinator.runId })
        .from(projectCoordinator)
        .where(eq(projectCoordinator.projectId, projectId))
        .orderBy(desc(projectCoordinator.ordinal));
      for (const { runId } of rows) {
        const record = await recordOf(actorOf(runId, projectId), runId);
        if (record?.principal === undefined) continue;
        return coordinators.note(
          { principal: record.principal, scope: { project: projectId } },
          projectId,
          content,
          attachments,
        );
      }
    },

    async projectOf(runId: string) {
      const [row] = await db.db
        .select({ projectId: projectCoordinator.projectId })
        .from(projectCoordinator)
        .where(eq(projectCoordinator.runId, runId));
      return row?.projectId;
    },

    /**
     * Closes the project's open row, so the next ensure opens a fresh one. A row whose run never
     * started is dropped instead: Core has no conversation of it to show or carry.
     */
    async release(projectId: string) {
      await db.transaction(async (tx) => {
        await tx.execute(coordinatorLock(projectId));
        const [row] = await tx
          .select({ runId: projectCoordinator.runId })
          .from(projectCoordinator)
          .where(
            and(
              eq(projectCoordinator.projectId, projectId),
              isNull(projectCoordinator.endedAt),
            ),
          );
        if (row === undefined) return;
        const started = await recordOf(
          actorOf(row.runId, projectId),
          row.runId,
        );
        if (started === undefined)
          await tx
            .delete(projectCoordinator)
            .where(eq(projectCoordinator.runId, row.runId));
        else
          await tx
            .update(projectCoordinator)
            .set({ endedAt: new Date() })
            .where(eq(projectCoordinator.runId, row.runId));
      });
    },
  };
  return coordinators satisfies HubServices["coordinators"];
}

export type Coordinators = ReturnType<typeof createCoordinators>;
