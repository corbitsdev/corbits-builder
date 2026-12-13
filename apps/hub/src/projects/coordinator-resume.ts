import { and, asc, eq, ne } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { DB } from "@intx/db";
import {
  workflowRun,
  workflowRunDispatch,
  workflowRunLaunchSpec,
} from "@intx/db/schema";
import type { RepoStore, WorkflowRunReader } from "@intx/hub-sessions";
import { createArtifactService } from "../artifacts/service.ts";
import { resumeContext, resumeMessage } from "../config/resume.ts";
import {
  awaitingApproval,
  preferenceGuidance,
  resolvePreferences,
} from "../config/preferences.ts";
import { projectCoordinator } from "../db/schema.ts";
import { readDurableConversationTurns } from "../mail/conversation-turns.ts";
import { hubRequestSession } from "../mail/hub-mail.ts";
import type { PluginHint } from "../environment.ts";
import { withPluginHint } from "../plugins/tools.ts";
import { projectPluginSettings } from "../plugins/availability.ts";
import { showsScreen } from "@corbits-builder/schemas/conversation";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import {
  earlierRunQuestions,
  isInstalledScreen,
} from "../mail/earlier-questions.ts";
import { getLogger } from "@intx/log";
import { requestErrorMetadata } from "../request-error.ts";
import { isRecord, readJson } from "../lib/json.ts";
import { loadSettings } from "../settings/policy.ts";
import { COORDINATOR_UPGRADED } from "../config/agent-upgrade.ts";
import { COORDINATOR } from "../workflows/coordinator-role.ts";
import { pinOf } from "./upgrade-agents.ts";

const log = getLogger(["corbits-builder", "hub", "coordinator-resume"]);

/**
 * Every mail to an unbounded run is a dispatched turn, so the hub mails nothing when it starts a
 * coordinator. Until that run's first mail, the project's standing preferences (and, for a resumed
 * project, its earlier coordinator runs and filed documents) are the held context, delivered inside
 * that first mail so turn 1 follows the person's preferences without altering the cached system
 * prompt. A plugin hint, when switched on, follows the person's own words in every mail they send.
 */
