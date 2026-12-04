import { and, asc, eq, ne } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { DB } from "@intx/db";
import { workflowRun, workflowRunDispatch } from "@intx/db/schema";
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
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import { earlierRunQuestions } from "../mail/earlier-questions.ts";
import { getLogger } from "@intx/log";
import { requestErrorMetadata } from "../request-error.ts";
import { isRecord, readJson } from "../lib/json.ts";
import { loadSettings } from "../settings/policy.ts";
import { COORDINATOR } from "../workflows/coordinator-role.ts";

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
      .select({ runId: workflowRun.id, address: workflowRun.address })
      .from(projectCoordinator)
      .innerJoin(workflowRun, eq(workflowRun.id, projectCoordinator.runId))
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
    const questions = await earlierRunQuestions(deps.runs, addressed);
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
