import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { listArtifacts } from "@corbits-builder/artifact-store";
import type {
  Actor,
  RunControl,
  RunRecord,
} from "@corbits-builder/run-control";
import { gateRefId } from "@corbits-builder/schemas/gate";
import {
  LiveRunStates,
  ProjectStatus,
  type ProjectAppStatus,
  type ProjectWorker,
  type RunState,
} from "@corbits-builder/schemas/project-status";
import { projectStatusWording as text } from "../config/project-status.ts";
import type { Database } from "../db/index.ts";
import { project, runAction } from "../db/schema.ts";
import { COORDINATOR } from "./coordinator-role.ts";
import { answer, type ProjectContext, type ProjectEnv } from "./http.ts";
import { gateRequest } from "../runs/gates.ts";
import { isLive, projectRecords } from "./project-runs.ts";

/** The state of the project's running app, as the live-app runner keeps it. */
export type LiveAppStates = {
  state(
    projectId: string,
  ):
    | { state: "starting" | "running" | "stopped" | "failed"; error?: string }
    | undefined;
};

type ProjectRun = RunRecord & { role: string };

// Runs are newest first. A failure stands on the newest run of a role, and the
// first such specialist in that order is the one the next step already names.
function newestFailedSpecialist(
  runs: readonly ProjectRun[],
): ProjectRun | undefined {
  const newest = new Map<string, ProjectRun>();
  for (const run of runs) if (!newest.has(run.role)) newest.set(run.role, run);
  return [...newest.values()].find(
    (run) => run.role !== COORDINATOR.name && run.status === "failed",
  );
}

export type NextStepDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly liveApps: LiveAppStates;
  /** Whether runs of the role write the project's code. */
  writesCode(role: string): boolean;
};

/**
 * Where the project stands and the person's one next step, from what Core and the hub record: each
 * run's status and what it waits on, the open tool approvals, the hub's live app and the latest
 * filed app version. Never from model text. The caller has authorized the read.
 */
export function createProjectNextStep(deps: NextStepDeps) {
  const { db, runs } = deps;

  // Every run of the project with its role, newest first. A coordinator run is named by its
  // director; a specialist by the action it was started for.
  async function projectRuns(
    actor: Actor,
    projectId: string,
    live?: true,
  ): Promise<ProjectRun[]> {
    const records = await projectRecords(runs, actor, projectId, live);
    const actions = await db.db
      .select({ runId: runAction.runId, role: runAction.role })
      .from(runAction)
      .where(eq(runAction.projectId, projectId));
    const roles = new Map(actions.map((row) => [row.runId, row.role]));
    return [...records.values()]
      .flatMap((record) => {
        const role =
          record.directorRef === COORDINATOR.ref
            ? COORDINATOR.name
            : roles.get(record.runId);
        return role === undefined ? [] : [{ ...record, role }];
      })
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  }

  function appStatus(
    projectId: string,
    hasSource: boolean,
    savedVersion: number | undefined,
  ): ProjectAppStatus {
    const saved = savedVersion === undefined ? {} : { savedVersion };
    const host = deps.liveApps.state(projectId);
    if (host === undefined)
      return { state: hasSource ? "stopped" : "not_started", ...saved };
    if (host.state === "failed")
      return {
        state: "failed",
        ...(host.error ? { reason: host.error } : {}),
        ...saved,
      };
    return { state: host.state, ...saved };
  }

  // The first open tool approval of a live run, oldest first.
  async function openApproval(actor: Actor, projectId: string) {
    const gates = await runs.gates(actor, { labels: { project: projectId } });
    const asked = gates
      .filter((gate) => gate.type === "approval")
      .flatMap((gate) => {
        const request = gateRequest(gate);
        if (request?.kind !== "tool-approval") return [];
        return [{ gate, tool: request.toolDefinition.name }];
      })
      .sort((left, right) =>
        left.gate.openedAt.localeCompare(right.gate.openedAt),
      );
    return asked[0];
  }

  return {
    async runStates(actor: Actor, projectId: string): Promise<LiveRunStates> {
      const live = await projectRuns(actor, projectId, true);
      return {
        runs: live
          .filter((run) => isLive(run.status))
          .map((run) => ({
            runId: run.runId,
            role: run.role,
            state: run.waiting,
          })),
      };
    },

    async status(actor: Actor, projectId: string): Promise<ProjectStatus> {
      const [row] = await db.db
        .select({ status: project.status, tenantId: project.tenantId })
        .from(project)
        .where(eq(project.id, projectId));
      const all = await projectRuns(actor, projectId);
      const failed = newestFailedSpecialist(all);
      const note = (body: ProjectStatus): ProjectStatus =>
        failed === undefined
          ? body
          : { ...body, failedSpecialist: failed.role };
      const states = all
        .filter((run) => isLive(run.status))
        .map((run): { role: string; state: RunState } => ({
          role: run.role,
          state: run.waiting,
        }));
      const [filed] = row
        ? (
            await listArtifacts(db.db, row.tenantId, {
              kind: "app",
              limit: 1,
            })
          ).rows
        : [];
      const writesCode = (run: { role: string }) => deps.writesCode(run.role);
      const coderRan = all.some(writesCode);
      const coderLive = states.some(writesCode);
      const app = appStatus(
        projectId,
        coderLive || filed !== undefined,
        filed?.version,
      );

      const working: ProjectWorker[] = states.flatMap(({ role, state }) =>
        state === "working" || state === "starting" || state === "unknown"
          ? [{ role, state }]
          : [],
      );
      const busy = working
        .filter((item) => item.state === "working")
        .map((item) => item.role);
      const starting = working
        .filter((item) => item.state === "starting")
        .map((item) => item.role);
      const unknown = working.find((item) => item.state === "unknown");
      const who = unknown
        ? text.unknown(unknown.role)
        : [
            ...(busy.length > 0 || starting.length === 0
              ? [text.working(busy)]
              : []),
            ...starting.map(text.starting),
          ].join(" ");
      const appState =
        app.state === "failed"
          ? text.app.failed(app.reason)
          : text.app[app.state];
      const appNow =
        app.state === "not_started"
          ? appState
          : `${appState} ${text.saved(app.savedVersion)}`;
      const now = (lead: string) => `${lead} ${appNow}`;

      if (row?.status === "archived")
        return note({
          working,
          now: now(text.archived),
          app,
          next: { text: text.next.archived },
        });
      const asked = await openApproval(actor, projectId);
      if (asked) {
        const tool = asked.tool === "" ? "approval" : asked.tool;
        return note({
          working,
          now: now(who),
          waiting: {
            kind: "approval",
            approvalId: gateRefId(asked.gate),
            tool,
          },
          app,
          next: { text: text.approval(tool) },
        });
      }
      if (!states.some((run) => run.role === COORDINATOR.name))
        return note({
          working,
          now: now(text.stopped(COORDINATOR.name, undefined)),
          app,
          next: {
            text: text.next.resumeCoordinator,
            action: "resume_coordinator",
          },
        });
      const waitOn = busy[0] ?? starting[0];
      if (waitOn !== undefined)
        return note({
          working,
          now: now(who),
          app,
          next: { text: text.next.wait(waitOn) },
        });
      if (unknown)
        return note({
          working,
          now: now(who),
          app,
          next: { text: text.next.unknown },
        });
      if (failed)
        return note({
          working,
          now: now(text.stopped(failed.role, failed.failure?.message)),
          app,
          next: { text: text.next.retry, action: "reply" },
        });
      if (coderRan && app.state === "failed")
        return note({
          working,
          now: now(who),
          app,
          next: { text: text.next.fixApp, action: "reply" },
        });
      if (coderRan && app.state === "running")
        return note({
          working,
          now: now(who),
          app,
          next: { text: text.next.tryApp, action: "open_app" },
        });
      if (coderRan && app.state === "starting")
        return note({
          working,
          now: now(who),
          app,
          next: { text: text.next.waitApp },
        });
      return note({
        working,
        now: now(who),
        waiting: { kind: "reply" },
        app,
        next: { text: text.next.reply, action: "reply" },
      });
    },
  };
}

