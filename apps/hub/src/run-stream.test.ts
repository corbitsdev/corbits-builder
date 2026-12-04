import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { DB } from "@intx/db";
import { createMiddleware } from "hono/factory";
import type { RequireGrant, TenantEnv } from "@intx/hub-api";
import { createSidecarRouter, findRoutableById } from "@intx/hub-sessions";
import type { InferenceEvent } from "@intx/types/runtime";
import { createAgentActivity } from "./artifacts/activity.ts";
import type { ConversationRepoStore } from "./mail/conversation-turns.ts";
import { createWorkflowRunStreamRoutes, runSteps } from "./run-stream.ts";

const tenantId = "tenant-a";
const runId = "run-a";
const runAddress = "run-a@stream.test";
const sidecarRouter = createSidecarRouter({
  authenticateSidecar: async () => null,
  validateSidecarIdentity: async () => false,
  withExecutableWorkflowRun: async () => false,
  resolveSidecarBindings: async () => [],
});
const activity = createAgentActivity(sidecarRouter.events);

type Routable = Awaited<ReturnType<typeof findRoutableById>>;

const requireGrant: RequireGrant = () =>
  createMiddleware<TenantEnv>(async (c, next) => {
    if (c.get("user") === null || c.get("user") === undefined) {
      return c.json({ error: { code: "unauthorized" } }, 401);
    }
    c.set("tenant", { id: tenantId } as TenantEnv["Variables"]["tenant"]);
    await next();
  });

function appFor(
  findRun: typeof findRoutableById,
  openCommittedReads: ConversationRepoStore["openCommittedReads"] = () => {
    throw new Error("The stream reads no saved conversation.");
  },
) {
  const app = new Hono<TenantEnv>();
  app.use("/api/tenants/:tenantId/*", async (c, next) => {
    const authUser = c.req.header("x-test-user-id");
    c.set(
      "user",
      authUser ? ({ id: authUser } as TenantEnv["Variables"]["user"]) : null,
    );
    await next();
  });
  app.route(
    "/api/tenants/:tenantId",
    createWorkflowRunStreamRoutes({
      db: {} as DB["db"],
      sidecarRouter,
      requireGrant,
      repoStore: { openCommittedReads },
      activity,
      findRun,
    }),
  );
  return app;
}

const findRun: typeof findRoutableById = async (_db, id, tenant) => {
  if (id === runId && tenant === tenantId)
    return {
      address: runAddress,
      status: "running",
      failureMessage: null,
    } as NonNullable<Routable>;
  return undefined;
};

test("rejects an unauthenticated stream and an unknown run", async () => {
  const app = appFor(findRun);
  const unauth = await app.request(
    `/api/tenants/${tenantId}/workflows/runs/${runId}/stream`,
  );
  expect(unauth.status).toBe(401);

  const missing = await app.request(
    `/api/tenants/${tenantId}/workflows/runs/run-missing/stream`,
    {
      headers: { "x-test-user-id": "user-a" },
    },
  );
  expect(missing.status).toBe(404);
});

test("streams live InferenceEvent frames and drops anything else", async () => {
  const app = appFor(findRun);
  const abort = new AbortController();
  const res = await app.request(
    `/api/tenants/${tenantId}/workflows/runs/${runId}/stream`,
    {
      headers: { "x-test-user-id": "user-a" },
      signal: abort.signal,
    },
  );
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");

  if (res.body === null) throw new Error("The stream response has no body.");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const startEvent: InferenceEvent = {
    type: "inference.start",
    seq: 1,
    data: { model: "fixture-model" },
  };
  const deltaEvent: InferenceEvent = {
    type: "inference.text.delta",
    seq: 2,
    data: { token: "Hello", partial: { text: "Hello" } },
  };
  sidecarRouter.dispatchAgentEvent(runAddress, {
    type: "turn.committed",
    data: { turnId: "t1" },
  });
  sidecarRouter.dispatchAgentEvent(runAddress, startEvent);
  sidecarRouter.dispatchAgentEvent(runAddress, deltaEvent);

  let buffer = "";
  const received: unknown[] = [];
  while (received.length < 2) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const lines = block.split("\n");
      const eventLine = lines.find((line) => line.startsWith("event:"));
      const dataLine = lines.find((line) => line.startsWith("data:"));
      if (
        eventLine?.slice("event:".length).trim() === "run" &&
        dataLine !== undefined
      ) {
        received.push(JSON.parse(dataLine.slice("data:".length).trim()));
      }
    }
  }

  abort.abort();
  await reader.cancel();
  expect(received).toEqual([startEvent, deltaEvent]);
});

