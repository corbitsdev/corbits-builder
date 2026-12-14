import { describe, expect, test } from "bun:test";
import {
  GateClosed,
  type GateAnswer,
  type OpenGate,
} from "@corbits-builder/run-control";
import { declineNote } from "../config/decline.ts";
import type { Database } from "../db/index.ts";
import { decideApproval, pendingApprovals } from "./approvals.ts";
import { RequestError } from "../http/errors.ts";
import { fakeRunControl } from "./run-control.testing.ts";

const caller = { id: "u1", tenantId: "t1" };
const toolDefinition = {
  name: "install_packages",
  description: "Installs.",
  inputSchema: {},
};

const approvalGate = (directorRef: string): OpenGate => ({
  runId: "r1",
  directorRef,
  gateId: "g1",
  type: "approval",
  request: {
    kind: "tool-approval",
    toolDefinition,
    toolArguments: { packages: ["left-pad"] },
  },
  openedAt: "2026-12-14T10:00:00.000Z",
});

// The project tenant lookup reads one row.
const database = (projectId: string | undefined) =>
  ({
    db: {
      select: () => ({
        from: () => ({
          where: async () =>
            projectId === undefined ? [] : [{ id: projectId }],
        }),
      }),
    },
  }) as unknown as Database;

function deps(
  gates: OpenGate[],
  answer?: () => Promise<void>,
  readable: (projectId: string) => boolean = () => true,
) {
  const answered: GateAnswer[] = [];
  const grants: [string, string, string][] = [];
  const labelsAsked: unknown[] = [];
  return {
    answered,
    grants,
    labelsAsked,
    deps: {
      db: database("p1"),
      runs: fakeRunControl({
        gates: async (_actor, query) => {
          labelsAsked.push(query.labels);
          return gates;
        },
        status: async () => ({
          runId: "r1",
          rootRunId: "r0",
          directorRef: gates[0]?.directorRef ?? "",
          status: "running",
          waiting: "approval",
          labels: { workspace: "t1", project: "p1" },
          startedAt: "2026-12-14T10:00:00.000Z",
          head: 3,
        }),
        answer: async (_actor, _ref, given) => {
          answered.push(given);
          await answer?.();
        },
      }),
      access: {
        actorFor: async () => ({ principal: "u1", scope: {} }),
        authorizeProject: async (_userId: string, projectId: string) =>
          readable(projectId),
      },
      approvals: {
        grantAlways: async (runId: string, tool: string, userId: string) => {
          grants.push([runId, tool, userId]);
        },
      },
    },
  };
}

describe("approvals", () => {
  test("the project's pending tool approvals, and no other gate", async () => {
    const question: OpenGate = {
      ...approvalGate("coordinator"),
      gateId: "g2",
      type: "answer",
      request: { kind: "question", questions: [] },
    };
    const setup = deps([approvalGate("specialist/coder/coder"), question]);
    const listed = await pendingApprovals(setup.deps, caller);
    expect(setup.labelsAsked).toEqual([{ project: "p1" }]);
    expect(listed).toEqual([
      {
        id: "r1~g1",
        anchorRunId: "r1",
        toolDefinition,
        toolArguments: { packages: ["left-pad"] },
        status: "pending",
        createdAt: "2026-12-14T10:00:00.000Z",
      },
    ]);
  });

  test("a person who may not read the run's project is not listed its approvals", async () => {
    const setup = deps(
      [approvalGate("specialist/coder/coder")],
      undefined,
      () => false,
    );
    expect(await pendingApprovals(setup.deps, caller)).toEqual([]);
  });

  test("approving always grants the tool for the rest of the run", async () => {
    const setup = deps([approvalGate("specialist/coder/coder")]);
    const decided = await decideApproval(
      setup.deps,
      caller,
      "r1~g1",
      "approve",
      {
        scope: "always",
      },
    );
    expect(setup.grants).toEqual([["r1", "install_packages", "u1"]]);
    expect(setup.answered).toEqual([{ decision: "approved" }]);
    expect(decided).toMatchObject({ status: "approved" });
  });

  test("an always approval that is refused grants nothing", async () => {
    const setup = deps([approvalGate("specialist/coder/coder")], async () => {
      throw new GateClosed("rejected by another member");
    });
    await expect(
      decideApproval(setup.deps, caller, "r1~g1", "approve", {
        scope: "always",
      }),
    ).rejects.toMatchObject({ status: 409, code: "approval_not_pending" });
    expect(setup.grants).toEqual([]);
  });

  test("a coordinator's declined ask carries the hub's note; another run's carries the words", async () => {
    const coordinator = deps([approvalGate("coordinator")]);
    await decideApproval(coordinator.deps, caller, "r1~g1", "reject", {
      message: "Not yet.",
    });
    expect(coordinator.answered).toEqual([
      { decision: "denied", reason: declineNote("Not yet.") },
    ]);
    const coder = deps([approvalGate("specialist/coder/coder")]);
    await decideApproval(coder.deps, caller, "r1~g1", "reject", {
      message: "No is-odd.",
    });
    expect(coder.answered).toEqual([
      { decision: "denied", reason: "No is-odd." },
    ]);
  });

  test("an unknown approval is not found and a decided one is not pending", async () => {
    const missing = deps([]);
    await expect(
      decideApproval(missing.deps, caller, "r1~g1", "approve", {}),
    ).rejects.toMatchObject({ status: 404, code: "approval_not_found" });
    const closed = deps([approvalGate("coordinator")], async () => {
      throw new GateClosed("answered");
    });
    const refused = await decideApproval(
      closed.deps,
      caller,
      "r1~g1",
      "approve",
      {},
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(RequestError);
    expect(refused).toMatchObject({
      status: 409,
      code: "approval_not_pending",
    });
  });
});