export type ProjectNextStep = ReturnType<typeof createProjectNextStep>;

/** Mounts the next-step routes; `read` authorizes the person's read and answers their Actor. */
export function mountProjectNextStepRoutes(
  app: Hono<ProjectEnv>,
  nextStep: ProjectNextStep,
  read: (c: ProjectContext) => Promise<{ actor: Actor; projectId: string }>,
) {
  const security = [{ sessionCookie: [] }, { deviceBearer: [] }];
  const refused = {
    403: { description: "Project read refused" },
    404: { description: "Project not found in tenant" },
  };
  app.get(
    "/:projectId/next-step",
    describeRoute({
      tags: ["Projects"],
      operationId: "readProjectNextStep",
      description:
        "Returns a summary of where the project stands: who is working on it right now, what is waiting on the person, the state of the app, and the one thing the person should do next. If a specialist's most recent run failed, `failedSpecialist` names it. The summary is worked out from the project's runs, approvals and app, never from anything a model wrote.",
      security,
      responses: {
        200: {
          description: "The project's current state and next step",
          content: { "application/json": { schema: resolver(ProjectStatus) } },
        },
        ...refused,
      },
    }),
    (c) =>
      answer(c, async () => {
        const { actor, projectId } = await read(c);
        return c.json(await nextStep.status(actor, projectId));
      }),
  );
  app.get(
    "/:projectId/run-states",
    describeRoute({
      tags: ["Projects"],
      operationId: "readProjectRunStates",
      description:
        "Each live run of the project and what it waits on: working, idle (waiting for a message), approval (held on an approval), question (held on a question to the person) or starting (no worker has taken it up yet).",
      security,
      responses: {
        200: {
          description: "The project's live runs and their states",
          content: { "application/json": { schema: resolver(LiveRunStates) } },
        },
        ...refused,
      },
    }),
    (c) =>
      answer(c, async () => {
        const { actor, projectId } = await read(c);
        return c.json(await nextStep.runStates(actor, projectId));
      }),
  );
}
