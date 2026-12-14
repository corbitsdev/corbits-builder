// The project as the coordinator's tools act on it in one tool call. Starts are admitted through
// delegation and collected as spawns, which execute hands to the worker's delegation layer; what
// the project holds (documents, checks, plan, values) is read through the port the caller supplies.
import type { SpawnRequest } from "@corbits-builder/agent-runtime";
import {
  StartRefusal,
  type Filed,
  type Kept,
  type Role,
  type StarterProject,
} from "@corbits-builder/plugin";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import type { Project, Run } from "@corbits-builder/plugin-host/coordinator";
import { startAfter } from "@corbits-builder/plugin-host/text";
import type { Preferences } from "@corbits-builder/schemas/preferences";
import type { Actor } from "@corbits-builder/run-control";
import { skillPacksIndex } from "../config/inputs.ts";
import { preferenceBlock } from "../config/preferences.ts";
import type { DelegatedRun } from "../services.ts";
import { projectAppRepository, seedStarter } from "./app-repository.ts";
import { SlotBusy, tooManyConcepts, type Delegation } from "./delegation.ts";
import { isLive, recentRuns, STARTING_GRACE_MS } from "./project-runs.ts";

const MAX_CONCEPTS_AT_WORK = 5;

/** The project as a run's assignment is written from: its filed documents and the person's preferences. */
export type AssignmentContext = {
  readonly filed: Filed;
  readonly preferences: Preferences;
};

/** What the session reads and writes through other hub features. */
export type ProjectPort = Pick<
  Project<SpawnRequest>,
  | "state"
  | "values"
  | "check"
  | "following"
  | "setFollowing"
  | "plan"
  | "savePlan"
  | "hasCredential"
  | "workStanding"
> & {
  assignmentContext(): Promise<AssignmentContext>;
};

/** The tool call the session acts for: the coordinator run, its call and the project. */
export type SessionCall = {
  readonly projectId: string;
  readonly parentRunId: string;
  readonly callId: string;
  readonly actor: Actor;
};

export type SessionDeps = {
  readonly delegation: Pick<
    Delegation,
    "admit" | "withdraw" | "runs" | "stop" | "working"
  >;
  readonly catalog: Pick<Catalog, "agents" | "role" | "appStarters">;
  readonly dataDir: string;
  readonly now?: () => number;
};

type Assigned = {
  plugin: string;
  action: string;
  values: string;
  step: string | undefined;
  seedsStarter: boolean;
};

// A turn's tool calls run concurrently, so two starts of one slot in the same turn would both find
// it free; the second is refused here, and across processes by the admission's lock.
const starting = new Set<string>();
async function startOnce<T>(
  key: string,
  busy: () => Error,
  start: () => Promise<T>,
): Promise<T> {
  if (starting.has(key)) throw busy();
  starting.add(key);
  try {
    return await start();
  } finally {
    starting.delete(key);
  }
}

export const refusalText = (error: unknown) => {
  if (error instanceof StartRefusal) return error.message;
  if (error instanceof Error) return error.name + ": " + error.message;
  return String(error);
};

const hex = (text: string, length: number) =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, length);

const asRun = (run: DelegatedRun): Run => ({
  runId: run.runId,
  plugin: run.plugin,
  action: run.action,
  status: run.status === "not-started" ? "pending" : run.status,
});