export function createCoordinatorResumeContext(deps: {
  db: DB["db"];
  runs: WorkflowRunReader;
  repoStore: RepoStore;
  pluginHint: PluginHint;
  artifacts?: Pick<ReturnType<typeof createArtifactService>, "list">;
}): MiddlewareHandler {
  const { db } = deps;
  const artifacts =
    deps.artifacts ?? createArtifactService(db, deps.runs, deps.repoStore);

  // The project whose active coordinator this run is, and who registered it.
  async function boundProject(tenantId: string, runId: string) {
    const [bound] = await db
      .select({
        projectId: projectCoordinator.projectId,
        principalId: projectCoordinator.registeredBy,
      })
      .from(projectCoordinator)
      .innerJoin(workflowRun, eq(workflowRun.id, projectCoordinator.runId))
      .where(
        and(
          eq(projectCoordinator.runId, runId),
          eq(projectCoordinator.active, true),
          eq(workflowRun.tenantId, tenantId),
        ),
      );
    return bound;
  }

  async function isVersionUpgrade(
    runId: string,
    latestPrior:
      | { cancellationReason: string | null; bundle: unknown }
      | undefined,
  ): Promise<boolean> {
    if (!latestPrior) return false;
    if (latestPrior.cancellationReason === COORDINATOR_UPGRADED) return true;
    const [currentSpec] = await db
      .select({ bundle: workflowRunLaunchSpec.frozenApprovalBundle })
      .from(workflowRunLaunchSpec)
      .where(eq(workflowRunLaunchSpec.anchorRunId, runId))
      .limit(1);
    const currentPin = pinOf(currentSpec?.bundle);
    const priorPin = pinOf(latestPrior.bundle);
    return (
      currentPin !== undefined &&
      priorPin !== undefined &&
      priorPin !== currentPin
    );
  }

  async function heldContext(
    tenantId: string,
    runId: string,
    bound: { projectId: string; principalId: string },
  ) {
    const [mailed] = await db
      .select({ id: workflowRunDispatch.id })
      .from(workflowRunDispatch)
      .where(
        and(
          eq(workflowRunDispatch.anchorRunId, runId),
          eq(workflowRunDispatch.kind, "mail"),
        ),
      )
      .limit(1);
    if (mailed) return undefined;
    const prior = await db
      .select({
        runId: workflowRun.id,
        address: workflowRun.address,
        cancellationReason: workflowRun.cancellationReason,
        bundle: workflowRunLaunchSpec.frozenApprovalBundle,
      })
      .from(projectCoordinator)
      .innerJoin(workflowRun, eq(workflowRun.id, projectCoordinator.runId))
      .leftJoin(
        workflowRunLaunchSpec,
        eq(workflowRunLaunchSpec.anchorRunId, workflowRun.id),
      )
      .where(
        and(
          eq(projectCoordinator.projectId, bound.projectId),
          ne(projectCoordinator.runId, runId),
        ),
      )
      .orderBy(asc(projectCoordinator.createdAt));
    if (prior.length === 0) {
      const settings = await loadSettings(db, tenantId, bound.projectId);
      const preferences = resolvePreferences(settings.preferences.value);
      return resumeContext({
        turns: [],
        questions: [],
        awaiting: [],
        withApp: false,
        preferenceGuidance: preferenceGuidance(preferences, COORDINATOR),
      });
    }
    const upgraded = await isVersionUpgrade(runId, prior.at(-1));
    const turns = [];
    const addressed = [];
    for (const { runId: priorRunId, address } of prior) {
      if (!address) continue;
      addressed.push({ runId: priorRunId, address });
      turns.push(
        ...(await readDurableConversationTurns({
          repoStore: deps.repoStore,
          address,
          approvalDecisions: "decision",
        })),
      );
    }
    // Never inject retired screens (answered or unanswered) into coordinator resume context.
    const questions = (await earlierRunQuestions(deps.runs, addressed)).filter(
      (question) => !showsScreen(question) || isInstalledScreen(question.asked),
    );
    turns.sort((left, right) => left.at - right.at);
    const actor = { tenantId, principalId: bound.principalId };
    const {
      artifacts: filed,
      preferences,
      preferenceGuidance: guidance,
    } = await artifacts.list(actor, bound.projectId);
    return resumeContext({
      turns,
      questions,
      awaiting: awaitingApproval(filed, preferences).map(
        (artifact) => artifact.title,
      ),
      withApp: filed.some((artifact) => artifact.kind === "app"),
      preferenceGuidance: guidance,
      upgraded,
      filedArtifacts: filed.map(({ title, kind, version }) => ({
        title,
        kind,
        version,
      })),
    });
  }

  return async (c, next) => {
    const tenantId = c.req.param("tenantId");
    const runId = c.req.param("runId");
    if (c.req.method !== "POST" || !tenantId || !runId) return next();
    // The hub's own openings are not the person's words. Answers to open questions arrive as signals.
    let hinting =
      deps.pluginHint !== "off" &&
      hubRequestSession(c.req.raw.headers) === null;
    // A context or settings read that fails must not cost the person their message, and is not hinted.
    let context: Awaited<ReturnType<typeof heldContext>>;
    let plugins: ResolvedPluginSettings = {};
    try {
      const bound = await boundProject(tenantId, runId);
      if (bound) {
        context = await heldContext(tenantId, runId, bound);
        if (hinting) plugins = await projectPluginSettings(db, bound.projectId);
      }
    } catch (error) {
      hinting = false;
      log.error("Resume context unavailable", {
        runId,
        ...requestErrorMetadata(error),
      });
    }
    if (context === undefined && !hinting) return next();
    const body = await readJson(c.req.raw.clone());
    if (!isRecord(body) || typeof body["content"] !== "string") return next();
    let message = body["content"];
    if (hinting) message = withPluginHint(deps.pluginHint, message, plugins);
    if (context === undefined && message === body["content"]) return next();
    const headers = new Headers(c.req.raw.headers);
    headers.delete("content-length");
    c.req.raw = new Request(c.req.raw, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...body,
        content: resumeMessage(context, message),
      }),
    });
    return next();
  };
}
