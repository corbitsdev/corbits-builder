import { asc, desc, eq, inArray } from "drizzle-orm";
import { zip, type ZipEntry } from "@corbits/zip";
import type { DB } from "@intx/db";
import { inferenceTurn, turnPart, workflowRun } from "@intx/db/schema";
import {
  WORKFLOW_RUN_REF,
  workflowRunRepoIdForAddress,
  type WorkflowRunReader,
} from "@intx/hub-sessions";
import { getLogger } from "@intx/log";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { outbox, project } from "../db/schema.ts";
import type { Actor } from "../lib/actor.ts";
import {
  readCommittedTurns,
  type ConversationRepoStore,
} from "../mail/conversation-turns.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { ProjectError } from "../projects/errors.ts";
import { createProjectService } from "../projects/service.ts";
import { requestErrorMetadata } from "../request-error.ts";
import { createRedactor } from "./redact.ts";

const log = getLogger(["corbits-builder", "hub", "diagnostics"]);

export type Diagnostics = ReturnType<typeof createDiagnostics>;

export function createDiagnostics(deps: {
  db: DB["db"];
  runs: WorkflowRunReader;
  repoStore: ConversationRepoStore;
}) {
  const { db } = deps;
  const projects = createProjectService(db);

  async function privateValues(projectId: string): Promise<unknown[]> {
    const [row] = await db
      .select({ values: project.values })
      .from(project)
      .where(eq(project.id, projectId));
    if (row === undefined) throw new ProjectError(404, "project_not_found");
    const kept: unknown[] = [];
    for (const [name, value] of Object.entries(row.values)) {
      const declared = CATALOG.values.get(name);
      // A value no installed plugin declares cannot be shown to be public, so it is kept out too.
      if (declared === undefined || declared.private) kept.push(value);
    }
    return kept;
  }

  // A run gets its address, and with it a log, once it is placed.
  async function readRun(runId: string, address: string | null) {
    if (address === null) return { readable: true, events: [], turns: [] };
    try {
      return {
        readable: true,
        events: await deps.runs.readRunEvents(
          workflowRunRepoIdForAddress(address),
          WORKFLOW_RUN_REF,
          runId,
        ),
        turns: await readCommittedTurns(deps.repoStore, address),
      };
    } catch (error) {
      // One damaged run log must not cost the person the rest of the diagnostics.
      const { errorType, errorLocations } = requestErrorMetadata(error);
      log.error("Run log unreadable for diagnostics", {
        runId,
        errorType,
        errorLocations,
      });
      return { readable: false, events: [], turns: [] };
    }
  }

  // Interchange's own record of each model turn the run's agents took, with its parts in order.
  async function inferenceTurns(runId: string) {
    const turns = await db
      .select()
      .from(inferenceTurn)
      .where(eq(inferenceTurn.runId, runId))
      .orderBy(asc(inferenceTurn.startedAt), asc(inferenceTurn.id));
    if (turns.length === 0) return [];
    const parts = await db
      .select()
      .from(turnPart)
      .where(
        inArray(
          turnPart.turnId,
          turns.map((turn) => turn.id),
        ),
      )
      .orderBy(asc(turnPart.ordinal));
    return turns.map((turn) => ({
      turnId: turn.id,
      sessionId: turn.sessionId,
      model: turn.model,
      status: turn.status,
      startedAt: turn.startedAt.toISOString(),
      endedAt: turn.endedAt?.toISOString() ?? null,
      parts: parts
        .filter((part) => part.turnId === turn.id)
        .map((part) => ({
          type: part.type,
          content: part.content,
          metadata: part.metadata,
          ordinal: part.ordinal,
        })),
    }));
  }

  async function allRuns(tenantId: string) {
    const rows = await db
      .select()
      .from(workflowRun)
      .where(eq(workflowRun.tenantId, tenantId))
      .orderBy(desc(workflowRun.createdAt), desc(workflowRun.id));
    const runs = [];
    for (const row of rows) {
      const { events, turns, readable } = await readRun(row.id, row.address);
      runs.push({
        runId: row.id,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        endedAt: row.endedAt?.toISOString() ?? null,
        failureCode: row.failureCode,
        failureMessage: row.failureMessage,
        readable,
        events,
        turns,
        inferenceTurns: await inferenceTurns(row.id),
      });
    }
    return runs;
  }

  // Payloads stay out, as on the project's audit page.
  async function allAudit(projectId: string) {
    const rows = await db
      .select({
        id: outbox.id,
        eventType: outbox.eventType,
        occurredAt: outbox.occurredAt,
      })
      .from(outbox)
      .where(eq(outbox.projectId, projectId))
      .orderBy(desc(outbox.occurredAt), desc(outbox.id));
    return rows.map((row) => ({
      id: row.id,
      eventType: row.eventType,
      occurredAt: row.occurredAt.toISOString(),
    }));
  }

  return {
    /**
     * A zip of one redacted JSON file for each project the person reads in the workspace: all
     * runs with their logs, saved turns and inference turns, and all audit events.
     */
    async archive(workspace: Actor, userId: string) {
      const listed = await projects.list(workspace, userId, "all");
      const entries: ZipEntry[] = [];
      for (const { projectId, tenantId, title } of listed.projects) {
        const redact = createRedactor(await privateValues(projectId));
        const diagnostics = {
          projectId,
          title,
          runs: await allRuns(tenantId),
          audit: await allAudit(projectId),
        };
        entries.push({
          path: `projects/${projectId}.json`,
          data: JSON.stringify(redact(diagnostics), null, 2),
        });
      }
      const day = new Date().toISOString().slice(0, 10);
      return {
        filename: `${downloadName("diagnostics", [day])}.zip`,
        archive: await zip(entries),
      };
    },
  };
}