export function projectSession(
  deps: SessionDeps,
  call: SessionCall,
  port: ProjectPort,
): Project<SpawnRequest> {
  const now = deps.now ?? Date.now;
  const { projectId, actor } = call;

  // The installed agent of that name, the role it plays and the slot that role holds.
  const installed = (agent: string) => {
    const brought = deps.catalog.agents.get(agent);
    const role = brought && deps.catalog.role(brought.role.name);
    if (!brought || !role)
      throw new StartRefusal(
        `${agent}_unavailable: no ${agent} agent is installed`,
      );
    const presents = brought.presents !== null ? [brought.presents] : undefined;
    return { role, slot: role.slot ?? role.name, presents };
  };

  // A first build's workspace opens from the starter its start saved as stack.starter.
  const seedFirstBuild = async (kept: Kept | undefined) => {
    const name =
      kept?.values?.["stack.starter"] ??
      (await port.values(["stack.starter"]))["stack.starter"];
    const starter =
      typeof name === "string" ? deps.catalog.appStarters.get(name) : undefined;
    if (typeof name !== "string" || starter === undefined) return;
    await seedStarter(await projectAppRepository(deps.dataDir, projectId), {
      name,
      files: starter.files,
    });
  };

  const starterProject = (
    assigned: Assigned | undefined,
    spawns: SpawnRequest[],
  ): StarterProject => {
    // Starts are admitted only for an action, which names the plugin and plan step they serve.
    const forAction = () => {
      if (!assigned)
        throw new Error("a run is started only for a workflow action");
      return assigned;
    };
    const admit = async (
      agent: string,
      slot: string,
      role: Role,
      presents: readonly string[] | undefined,
      run: {
        content: string;
        preferences: Preferences;
        kept?: Kept | undefined;
        resume?: boolean;
        concept?: string;
        conceptsAtMost?: number;
      },
    ) => {
      const action = forAction();
      const spawn = await deps.delegation.admit({
        parentRunId: call.parentRunId,
        callId: call.callId,
        projectId,
        plugin: action.plugin,
        action: action.action,
        agent,
        role: role.name,
        slot,
        ...(action.step === undefined ? {} : { planStep: action.step }),
        ...(run.concept === undefined ? {} : { concept: run.concept }),
        ...(run.conceptsAtMost === undefined
          ? {}
          : { conceptsAtMost: run.conceptsAtMost }),
        assignment:
          run.content + action.values + preferenceBlock(run.preferences, role),
        resume: run.resume === true,
        ...(run.kept === undefined ? {} : { kept: run.kept }),
        ...(presents === undefined ? {} : { presents }),
      });
      if (role.writesCode === true && action.seedsStarter)
        try {
          await seedFirstBuild(run.kept);
        } catch (error) {
          // No spawn follows a failed call, so the start must not hold its slot as still starting.
          await deps.delegation.withdraw(spawn.childRunId);
          throw error;
        }
      spawns.push(spawn);
      // The child starts after this call answers, so the coordinator sees it as pending.
      return { runId: spawn.childRunId, role: role.name, status: "pending" };
    };
    let deployed = 0;
    return {
      appStarters: deps.catalog.appStarters,
      heldBack: startAfter,
      state: port.state,
      values: port.values,
      working: () => deps.delegation.working(actor, projectId),
      startAlone: ({ agent, assignment, busy, keep, resume }) => {
        const { role, slot, presents } = installed(agent);
        return startOnce(projectId + ":" + slot, busy, async () => {
          const { filed, preferences } = await port.assignmentContext();
          const content = await assignment(filed);
          const kept = await keep?.(filed);
          try {
            return await admit(agent, slot, role, presents, {
              content,
              preferences,
              kept,
              resume: resume === true,
            });
          } catch (error) {
            if (error instanceof SlotBusy) throw busy(error.live);
            throw error;
          }
        });
      },
      // Runs of a deployed agent work side by side, so each holds a slot of its own, named by the
      // call and its place in it so that a repeated call names the same runs.
      startConcurrent: async ({ agent, assignment, keep }) => {
        const { role, slot, presents } = installed(agent);
        deployed += 1;
        const own = `${slot}-${hex(`${call.parentRunId}\n${call.callId}\n${String(deployed)}`, 12)}`;
        const { filed, preferences } = await port.assignmentContext();
        const content = await assignment(filed);
        return admit(agent, own, role, presents, {
          content,
          preferences,
          kept: await keep?.(filed),
        });
      },
      startConcepts: async ({ agent, concepts, assignment, busy }) => {
        const { role, slot, presents } = installed(agent);
        const working = await deps.delegation.working(actor, projectId);
        // A requested concept already at work is refused below but still counts toward the limit.
        const labels = new Set<string>();
        for (const run of working)
          if (run.role === role.name && run.concept) labels.add(run.concept);
        for (const concept of concepts) labels.add(concept.label);
        if (labels.size > MAX_CONCEPTS_AT_WORK)
          throw tooManyConcepts(MAX_CONCEPTS_AT_WORK);
        const start = (concept: { label: string; direction: string }) => {
          const own = `${slot}-${hex(concept.label, 12)}`;
          return startOnce(
            projectId + ":" + own,
            () => busy(concept.label),
            async () => {
              const { filed, preferences } = await port.assignmentContext();
              try {
                const started = await admit(agent, own, role, presents, {
                  content: assignment(filed, concept),
                  preferences,
                  concept: concept.label,
                  conceptsAtMost: MAX_CONCEPTS_AT_WORK,
                });
                return { ...started, concept: concept.label };
              } catch (error) {
                if (error instanceof SlotBusy)
                  throw busy(concept.label, error.live);
                throw error;
              }
            },
          );
        };
        // One concept that fails to start leaves the others at work, so each reports its own outcome.
        const outcomes = await Promise.allSettled(concepts.map(start));
        return outcomes.map((outcome, index) => {
          if (outcome.status === "fulfilled") return outcome.value;
          const concept = concepts[index];
          if (!concept) throw new Error("missing concept for settled outcome");
          return { concept: concept.label, error: refusalText(outcome.reason) };
        });
      },
    };
  };

  return {
    ...starterProject(undefined, []),
    check: port.check,
    following: port.following,
    setFollowing: port.setFollowing,
    plan: port.plan,
    savePlan: port.savePlan,
    hasCredential: port.hasCredential,
    workStanding: port.workStanding,
    start: async (action, input, values, step) => {
      const spawns: SpawnRequest[] = [];
      const started = await action.starter.run(
        action.builder.start,
        input,
        starterProject(
          {
            plugin: action.plugin,
            action: action.action,
            values,
            step,
            seedsStarter: action.builder.seedsStarter === true,
          },
          spawns,
        ),
        skillPacksIndex(action.packs),
      );
      return { ...started, spawns };
    },
    runs: async () => {
      // A start Core has not heard of yet counts as pending while it may still be starting.
      const all = (await deps.delegation.runs(actor, projectId)).filter(
        (run) =>
          run.status !== "not-started" ||
          now() - run.createdAt.getTime() < STARTING_GRACE_MS,
      );
      return recentRuns(
        all,
        (run) => run.status !== "not-started" && !isLive(run.status),
      ).map(asRun);
    },
    stop: (runId) =>
      deps.delegation.stop(actor, projectId, runId, "stopped_by_coordinator"),
  };
}
