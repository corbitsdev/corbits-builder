import { and, desc, eq, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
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
import {
  StepStateImport,
  type StepStateSnapshot,
} from "@intx/types/step-state-snapshot";
import {
  keptHistoryTokens,
  resumeHistory,
} from "@corbits-builder/agent-compaction";
import type { Role } from "@corbits-builder/plugin";
import { bindingLimits, providerOfRow } from "../config/models.ts";
import { security } from "../http/route-parts.ts";
import { budgetOn } from "../inference/model-limits.ts";
import { roleModel, WORKFLOW_PACKAGES } from "../plugins/catalog.ts";
import { errorCode, requestErrorMetadata } from "../request-error.ts";
import { modelDirectory } from "../settings/custom-providers.ts";
import { installedFrom } from "../workflows/install-for-tenant.ts";
import { nativePackageName } from "../workflows/package-name.ts";
import { spawnedWorkflowStep } from "../workflows/spawn-role.ts";
import { actorOf, authorizeProject } from "./authorization.ts";
import { ProjectError } from "./errors.ts";
import { SavedTranscript } from "./project-session.ts";

type TranscriptPorts = {
  db: DB["db"];
  repoStore: Pick<RepoStore, "openCommittedReads">;
};

const log = getLogger(["corbits-builder", "hub", "saved-transcript"]);
// Every turn of the new run pays for the carried conversation again, so it stays far below what a
// fresh run spends on reading the code.
const RESUME_TOKENS = 40_000;
// The package a run was frozen with: two workflows can play one role, and each carries on only its
// own runs.
const FROZEN_PACKAGE = sql<
  string | null
>`${workflowRunLaunchSpec.frozenApprovalBundle} #>> '{closure,topLevel,0,name}'`;
const FROZEN_VERSION = sql<
  string | null
>`${workflowRunLaunchSpec.frozenApprovalBundle} #>> '{closure,topLevel,0,version}'`;

// The model the installed package's next run is pinned to, and the tokens of an earlier
// conversation it carries: what the history compactor keeps of that model's input room, so a small
// window is not filled before the run's first turn. Undefined when the hub cannot tell the model.
async function carriedOn(
  db: DB["db"],
  tenantId: string,
  offeringId: string,
  role: Role,
) {
  const offerings = await listVisibleOfferings(db, tenantId);
  const pinned = offerings.find(({ offering }) => offering.id === offeringId);
  if (!pinned) return undefined;
  const model = pinned.model.canonicalName;
  const directory = await modelDirectory(db, tenantId);
  const provider = providerOfRow(directory, pinned.provider);
  if (!provider) return undefined;
  const limits = bindingLimits(directory, provider.id, model);
  if (!limits) return undefined;
  const { maxOutputTokens } = budgetOn(limits, roleModel(role).budget);
  return {
    model,
    tokens: Math.min(
      RESUME_TOKENS,
      keptHistoryTokens(limits.contextWindow - maxOutputTokens),
    ),
  };
}

// The newest run of the package in the project, which is its own tenant, with what the project has
// installed now.
function lastRun(db: DB["db"], tenantId: string, packageName: string) {
  return db
    .select({
      runId: workflowRun.id,
      status: workflowRun.status,
      address: workflowRun.address,
      bundle: workflowRunLaunchSpec.frozenApprovalBundle,
      version: FROZEN_VERSION,
      config: tenant.config,
    })
    .from(workflowRun)
    .innerJoin(
      workflowRunLaunchSpec,
      eq(workflowRunLaunchSpec.anchorRunId, workflowRun.id),
    )
    .innerJoin(tenant, eq(tenant.id, workflowRun.tenantId))
    .where(
      and(eq(workflowRun.tenantId, tenantId), eq(FROZEN_PACKAGE, packageName)),
    )
    .orderBy(desc(workflowRun.createdAt))
    .limit(1);
}

// The saved state as a run on the target model carries it on: the conversation shortened to the
// target's tokens, or undefined when the target cannot take it.
function carriedState(
  snapshot: StepStateSnapshot,
  target: { model: string; tokens: number },
): StepStateSnapshot | undefined {
  // Interchange refuses a deployment whose imported conversation has an assistant turn that
  // records another model, or none; the run then would not start at all.
  const foreign = snapshot.turns.some(
    (turn) => turn.role === "assistant" && turn.model !== target.model,
  );
  if (foreign) return undefined;
  const turns = resumeHistory(snapshot.turns, target.tokens);
  if (turns === undefined) return undefined;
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
  return state;
}

// The step state a new run of the workflow starts from: the conversation of the workflow's last run
// in the project, shortened. Undefined, so the new run starts fresh, when that run did not
// complete, ran a package or model other than the one installed, does not fit that model's window,
// or left state a run cannot carry on.
export async function savedTranscript(
  ports: TranscriptPorts,
  tenantId: string,
  workflow: string,
): Promise<StepStateImport | undefined> {
  if (!WORKFLOW_PACKAGES.has(workflow))
    throw new ProjectError(404, "workflow_not_installed", { workflow });
  const packageName = nativePackageName(workflow);
  let runId: string | undefined;
  try {
    const [last] = await lastRun(ports.db, tenantId, packageName);
    if (!last || last.status !== "completed" || last.address === null)
      return undefined;
    runId = last.runId;
    const installed = installedFrom(last.config);
    if (installed.status !== "current") return undefined;
    // The package's version carries the model it runs on.
    const pinned = installed.installed.packages[workflow];
    if (
      last.version === null ||
      pinned?.pin !== `${packageName}@${last.version}`
    )
      return undefined;
    const step = spawnedWorkflowStep(last.bundle);
    if (!step) return undefined;
    const target = await carriedOn(
      ports.db,
      tenantId,
      pinned.defaultSourceOfferingId,
      step.role,
    );
    if (!target) return undefined;
    const snapshot = await readStepStateSnapshot({
      repoStore: ports.repoStore,
      repoId: workflowRunRepoIdForAddress(last.address),
      runId: last.runId,
      stepId: step.stepId,
    });
    if (snapshot === null) return undefined;
    const state = carriedState(snapshot, target);
    if (!state) return undefined;
    return StepStateImport.assert({ [step.stepId]: state });
  } catch (error) {
    const fields: Record<string, unknown> = {
      workflow,
      ...errorCode(error),
      ...requestErrorMetadata(error),
    };
    if (runId !== undefined) fields.runId = runId;
    log.warn("Saved conversation cannot be carried on", fields);
    return undefined;
  }
}

export function mountSavedTranscriptRoutes(
  app: Hono<TenantEnv>,
  ports: TranscriptPorts,
) {
  app.get(
    "/:projectId/saved-transcripts/:workflow",
    describeRoute({
      tags: ["Projects"],
      operationId: "readSavedTranscript",
      description:
        "The step state a new run of the workflow starts from, for the coordinator to deploy it with: the conversation of the workflow's last run in the project with its long tool arguments and results replaced by notes, its token count at zero and no reply thread. It has no step state when that run did not complete, ran a package or model other than the one now installed, does not fit that model's window, or left state that cannot be carried on; the new run then starts fresh.",
      security,
      responses: {
        200: {
          description: "The step state to deploy with, when there is one",
          content: {
            "application/json": { schema: resolver(SavedTranscript) },
          },
        },
        403: { description: "Project manage authority required" },
        404: {
          description:
            "Project not found in tenant, or no installed workflow by that name",
        },
      },
    }),
    async (c) => {
      const actor = actorOf(c);
      await authorizeProject(
        ports.db,
        actor,
        c.req.param("projectId"),
        "manage",
      );
      const stepState = await savedTranscript(
        ports,
        actor.tenantId,
        c.req.param("workflow"),
      );
      if (stepState === undefined) return c.json({});
      return c.json({ stepState });
    },
  );
}
