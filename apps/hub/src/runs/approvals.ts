import { type } from "arktype";
import { eq } from "drizzle-orm";
import type { Env, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import type { Actor, OpenGate, RunControl } from "@corbits-builder/run-control";
import { gateRefId, parseGateRefId } from "@corbits-builder/schemas/gate";
import { declineNote } from "../config/decline.ts";
import type { Database } from "../db/index.ts";
import { project } from "../db/schema.ts";
import { COORDINATOR } from "../projects/coordinator-role.ts";
import type { HubServices } from "../services.ts";
import { projectOf } from "./labels.ts";
import { actorOf } from "../access/index.ts";
import type { Caller } from "../lib/actor.ts";
import { RequestError } from "../http/errors.ts";
import { security } from "../http/route-parts.ts";
import { renderTenantError } from "../http/refusal.ts";
import { refusalOf } from "./errors.ts";
import { gateRequest, openGate } from "./gates.ts";

type ToolApproval = Extract<
  NonNullable<ReturnType<typeof gateRequest>>,
  { kind: "tool-approval" }
>;

export type ApprovalView = {
  id: string;
  anchorRunId: string;
  toolDefinition: ToolApproval["toolDefinition"];
  toolArguments: ToolApproval["toolArguments"];
  status: "pending" | "approved" | "rejected";
  createdAt: string;
};

const toolApproval = (gate: OpenGate): ToolApproval | undefined => {
  if (gate.type !== "approval") return undefined;
  const request = gateRequest(gate);
  return request?.kind === "tool-approval" ? request : undefined;
};

const pending = (gate: OpenGate, request: ToolApproval): ApprovalView => ({
  id: gateRefId(gate),
  anchorRunId: gate.runId,
  toolDefinition: request.toolDefinition,
  toolArguments: request.toolArguments,
  status: "pending",
  createdAt: gate.openedAt,
});

const Decision = type({
  "+": "reject",
  "scope?": "'once' | 'always'",
  "message?": "string",
});

export type ApprovalDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly access: Pick<HubServices["access"], "actorFor" | "authorizeProject">;
  readonly approvals: Pick<HubServices["approvals"], "grantAlways">;
};

async function projectOfTenant(
  db: Database,
  tenantId: string,
): Promise<string | undefined> {
  const [row] = await db.db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.tenantId, tenantId));
  return row?.id;
}

/**
 * The tool approvals waiting on the person, one page, of the projects they may read. A project is
 * its own tenant, so a project tenant lists its project's; any other tenant lists what the
 * person's scope reaches, which in a workspace spans projects they are no member of.
 */
