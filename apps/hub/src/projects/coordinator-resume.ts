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

  async function heldContext(tenantId: string, runId: string) {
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
    if (!bound) return undefined;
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
    for (const { address } of prior)
      if (address)
        turns.push(
          ...(await readDurableConversationTurns({
            repoStore: deps.repoStore,
            address,
            approvalDecisions: "decision",
          })),
        );
    const questions = await earlierRunQuestions(
      deps.runs,
      prior.flatMap(({ runId: priorRunId, address }) =>
        address ? [{ runId: priorRunId, address }] : [],
      ),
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
    });
  }

  return async (c, next) => {
    const tenantId = c.req.param("tenantId");
    const runId = c.req.param("runId");
    if (c.req.method !== "POST" || !tenantId || !runId) return next();
    // A context that cannot be read must not cost the person their message.
    let context: Awaited<ReturnType<typeof heldContext>>;
    try {
      context = await heldContext(tenantId, runId);
    } catch (error) {
      log.error("Resume context unavailable", {
        runId,
        ...requestErrorMetadata(error),
      });
    }
    // The hub's own openings are not the person's words. Answers to open questions arrive as signals.
    const hinting =
      deps.pluginHint !== "off" &&
      hubRequestSession(c.req.raw.headers) === null;
    if (context === undefined && !hinting) return next();
    const body = await readJson(c.req.raw.clone());
    if (!isRecord(body) || typeof body["content"] !== "string") return next();
    const message = hinting
      ? withPluginHint(deps.pluginHint, body["content"])
      : body["content"];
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