test("forwards delivered mail and a lost route without mail content", async () => {
  const app = appFor(findRun);
  const abort = new AbortController();
  const res = await app.request(
    `/api/tenants/${tenantId}/workflows/runs/${runId}/stream`,
    {
      headers: { "x-test-user-id": "user-a" },
      signal: abort.signal,
    },
  );
  if (res.body === null) throw new Error("The stream response has no body.");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  sidecarRouter.dispatchAgentEvent(runAddress, {
    type: "mail.delivered",
    data: { id: "mail-invalid", direction: "draft" },
  });
  sidecarRouter.dispatchAgentEvent(runAddress, {
    type: "mail.delivered",
    data: {
      id: "mail-1",
      direction: "inbound",
      subject: "Private",
      body: "Private",
    },
  });
  sidecarRouter.events.emit("sidecar.disconnect", {
    ownedAddresses: ["other@x"],
    allocated: [],
  });
  sidecarRouter.events.emit("sidecar.disconnect", {
    ownedAddresses: [runAddress],
    allocated: [],
  });

  let buffer = "";
  const received: { event: string; data: unknown }[] = [];
  while (received.length < 2) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const lines = block.split("\n");
      const event = lines
        .find((line) => line.startsWith("event:"))
        ?.slice("event:".length)
        .trim();
      const data = lines
        .find((line) => line.startsWith("data:"))
        ?.slice("data:".length)
        .trim();
      if ((event === "mail" || event === "status") && data !== undefined)
        received.push({ event, data: JSON.parse(data) });
    }
  }

  abort.abort();
  await reader.cancel();
  expect(received).toEqual([
    { event: "mail", data: { id: "mail-1", direction: "inbound" } },
    { event: "status", data: { routable: false } },
  ]);
});

test("a saved step carries when it was made and the end of its result", () => {
  const long = `${"x".repeat(5000)}done`;
  const steps = runSteps([
    {
      timestamp: 100,
      content: [
        {
          type: "tool_call",
          id: "call-1",
          name: "run_shell",
          arguments: { command: "bun test" },
        },
        {
          type: "tool_call",
          id: "call-2",
          name: "read_file",
          arguments: { path: "a.ts" },
        },
      ],
    },
    {
      timestamp: 200,
      content: [
        {
          type: "tool_result",
          callId: "call-1",
          content: [{ type: "text", text: long }],
          isError: true,
        },
      ],
    },
  ]);
  expect(steps).toEqual([
    {
      callId: "call-1",
      name: "run_shell",
      arguments: { command: "bun test" },
      at: 100,
      result: { content: long.slice(-4096), isError: true },
    },
    {
      callId: "call-2",
      name: "read_file",
      arguments: { path: "a.ts" },
      at: 100,
    },
  ]);
});

test("a working run's calls in the message it has not saved yet are its steps", async () => {
  const app = appFor(findRun, async () => null);
  const emit = (event: InferenceEvent) =>
    sidecarRouter.events.emit("agent.event", {
      agentAddress: runAddress,
      sessionId: "session-a",
      event,
    });
  emit({
    type: "message.run.started",
    seq: 1,
    data: { messageRunId: "message-run-1", receivedAt: 50 },
  });
  emit({
    type: "inference.done",
    seq: 2,
    data: {
      turn: {
        role: "assistant",
        model: "fixture-model",
        timestamp: 100,
        content: [
          {
            type: "tool_call",
            id: "call-write",
            name: "write_file",
            arguments: { path: "styles.css", content: "body {}" },
          },
          {
            type: "tool_call",
            id: "call-check",
            name: "run_shell",
            arguments: { command: "bun test" },
          },
        ],
      },
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, thinking: 0 },
      source: {
        sourceId: "fixture",
        provider: "fixture",
        model: "fixture-model",
      },
    },
  });
  emit({
    type: "tool.done",
    seq: 3,
    data: { result: { callId: "call-write", content: "Wrote styles.css" } },
  });

  const res = await app.request(
    `/api/tenants/${tenantId}/workflows/runs/${runId}/steps`,
    { headers: { "x-test-user-id": "user-a" } },
  );
  const read: unknown = await res.json();
  expect(read).toEqual({
    status: "running",
    steps: [
      {
        callId: "call-write",
        name: "write_file",
        arguments: { path: "styles.css", content: "body {}" },
        at: 100,
        result: { content: "Wrote styles.css", isError: false },
      },
      {
        callId: "call-check",
        name: "run_shell",
        arguments: { command: "bun test" },
        at: 100,
      },
    ],
  });
});
