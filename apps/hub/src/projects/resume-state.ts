import { and, desc, eq } from "drizzle-orm";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { type } from "arktype";
import { listVisibleOfferings, type DB } from "@intx/db";
import { tenant, workflowRun, workflowRunLaunchSpec } from "@intx/db/schema";
import type { TenantEnv } from "@intx/hub-api";
import {
  readStepStateSnapshot,
  workflowRunRepoIdForAddress,
  type RepoStore,
} from "@intx/hub-sessions";
import { assertWellFormedToolSequence } from "@intx/inference";
import { getLogger } from "@intx/log";
import { emptyTokenUsage } from "@intx/types/runtime-core";
import type {
  StepStateImport,
  StepStateSnapshot,
} from "@intx/types/step-state-snapshot";
import { resumeHistory } from "@corbits-builder/agent-compaction";
import { runAction } from "../db/schema.ts";
import { security } from "../http/route-parts.ts";
import { modelLimits } from "../inference/model-limits.ts";
import { WORKFLOW_PACKAGES } from "../plugins/catalog.ts";
import { requestErrorMetadata } from "../request-error.ts";
import { installedFrom } from "../workflows/install-for-tenant.ts";
import {
  spawnedWorkflowStep,
  workflowRoleSql,
} from "../workflows/spawn-role.ts";
import { actorOf, authorizeProject } from "./authorization.ts";
import { ProjectError } from "./errors.ts";
import { ResumeState } from "./project-session.ts";
import { staleRuns } from "./upgrade-agents.ts";

// Every turn of the new run sends the carried conversation again, so the budget scales with the
// model's context window (25%) up to a fixed ceiling.
const DEFAULT_RESUME_TOKENS = 40_000;
const MAX_RESUME_TOKENS = 80_000;
const RESUME_WINDOW_SHARE = 0.25;

const ResumeQuery = type({ "+": "reject", offering: "string > 0" });

type Ports = {
  db: DB["db"];
  repoStore: Pick<RepoStore, "openCommittedReads">;
};

const log = getLogger(["corbits-builder", "hub", "resume-state"]);

function resumeBudget(contextWindow: number | undefined): number {
  if (contextWindow === undefined || contextWindow <= 0)
    return DEFAULT_RESUME_TOKENS;
  return Math.min(
    Math.floor(contextWindow * RESUME_WINDOW_SHARE),
    MAX_RESUME_TOKENS,
  );
}

async function newestRun(
  db: DB["db"],
  tenantId: string,
  projectId: string,
  role: string,
) {
  const bundle = workflowRunLaunchSpec.frozenApprovalBundle;
  const [run] = await db
    .select({
      runId: workflowRun.id,
      status: workflowRun.status,
      address: workflowRun.address,
      bundle,
    })
    .from(workflowRun)
    .innerJoin(runAction, eq(runAction.runId, workflowRun.id))
    .innerJoin(
      workflowRunLaunchSpec,
      eq(workflowRunLaunchSpec.anchorRunId, workflowRun.id),
    )
    .where(
      and(
        eq(workflowRun.tenantId, tenantId),
        eq(runAction.projectId, projectId),
        eq(workflowRoleSql(bundle), role),
      ),
    )
    .orderBy(desc(workflowRun.createdAt))
    .limit(1);
  return run;
}

// A run from another package version may have called tools the installed package no longer has,
// which the provider refuses when the conversation is sent again.
async function fromInstalledPackage(
  db: DB["db"],
  tenantId: string,
  run: { role: string; bundle: unknown },
) {
  const [row] = await db
    .select({ config: tenant.config })
    .from(tenant)
    .where(eq(tenant.id, tenantId));
  const record = installedFrom(row?.config);
  if (record.status !== "current") return false;
  return staleRuns([run], record.installed).length === 0;
}

async function offeredModel(
  db: DB["db"],
  tenantId: string,
  offeringId: string,
) {
  const offerings = await listVisibleOfferings(db, tenantId);
  const found = offerings.find(({ offering }) => offering.id === offeringId);
  if (found === undefined)
    throw new ProjectError(404, "offering_not_found", { offeringId });
  return {
    canonicalName: found.model.canonicalName,
    contextWindow: modelLimits(found.provider.name, found.model.canonicalName)
      ?.contextWindow,
  };
}

