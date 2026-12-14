// A project's runs as Core keeps them, joined to what the hub recorded of each start, and what a
// person or a run does to them: reads them, stops one, and writes to them.
import { dirname, join } from "node:path";
import { type } from "arktype";
import { and, desc, eq, inArray } from "drizzle-orm";
import { hasCode } from "@corbits-builder/plugin";
import { completedAfterStart } from "@corbits-builder/plugin-host/plan";
import {
  RunNotFound,
  type Actor as RunActor,
  type Attachment,
  type RunControl,
  type RunRecord,
} from "@corbits-builder/run-control";
import {
  COMMAND_PROGRESS_FILE,
  CommandProgress,
  type AgentActivity,
  type ProjectActivity,
} from "@corbits-builder/schemas/activity";
import type {
  DecidedApprovalList,
  FailedRun,
  InFlightRun,
  ProjectRun,
} from "@corbits-builder/schemas/artifact";
import {
  showsScreen,
  type ScreenQuestion,
} from "@corbits-builder/schemas/conversation";
import { gateRefId } from "@corbits-builder/schemas/gate";
import type { Database } from "../db/index.ts";
import { runAction, toolGrant } from "../db/schema.ts";
import { RequestError } from "../http/errors.ts";
import type { Actor } from "../lib/actor.ts";
import { openQuestions } from "../plugins/question.ts";
import { readConversation } from "../runs/conversation.ts";
import type { HubServices } from "../services.ts";
import {
  authorized,
  type ProjectAccess,
  type ProjectGrant,
} from "./project-access.ts";
import { COORDINATOR } from "./coordinator-role.ts";
import type { RunActivity } from "./run-activity.ts";

// How many of the latest failed specialist runs the project's documents list names.
const RECENT_FAILURES = 5;
// A command's progress line older than this was left by a command that died; it is not shown.
const COMMAND_PROGRESS_STALE_MS = 5 * 60_000;