export async function pendingApprovals(
  deps: ApprovalDeps,
  caller: Caller,
): Promise<ApprovalView[]> {
  const actor = await deps.access.actorFor(caller.id, caller.tenantId);
  const projectId = await projectOfTenant(deps.db, caller.tenantId);
  const gates = await deps.runs.gates(
    actor,
    projectId === undefined ? {} : { labels: { project: projectId } },
  );
  const approvals = gates.flatMap((gate) => {
    const request = toolApproval(gate);
    return request === undefined ? [] : [{ gate, request }];
  });
  const projectOfRun = new Map(
    await Promise.all(
      [...new Set(approvals.map(({ gate }) => gate.runId))].map(
        async (runId) =>
          [runId, projectOf(await deps.runs.status(actor, runId))] as const,
      ),
    ),
  );
  const readable = new Map(
    await Promise.all(
      [...new Set(projectOfRun.values())].map(
        async (project) =>
          [
            project,
            await deps.access.authorizeProject(caller.id, project, "read"),
          ] as const,
      ),
    ),
  );
  return approvals
    .filter(({ gate }) => readable.get(projectOfRun.get(gate.runId) ?? ""))
    .map(({ gate, request }) => pending(gate, request))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

async function openApproval(
  deps: ApprovalDeps,
  actor: Actor,
  approvalId: string,
) {
  const ref = parseGateRefId(approvalId);
  if (ref === undefined) throw new RequestError(404, "approval_not_found");
  const gate = openGate(
    await deps.runs.gates(actor, { runId: ref.runId }),
    ref,
  );
  const request = gate === undefined ? undefined : toolApproval(gate);
  if (gate === undefined || request === undefined)
    throw new RequestError(404, "approval_not_found");
  const record = await deps.runs.status(actor, ref.runId);
  return { ref, gate, request, projectId: projectOf(record) };
}

/**
 * The person's decision on a tool approval. "always" stands for the rest of the run. A
 * coordinator's declined ask carries the hub's note around the person's words, so the coordinator
 * reads it as their answer; any other run gets their words as they are.
 */
export async function decideApproval(
  deps: ApprovalDeps,
  caller: Caller,
  approvalId: string,
  decision: "approve" | "reject",
  given: { scope?: "once" | "always"; message?: string },
): Promise<ApprovalView> {
  const actor = await deps.access.actorFor(caller.id, caller.tenantId);
  try {
    const { ref, gate, request, projectId } = await openApproval(
      deps,
      actor,
      approvalId,
    );
    if (!(await deps.access.authorizeProject(caller.id, projectId, "write")))
      throw new RequestError(403, "approval_refused");
    const scope = given.scope ?? "once";
    if (decision === "approve") {
      await deps.runs.answer(actor, ref, { decision: "approved" });
      // Granted only once the approval is taken: a refused answer, as when another member rejected
      // it first, must not leave the tool allowed for the rest of the run.
      if (scope === "always")
        await deps.approvals.grantAlways(
          ref.runId,
          request.toolDefinition.name,
          caller.id,
        );
    } else {
      const words = given.message?.trim();
      const reason =
        gate.directorRef === COORDINATOR.ref
          ? declineNote(words)
          : words === undefined || words === ""
            ? undefined
            : words;
      await deps.runs.answer(
        actor,
        ref,
        reason === undefined
          ? { decision: "denied" }
          : { decision: "denied", reason },
      );
    }
    return {
      ...pending(gate, request),
      status: decision === "approve" ? "approved" : "rejected",
    };
  } catch (error) {
    const refused = refusalOf(error, "approval_not_found");
    if (refused instanceof RequestError && refused.code === "gate_closed")
      throw new RequestError(409, "approval_not_pending");
    throw refused;
  }
}

/** The approvals routes, mounted under `/api/tenants/:tenantId`. */
export function mountApprovalRoutes<E extends Env>(
  app: Hono<E>,
  deps: ApprovalDeps,
): void {
  app.get(
    "/approvals",
    describeRoute({
      tags: ["Approvals"],
      operationId: "listPendingApprovals",
      description:
        "The tool approvals waiting on the signed-in person: each run's call that waits on their approval, with the tool's definition and the arguments it was called with. A project tenant lists its project's.",
      security,
      responses: { 200: { description: "Pending approvals, one page" } },
    }),
    async (c) => {
      try {
        const data = await pendingApprovals(deps, actorOf(c));
        return c.json({ data, nextCursor: null });
      } catch (error) {
        return renderTenantError(c, refusalOf(error, "not_found"));
      }
    },
  );
  app.post(
    "/approvals/:approvalId/:decision{approve|reject}",
    describeRoute({
      tags: ["Approvals"],
      operationId: "decideApproval",
      description:
        "The signed-in person approves or rejects a call waiting on their approval. Approving with scope always lets the run call that tool without asking again; rejecting may carry a message for the run.",
      security,
      responses: {
        200: { description: "The approval as decided" },
        400: { description: "Invalid decision body" },
        403: { description: "The person may not decide for this project" },
        404: { description: "No pending approval by that id" },
        409: { description: "The approval was already decided" },
      },
    }),
    async (c) => {
      try {
        let raw: unknown = {};
        if ((c.req.header("content-length") ?? "") !== "0") {
          try {
            raw = await c.req.json();
          } catch {
            raw = {};
          }
        }
        const given = Decision(raw);
        if (given instanceof type.errors)
          throw new RequestError(400, "invalid_decision");
        const decided = await decideApproval(
          deps,
          actorOf(c),
          c.req.param("approvalId"),
          c.req.param("decision") === "approve" ? "approve" : "reject",
          given,
        );
        return c.json(decided);
      } catch (error) {
        return renderTenantError(c, error);
      }
    },
  );
}