/**
 * The state a new run of the workflow on the offering carries on from: the conversation of the
 * workflow's newest run in the project, shortened. Undefined, so the run starts fresh, when that
 * run did not complete, ran another package version than the one installed, or ran on another
 * model, which Interchange refuses to import.
 */
async function resumeState(
  ports: Ports,
  tenantId: string,
  projectId: string,
  workflow: string,
  offeringId: string,
): Promise<StepStateImport | undefined> {
  const role = WORKFLOW_PACKAGES.get(workflow);
  if (role === undefined)
    throw new ProjectError(404, "workflow_not_installed", { workflow });
  const model = await offeredModel(ports.db, tenantId, offeringId);
  const run = await newestRun(ports.db, tenantId, projectId, role);
  if (run?.status !== "completed" || run.address === null) return undefined;
  const current = await fromInstalledPackage(ports.db, tenantId, {
    role,
    bundle: run.bundle,
  });
  if (!current) return undefined;
  const step = spawnedWorkflowStep(run.bundle);
  if (step === undefined) return undefined;
  const snapshot = await readStepStateSnapshot({
    repoStore: ports.repoStore,
    repoId: workflowRunRepoIdForAddress(run.address),
    runId: run.runId,
    stepId: step.stepId,
  });
  if (snapshot === null) return undefined;
  const otherModel = snapshot.turns.some(
    (turn) => turn.role === "assistant" && turn.model !== model.canonicalName,
  );
  if (otherModel) return undefined;
  const turns = resumeHistory(
    snapshot.turns,
    resumeBudget(model.contextWindow),
  );
  if (turns.length === 0) return undefined;
  // Throws on a conversation the import would refuse, so the route starts the run fresh instead.
  assertWellFormedToolSequence(turns);
  // The new run counts its own tokens and replies on its own mail thread.
  const state: StepStateSnapshot = {
    version: 1,
    turns,
    tokenUsage: emptyTokenUsage(),
    connectorState: null,
  };
  if (snapshot.mailboxUidNext !== undefined)
    state.mailboxUidNext = snapshot.mailboxUidNext;
  return { [step.stepId]: state };
}

export function mountResumeStateRoutes(app: Hono<TenantEnv>, ports: Ports) {
  app.get(
    "/:projectId/resume-state/:workflow",
    describeRoute({
      tags: ["Projects"],
      operationId: "readResumeState",
      description:
        "The step state a new run of the workflow on the `offering` deploys with: the conversation of the workflow's newest run in the project, its newest tasks that fit 25% of the model's context window (capped at 80,000 tokens) with long tool arguments and results replaced by notes, its token count at zero and no reply thread. It has none when that run did not complete, ran another package version than the one installed, ran on another model, or left a conversation that cannot be read; the new run then starts fresh.",
      security,
      responses: {
        200: {
          description: "The step state to deploy with, when there is one",
          content: { "application/json": { schema: resolver(ResumeState) } },
        },
        403: { description: "Project manage authority required" },
        404: {
          description:
            "Project not found in tenant, or no installed workflow or visible offering by that name",
        },
      },
    }),
    async (c) => {
      const actor = actorOf(c);
      const projectId = c.req.param("projectId");
      const workflow = c.req.param("workflow");
      await authorizeProject(ports.db, actor, projectId, "manage");
      const query = ResumeQuery(c.req.query());
      if (query instanceof type.errors)
        throw new ProjectError(400, "invalid_resume_query");
      // A conversation that cannot be read must not keep the person's change from starting.
      try {
        const stepState = await resumeState(
          ports,
          actor.tenantId,
          projectId,
          workflow,
          query.offering,
        );
        if (stepState === undefined) return c.json({});
        return c.json({ stepState });
      } catch (error) {
        if (error instanceof ProjectError) throw error;
        log.warn("Saved conversation cannot be carried on", {
          projectId,
          workflow,
          ...requestErrorMetadata(error),
        });
        return c.json({});
      }
    },
  );
}