// What a long command a run executes last said about itself, from the file the sandbox keeps beside
// the slot's workspace. A command that died leaves its file behind, so a stale line is not shown.
async function commandProgress(
  workspace: string,
): Promise<CommandProgress | undefined> {
  // No file is the usual case: nothing long is running. A file caught mid-write reads as broken
  // JSON for a moment and is read again on the next poll.
  let raw: unknown;
  try {
    raw = await Bun.file(
      join(dirname(workspace), COMMAND_PROGRESS_FILE),
    ).json();
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const progress = CommandProgress(raw);
  if (progress instanceof type.errors) return undefined;
  if (Date.now() - Date.parse(progress.at) > COMMAND_PROGRESS_STALE_MS)
    return undefined;
  return progress;
}

// How many ended runs a list of the project's runs keeps beside those at work, newest first.
const RECENT_ENDED_RUNS = 10;

/**
 * How long a start admitted but not yet known to Core counts as starting: the worker's delegation
 * layer spawns it once the execute result is recorded. One Core never learned of in this long was
 * dropped (the tool call failed after admitting it), and holds its slot no longer.
 */
export const STARTING_GRACE_MS = 60_000;

/** The runs at work and the latest that ended, of runs listed newest first. */
export function recentRuns<T>(
  runs: readonly T[],
  isEnded: (run: T) => boolean,
): T[] {
  let ended = 0;
  return runs.filter((run) => !isEnded(run) || ++ended <= RECENT_ENDED_RUNS);
}

/** The run as Core records it; undefined while Core has not started it. */
export async function startedRecord(
  runs: Pick<RunControl, "status">,
  actor: RunActor,
  runId: string,
): Promise<RunRecord | undefined> {
  try {
    return await runs.status(actor, runId);
  } catch (error) {
    if (error instanceof RunNotFound) return undefined;
    throw error;
  }
}

/** A run the coordinator started for a plugin action, as the hub recorded it and Core runs it. */
export type SpecialistRun = {
  readonly runId: string;
  readonly plugin: string;
  readonly action: string;
  readonly role: string;
  readonly slot: string;
  readonly step: string | null;
  readonly concept: string | null;
  readonly record: RunRecord;
};

/** Whether a run is still at work: waiting for a worker, or running. */
export const isLive = (status: string) =>
  status === "pending" || status === "running";

/** What a live run waits on, as the person's interface names it. */
export const inFlightState = (waiting: string): InFlightRun["state"] => {
  if (waiting === "approval") return "approval";
  return waiting === "working" ? "working" : "waiting";
};

/** Every run of the project Core knows, by id, read a page at a time; with live, only those at work. */
export async function projectRecords(
  runs: Pick<RunControl, "list">,
  actor: RunActor,
  projectId: string,
  live?: true,
) {
  const records = new Map<string, RunRecord>();
  let cursor: string | undefined;
  do {
    const page = await runs.list(actor, {
      labels: { project: projectId },
      ...(live ? { live } : {}),
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const record of page.runs) records.set(record.runId, record);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return records;
}

/**
 * The project's specialist runs, newest first: its recorded starts joined to Core's records. A start
 * Core does not know yet has not begun and is left out; with live, only runs still at work.
 */
export async function specialistRuns(
  db: Database,
  runs: Pick<RunControl, "list">,
  actor: RunActor,
  projectId: string,
  options: { live?: true; steps?: readonly string[] } = {},
): Promise<SpecialistRun[]> {
  const rows = await db.db
    .select({
      runId: runAction.runId,
      plugin: runAction.plugin,
      action: runAction.action,
      role: runAction.role,
      slot: runAction.slot,
      step: runAction.planStep,
      concept: runAction.concept,
    })
    .from(runAction)
    .where(
      and(
        eq(runAction.projectId, projectId),
        options.steps === undefined
          ? undefined
          : inArray(runAction.planStep, [...options.steps]),
      ),
    )
    .orderBy(desc(runAction.createdAt));
  if (rows.length === 0) return [];
  const records = await projectRecords(runs, actor, projectId, options.live);
  return rows.flatMap((row) => {
    const record = records.get(row.runId);
    return record === undefined ? [] : [{ ...row, record }];
  });
}

/**
 * What a person or a run reads and does of the project's runs, each call authorized against the
 * caller's standing in the project.
 */
export function createProjectRuns(deps: {
  readonly services: Pick<
    HubServices,
    "db" | "runs" | "coordinators" | "delegation" | "workspaces"
  >;
  readonly grants: ProjectAccess;
  readonly activity: RunActivity;
  /** A hub note to the coordinator, spoken for the person its runs work for. */
  hubNote(
    projectId: string,
    content: string,
    attachments?: readonly Attachment[],
  ): Promise<void>;
}) {
  const { services, grants, activity } = deps;
  const { runs } = services;

  async function listedRun(
    grant: ProjectGrant,
    run: SpecialistRun,
  ): Promise<ProjectRun> {
    const { record } = run;
    const seen = await activity.seen(await grant.runActor(), record);
    // The latest call with what it was given, as far as its turn's calls are kept.
    const latest = seen.tools.at(-1);
    let lastActivity = seen.progress?.recent.at(-1);
    if (latest) lastActivity = latest.name;
    if (latest?.subject) lastActivity = `${latest.name} ${latest.subject}`;
    const listed: ProjectRun = {
      runId: run.runId,
      plugin: run.plugin,
      action: run.action,
      status: record.status,
      startedAt: record.startedAt,
    };
    if (run.step !== null) listed.step = run.step;
    if (run.concept !== null) listed.concept = run.concept;
    if (isLive(record.status))
      listed.state =
        record.waiting === "starting"
          ? "starting"
          : inFlightState(record.waiting);
    if (record.endedAt) listed.endedAt = record.endedAt;
    if (lastActivity) listed.lastActivity = lastActivity;
    if (seen.progress) listed.lastActivityAt = seen.progress.lastActivityAt;
    if (record.status === "failed" && record.failure?.message)
      listed.error = record.failure.message;
    if (record.failure?.code === "blocked")
      listed.blocked = seen.block ?? {
        reason: record.failure.message,
        tried: record.failure.message,
      };
    return listed;
  }

  // A message to one of the project's runs as the caller: a person's reads as theirs, and one to
  // the coordinator goes to its live run, which the message may start. Anyone else's message to the
  // coordinator is a hub note, so a run it starts works for the person, never for the hub.
  async function mail(
    grant: ProjectGrant,
    runId: string,
    content: string,
    attachments?: readonly Attachment[],
  ) {
    const { projectId, caller } = grant;
    if ((await services.coordinators.active(projectId))?.runId === runId) {
      if (caller.kind !== "person")
        return deps.hubNote(projectId, content, attachments);
      return services.coordinators.note(
        await grant.runActor(),
        projectId,
        content,
        attachments,
      );
    }
    await runs.send(await grant.runActor(), runId, {
      content,
      ...(attachments?.length ? { attachments } : {}),
    });
  }

  const projectRuns = {
    /**
     * The specialist runs at work, with what each is doing, and the latest that failed: Core's run
     * state is the truth about who is at work, so the coordinator decides from it instead of
     * recalling which specialist it started.
     */
    async inFlight(
      caller: Actor,
      projectId: string,
    ): Promise<{ inFlight: InFlightRun[]; failed: FailedRun[] }> {
      const grant = await authorized(grants, caller, projectId, "read");
      const actor = await grant.runActor();
      const specialists = await specialistRuns(
        services.db,
        runs,
        actor,
        projectId,
      );
      const inFlight: InFlightRun[] = [];
      for (const run of specialists) {
        const { record } = run;
        if (!isLive(record.status)) continue;
        const seen = await activity.seen(actor, record);
        inFlight.push({
          runId: run.runId,
          role: run.role,
          startedAt: record.startedAt,
          status: record.status,
          state: inFlightState(record.waiting),
          ...(seen.since ? { since: seen.since } : {}),
          ...(run.concept === null ? {} : { concept: run.concept }),
          ...(seen.progress ? { progress: seen.progress } : {}),
        });
      }
      const failed = specialists
        .filter(({ record }) => record.status === "failed" && record.endedAt)
        .sort((a, b) =>
          (b.record.endedAt ?? "").localeCompare(a.record.endedAt ?? ""),
        )
        .slice(0, RECENT_FAILURES)
        .map(({ runId, role, record }): FailedRun => ({
          runId,
          role,
          endedAt: record.endedAt!,
          ...(record.failure
            ? {
                error: {
                  message: record.failure.message,
                  code: record.failure.code,
                },
              }
            : {}),
        }));
      return { inFlight, failed };
    },

    // Whether the project's coordinator is mid-turn, and when that turn began or its last one ended.
    async coordinatorTurn(caller: Actor, projectId: string) {
      const grant = await authorized(grants, caller, projectId, "read");
      const coordinator = await services.coordinators.active(projectId);
      if (!coordinator) return { working: false, since: undefined };
      const actor = await grant.runActor();
      const record = await startedRecord(runs, actor, coordinator.runId);
      if (!record) return { working: false, since: undefined };
      const seen = await activity.seen(actor, record);
      // A run no worker has taken yet is waiting to start, not at work.
      return {
        working: record.status !== "pending" && seen.working,
        since: seen.since,
      };
    },

    // The agents at work: the coordinator mid-turn, and each specialist mid-turn, timed from that
    // turn's start rather than the run's start.
    async activity(caller: Actor, projectId: string): Promise<ProjectActivity> {
      const grant = await authorized(grants, caller, projectId, "read");
      const actor = await grant.runActor();
      const agents: AgentActivity[] = [];
      const coordinator = await services.coordinators.active(projectId);
      const coordinatorRecord =
        coordinator && (await startedRecord(runs, actor, coordinator.runId));
      if (coordinator && coordinatorRecord) {
        const seen = await activity.seen(actor, coordinatorRecord);
        if (seen.working && seen.since)
          agents.push({
            runId: coordinator.runId,
            role: COORDINATOR.name,
            since: seen.since,
            tools: seen.tools,
            ...(seen.said ? { said: seen.said } : {}),
          });
      }
      for (const run of await specialistRuns(
        services.db,
        runs,
        actor,
        projectId,
        { live: true },
      )) {
        const seen = await activity.seen(actor, run.record);
        if (!seen.working || !seen.since) continue;
        const command = await commandProgress(
          services.workspaces.directoryOf(projectId, run.slot),
        );
        agents.push({
          runId: run.runId,
          role: run.role,
          since: seen.since,
          tools: seen.tools,
          ...(seen.said ? { said: seen.said } : {}),
          ...(command ? { command } : {}),
        });
      }
      return { agents };
    },

    // The tool approvals the project's runs asked for and the person answered, oldest first.
    async decidedApprovals(
      caller: Actor,
      projectId: string,
    ): Promise<DecidedApprovalList> {
      const grant = await authorized(grants, caller, projectId, "manage");
      const actor = await grant.runActor();
      const decided = [];
      for (const record of (
        await projectRecords(runs, actor, projectId)
      ).values())
        for (const asked of (await activity.seen(actor, record)).approvals)
          if (asked.decision !== undefined) decided.push(asked);
      decided.sort((a, b) => a.openedAt.localeCompare(b.openedAt));
      const runIds = [...new Set(decided.map(({ runId }) => runId))];
      const always =
        runIds.length === 0
          ? []
          : await services.db.db
              .select({ runId: toolGrant.runId, tool: toolGrant.tool })
              .from(toolGrant)
              .where(inArray(toolGrant.runId, runIds));
      return {
        approvals: decided.map((asked) => ({
          approvalId: gateRefId(asked),
          toolName: asked.toolName,
          toolArguments: asked.toolArguments,
          status: asked.decision === "approved" ? "approved" : "rejected",
          scope: always.some(
            (row) => row.runId === asked.runId && row.tool === asked.toolName,
          )
            ? "always"
            : "once",
          createdAt: asked.openedAt,
          resolvedAt: asked.answeredAt ?? null,
        })),
      };
    },

    // The plugin action the calling specialist run was started for. A run holds no project write of
    // its own: it saves only the values that action writes. With live, the run must still be
    // running, because what it asks for is made for that run to use, and a run that ended uses
    // nothing.
    async actionRun(caller: Actor, projectId: string, live = false) {
      const grant = await authorized(grants, caller, projectId, "read");
      const run = grant.run;
      if (run?.plugin === undefined || run.action === undefined)
        throw live
          ? new RequestError(403, "run_not_started_for_an_action", {
              hint: "This run was not started for a plugin action, so Builder makes nothing for it.",
            })
          : new RequestError(403, "run_saves_no_values", {
              hint: "This run was not started for a plugin action that saves project values, so it saves none.",
            });
      const record = await runs.status(await grant.runActor(), run.runId);
      // A tool still working after its run ended.
      if (live && !isLive(record.status))
        throw new RequestError(403, "run_not_live", { runId: run.runId });
      return {
        runId: run.runId,
        plugin: run.plugin,
        action: run.action,
        status: record.status,
      };
    },

    // Whether the caller, who may read the project, may also manage it.
    async managesProject(caller: Actor, projectId: string) {
      const grant = await authorized(grants, caller, projectId, "read");
      return grant.may("manage");
    },

    /** Sends one of the project's runs a message as the caller. */
    async mail(
      caller: Actor,
      projectId: string,
      runId: string,
      content: string,
      attachments?: readonly Attachment[],
    ) {
      const grant = await authorized(grants, caller, projectId, "read");
      await mail(grant, runId, content, attachments);
    },

    /** Tells the project's coordinator a note as the caller; whether one was running to tell. */
    async tell(
      caller: Actor,
      projectId: string,
      content: string,
      attachments?: readonly Attachment[],
    ): Promise<boolean> {
      const grant = await authorized(grants, caller, projectId, "read");
      const coordinator = await services.coordinators.active(projectId);
      if (!coordinator) return false;
      await mail(grant, coordinator.runId, content, attachments);
      return true;
    },

    /** The project's running coordinator, which a note about the project goes to. */
    async coordinator(caller: Actor, projectId: string) {
      await authorized(grants, caller, projectId, "read");
      return (await services.coordinators.active(projectId))?.runId;
    },

    // The screens the project's runs wait on the person to answer, as the conversation shows them,
    // oldest first; each gate ref is the ref id an answer names.
    async openScreens(
      caller: Actor,
      projectId: string,
    ): Promise<ScreenQuestion[]> {
      const grant = await authorized(grants, caller, projectId, "read");
      const open = await openQuestions(runs, await grant.runActor(), projectId);
      return open
        .flatMap(({ at, gateRef, asked }): ScreenQuestion[] =>
          "plugin" in asked ? [{ at, gateRef, asked, status: "open" }] : [],
        )
        .sort((a, b) => a.at - b.at);
    },

    // Every screen the person was asked in the project's conversation, open, answered or closed,
    // oldest first: an answered screen still draws from what the hub prepares for it.
    async askedScreens(
      caller: Actor,
      projectId: string,
    ): Promise<ScreenQuestion[]> {
      const grant = await authorized(grants, caller, projectId, "read");
      const { questions } = await readConversation(
        services,
        await grant.runActor(),
        projectId,
      );
      return questions.filter(showsScreen);
    },

    // The runs the coordinator started in the project: every one still at work, and the latest
    // that ended.
    async runs(caller: Actor, projectId: string): Promise<ProjectRun[]> {
      const grant = await authorized(grants, caller, projectId, "read");
      const found = await specialistRuns(
        services.db,
        runs,
        await grant.runActor(),
        projectId,
      );
      const listed: ProjectRun[] = [];
      for (const run of recentRuns(
        found,
        (each) => !isLive(each.record.status),
      ))
        listed.push(await listedRun(grant, run));
      return listed;
    },

    // One start may give a step several runs, so the plan reads more than each step's newest.
    async stepRuns(
      caller: Actor,
      projectId: string,
      steps: readonly string[],
    ): Promise<ProjectRun[]> {
      const grant = await authorized(grants, caller, projectId, "read");
      const found = await specialistRuns(
        services.db,
        runs,
        await grant.runActor(),
        projectId,
        { steps },
      );
      const listed: ProjectRun[] = [];
      for (const run of found) {
        const newest = listed.find((each) => each.step === run.step);
        if (
          newest === undefined ||
          isLive(run.record.status) ||
          completedAfterStart(
            { status: run.record.status, endedAt: run.record.endedAt },
            newest,
          )
        )
          listed.push(await listedRun(grant, run));
      }
      return listed;
    },

    // Stops a run the coordinator started in the project, recording who stopped it so the
    // coordinator's note says so.
    async stopRun(caller: Actor, projectId: string, runId: string) {
      const grant = await authorized(grants, caller, projectId, "manage");
      await services.delegation.stop(
        await grant.runActor(),
        projectId,
        runId,
        caller.kind === "person"
          ? "stopped_by_person"
          : "stopped_by_coordinator",
      );
      return { runId };
    },
  };
  return projectRuns;
}

export type ProjectRuns = ReturnType<typeof createProjectRuns>;
