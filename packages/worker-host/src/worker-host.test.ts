import { afterEach, describe, expect, test } from "bun:test";
import type {
  AgentAdapters,
  AgentDirector,
  RunRef,
} from "@corbits-builder/agent-runtime";
import type { ProviderBinding } from "@corbits-builder/inference-providers";
import { scriptedProvider } from "@corbits-builder/inference-providers/testing";
import { defineAgent, extend } from "@corbits-experimental/core";
import { createInboxMemory } from "@corbits-experimental/core-adapter-inbox-memory";
import {
  callTool,
  type InferenceRequest,
  type ScriptedReply,
} from "@corbits-experimental/core-adapter-inference-scripted";
import { defineTool, type Tool } from "@corbits-experimental/core-adapter-kit";
import { createLeaseMemory } from "@corbits-experimental/core-adapter-lease-memory";
import { createLogStoreMemory } from "@corbits-experimental/core-adapter-log-store-memory";
import {
  createHubClient,
  type HubClient,
} from "@corbits-experimental/core-client";
import { createHub, type Hub } from "@corbits-experimental/core-hub";
import {
  jsonRef,
  type Command,
  type Director,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { composeWorkerHost, type WorkerSeam } from "./compose.ts";
import { echoMcpServer } from "./fixtures/echo-mcp-server.ts";
import type {
  InferenceDeltaFrame,
  McpServerSpec,
  PolicyRequest,
  PolicyVerdict,
  WorkerHost,
} from "./contract.ts";

const OPERATOR = { id: "pat", token: "operator-token" };
const EXECUTOR = { id: "worker", token: "executor-token" };
const LABELS = { workspace: "tenant-1", project: "project-1" };
const CHILD_RUN_ID = "r-child-1";

// A director stands for agent-runtime's: its Core director and the Core tools the worker's tools
// port serves.
type FakeDirector = AgentDirector & {
  readonly core: Director;
  readonly coreTools: readonly Tool[];
};

function fakeDirector(
  core: Director,
  coreTools: readonly Tool[],
): FakeDirector {
  return { ref: core.ref, hash: core.hash, core, coreTools };
}

const fake = (director: AgentDirector): FakeDirector =>
  director as FakeDirector;

const noAdapters: AgentAdapters = {
  finishChecks: () => Promise.resolve({ accessRefused: false, holds: [] }),
  boundModel: () =>
    Promise.resolve({
      kind: "anthropic",
      model: "scripted",
      contextTokens: 200_000,
      softCapTokens: 150_000,
      cacheTtlMs: 300_000,
    }),
};

const bindingFor = (sourceId: string): ProviderBinding => ({
  kind: "anthropic",
  model: `scripted-${sourceId}`,
  credential: { type: "none" },
  limits: { contextTokens: 200_000, maxOutputTokens: 8_000 },
  timeouts: { totalMs: 60_000, inactivityMs: 30_000 },
  retry: { backoffMs: [], budgetMs: 0, maxRetryAfterMs: 0 },
  resample: { attempts: 0, repetitionRatio: 1 },
});

type Harness = {
  readonly hub: Hub;
  readonly client: HubClient;
  readonly host: WorkerHost;
  readonly bound: { run: RunRef; sourceId: string }[];
  readonly providers: ProviderBinding[];
  readonly asked: PolicyRequest[];
  readonly frames: InferenceDeltaFrame[];
  readonly servers: RunRef[];
  readonly errors: unknown[];
};

// A hub is disposed by the harness that made it, after every host a later harness put on it.
const opened: { readonly host: WorkerHost; readonly hub?: Hub }[] = [];

afterEach(async () => {
  for (const { host, hub } of opened.splice(0).reverse()) {
    await host[Symbol.asyncDispose]();
    await hub?.[Symbol.asyncDispose]();
  }
});

function harness(options: {
  readonly directors: readonly FakeDirector[];
  readonly script: (request: InferenceRequest) => ScriptedReply;
  readonly decide?: (request: PolicyRequest) => PolicyVerdict;
  readonly mcp?: readonly McpServerSpec[];
  /** A hub an earlier harness made, to put a second worker host on it. */
  readonly hub?: Hub;
}): Harness {
  const hub =
    options.hub ??
    createHub({
      ports: {
        logStore: createLogStoreMemory(),
        lease: createLeaseMemory(),
        inbox: createInboxMemory(),
      },
      tokens: {
        operator: [OPERATOR],
        executor: [{ ...EXECUTOR, serves: ["*"] }],
      },
    });
  const client = createHubClient(hub.connect(OPERATOR.token));
  const connected = hub.connect(EXECUTOR.token);
  const recorded: Omit<Harness, "hub" | "client" | "host"> = {
    bound: [],
    providers: [],
    asked: [],
    frames: [],
    servers: [],
    errors: [],
  };
  const seam: WorkerSeam = {
    coreDirector: (director) => fake(director).core,
    coreTools: (director) => fake(director).coreTools,
    moduleAdapters: () => ({}),
    createProvider: (binding) => {
      recorded.providers.push(binding);
      return scriptedProvider(options.script);
    },
  };
  const host = composeWorkerHost(
    {
      endpoint: connected,
      directors: options.directors,
      models: {
        bind: (run, source) => {
          recorded.bound.push({ run, sourceId: source.sourceId });
          return Promise.resolve(bindingFor(source.sourceId));
        },
      },
      policy: {
        decide: (request) => {
          recorded.asked.push(request);
          return Promise.resolve(
            options.decide?.(request) ?? { decision: "allow" },
          );
        },
      },
      deltas: { publish: (frame) => void recorded.frames.push(frame) },
      adapters: noAdapters,
      mcp: {
        servers: (run) => {
          recorded.servers.push(run);
          return Promise.resolve(options.mcp ?? []);
        },
      },
      concurrency: 4,
      lingerMs: 0,
      onError: (error) => void recorded.errors.push(error),
    },
    seam,
  );
  opened.push(options.hub === undefined ? { host, hub } : { host });
  return { hub, client, host, ...recorded };
}

async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await Bun.sleep(20);
  }
}

const textOf = (turn: Turn | undefined): string =>
  (turn?.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");

const assistantTurns = (request: InferenceRequest): number =>
  request.turns.filter((turn) => turn.role === "assistant").length;

const toolResults = (request: InferenceRequest): number =>
  request.turns
    .flatMap((turn) => turn.content)
    .filter((block) => block.type === "tool_result").length;

const systemPromptOf = (request: InferenceRequest): string =>
  request.options?.systemPrompt ?? "";

// agent-runtime's `delegation` layer at its smallest: a tool result's `detail` names the children
// to start, and one `child.spawned` is appended for each the run does not hold yet.
const SPAWNS = type({
  result: {
    detail: type({
      childRunId: "string",
      ref: "string",
      content: "string",
      "conversation?": "object[]",
    }).array(),
  },
});

function delegating(agent: Director): Director {
  return extend(agent, {
    id: "delegation",
    decide: ({ state, cause, inner }) => {
      const spawned: Command[] = [];
      if (
        cause.type === "outcome" &&
        cause.intent.kind === "intent.tools.run" &&
        cause.event.data.result.ok
      ) {
        const settled = SPAWNS(cause.event.data.result.output);
        if (!(settled instanceof type.errors))
          for (const spawn of settled.result.detail)
            if (state.children[spawn.childRunId] === undefined)
              spawned.push({
                type: "append",
                event: {
                  kind: "child.spawned",
                  data: {
                    childRunId: spawn.childRunId,
                    directorRef: spawn.ref,
                    input: jsonRef(
                      spawn.conversation === undefined
                        ? spawn.content
                        : {
                            content: spawn.content,
                            conversation: spawn.conversation,
                          },
                    ),
                  },
                },
              });
      }
      return [...spawned, ...inner(cause)];
    },
  });
}

describe("createWorkerHost", () => {
  test("runs a delegation through an approval gate and an answer gate", async () => {
    const specialistCore = defineAgent({
      id: "specialist-web-coder",
      systemPrompt: "Build what you are asked.",
      source: { sourceId: "role/coder" },
    });
    const specialist = fakeDirector(specialistCore, [
      defineTool({
        name: "deploy",
        description: "Deploy the app.",
        inputSchema: { type: "object" },
        handler: () => "Deployed.",
      }),
      defineTool({
        name: "question",
        description: "Ask the person.",
        inputSchema: { type: "object" },
        handler: () => ({
          pending: { request: { kind: "question", text: "Colour?" } },
        }),
      }),
    ]);
    const coordinator = fakeDirector(
      delegating(
        defineAgent({
          id: "coordinator",
          systemPrompt: "Delegate the build.",
          source: { sourceId: "coordinator" },
          conversation: "open",
        }),
      ),
      [
        defineTool({
          name: "execute",
          description: "Start a specialist.",
          inputSchema: { type: "object" },
          handler: () => ({
            content: "Started.",
            detail: [
              {
                childRunId: CHILD_RUN_ID,
                ref: specialist.ref,
                content: "Build the app.",
              },
            ],
          }),
        }),
      ],
    );
    const specialistAsked: InferenceRequest[] = [];
    const approvalRequest = { kind: "tool-approval", tool: "deploy" };
    const h = harness({
      directors: [coordinator, specialist],
      script: (request) => {
        if (systemPromptOf(request) === "Build what you are asked.") {
          specialistAsked.push(request);
          return (
            [callTool("deploy", { target: "prod" }), callTool("question")][
              toolResults(request)
            ] ?? "Done."
          );
        }
        return (
          [callTool("execute"), "Started."][assistantTurns(request)] ??
          "Finished."
        );
      },
      decide: ({ call }) =>
        call.name === "deploy"
          ? {
              decision: "ask",
              request: approvalRequest,
              reason: "deploys need a person",
            }
          : { decision: "allow" },
    });

    const runId = await h.client.start(coordinator.ref, {
      input: "Build it.",
      labels: LABELS,
    });

    const [approval] = await until(
      () => h.client.gates({ labels: LABELS }),
      (gates) => gates.some((gate) => gate.type === "approval"),
    );
    expect(approval).toMatchObject({
      runId: CHILD_RUN_ID,
      type: "approval",
      request: approvalRequest,
      reason: "deploys need a person",
    });
    await h.client.answer(approval, { decision: "approved" });

    const [question] = await until(
      () => h.client.gates({ labels: LABELS }),
      (gates) => gates.some((gate) => gate.type === "answer"),
    );
    expect(question).toMatchObject({
      runId: CHILD_RUN_ID,
      request: { kind: "question", text: "Colour?" },
    });
    await h.client.answer(question, { content: "Blue." });

    const finished = await until(
      () => h.client.state(runId),
      (report) =>
        textOf(report.state.conversation.at(-1)?.turn) === "Finished.",
    );
    const child = await h.client.state(CHILD_RUN_ID);
    expect(child.status).toBe("completed");
    expect(finished.state.children[CHILD_RUN_ID]).toMatchObject({
      status: "completed",
    });

    // The policy is asked for every tool call, with the run and the call's arguments.
    expect(h.asked.map(({ call }) => call.name)).toEqual([
      "execute",
      "deploy",
      "question",
    ]);
    const deploy = h.asked[1];
    expect(deploy).toMatchObject({
      run: {
        runId: CHILD_RUN_ID,
        parentRunId: runId,
        directorRef: specialist.ref,
        labels: LABELS,
      },
      call: { name: "deploy", arguments: { target: "prod" } },
    });
    expect(deploy?.call.id).not.toBe("");

    // The answer gate's answer is the question's result.
    expect(JSON.stringify(specialistAsked.at(-1)?.turns)).toContain("Blue.");

    // Each call binds the run's logical source; the provider gets that binding.
    expect(
      new Set(h.bound.map(({ run, sourceId }) => `${run.runId}:${sourceId}`)),
    ).toEqual(new Set([`${runId}:coordinator`, `${CHILD_RUN_ID}:role/coder`]));
    expect(h.providers.map((binding) => binding.model)).toContain(
      "scripted-role/coder",
    );

    // Deltas reach the sink per model call, with ordinals rising from 0.
    const coordinatorFrames = h.frames.filter((frame) => frame.runId === runId);
    expect(coordinatorFrames.flatMap((frame) => frame.deltas)).toContainEqual({
      type: "text",
      text: "Finished.",
    });
    expect(
      h.frames
        .flatMap((frame) => frame.deltas)
        .some(
          (delta) => delta.type === "tool_call" && delta.name === "execute",
        ),
    ).toBe(true);
    const byIntent = Map.groupBy(
      h.frames,
      (frame) => `${frame.runId}/${frame.intentId}`,
    );
    for (const frames of byIntent.values()) {
      expect(frames.map((frame) => frame.ordinal)).toEqual(
        frames.map((_, index) => index),
      );
    }
    expect(h.errors).toEqual([]);
  });

  test("offers a run's MCP tools under the server's prefix and connects again each cycle", async () => {
    const agent = fakeDirector(
      defineAgent({
        id: "researcher",
        systemPrompt: "Search.",
        source: { sourceId: "role/researcher" },
        conversation: "open",
      }),
      [],
    );
    const offered: string[][] = [];
    using echo = echoMcpServer();
    const h = harness({
      directors: [agent],
      script: (request) => {
        offered.push(request.tools.map((tool) => tool.name));
        const last = request.turns.at(-1);
        return last?.content.some((block) => block.type === "tool_result")
          ? "Found it."
          : callTool("search__echo", { text: "hi" });
      },
      mcp: [{ name: "search", url: echo.url }],
    });

    const runId = await h.client.start(agent.ref, {
      input: "Look it up.",
      labels: LABELS,
    });
    const first = await until(
      () => h.client.state(runId),
      (report) => report.waitingOn === "message",
    );
    expect(offered[0]).toEqual(["search__echo"]);
    expect(JSON.stringify(first.state.conversation)).toContain("echo: hi");
    expect(h.servers).toHaveLength(1);

    await h.client.send(runId, "Again.");
    await until(
      () => h.client.state(runId),
      (report) =>
        report.waitingOn === "message" &&
        report.state.conversation.filter((entry) =>
          textOf(entry.turn).includes("Found it."),
        ).length === 2,
    );
    expect(h.servers).toHaveLength(2);
    expect(h.servers[0]).toMatchObject({ runId, labels: LABELS });
    expect(h.errors).toEqual([]);
  });

  test("takes over a run started under another hash of a director's ref", async () => {
    const version = (systemPrompt: string) =>
      fakeDirector(
        defineAgent({
          id: "takeover",
          systemPrompt,
          source: { sourceId: "coordinator" },
          conversation: "open",
        }),
        [],
      );
    const before = version("Version one.");
    const after = version("Version two.");
    expect(after.ref).toBe(before.ref);
    expect(after.hash).not.toBe(before.hash);
    const first = harness({ directors: [before], script: () => "From one." });
    const runId = await first.client.start(before.ref, {
      input: "Hello.",
      labels: LABELS,
    });
    await until(
      () => first.client.state(runId),
      (report) => report.waitingOn === "message",
    );
    await first.host[Symbol.asyncDispose]();

    const asked: string[] = [];
    const second = harness({
      hub: first.hub,
      directors: [after],
      script: (request) => {
        asked.push(systemPromptOf(request));
        return "From two.";
      },
    });
    await second.client.send(runId, "Again.");
    const taken = await until(
      () => second.client.state(runId),
      (report) =>
        textOf(report.state.conversation.at(-1)?.turn) === "From two.",
    );

    expect(asked).toEqual(["Version two."]);
    expect(taken.state.status.directorHash).toBe(after.hash);
  });

  test("opens a child on the turns its spawn carries, then its input", async () => {
    const at = new Date().toISOString();
    const earlier: Turn[] = [
      {
        role: "user",
        content: [{ type: "text", text: "Write a tagline." }],
        at,
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "Boil water with sunshine." }],
        at,
      },
    ];
    const writer = fakeDirector(
      defineAgent({
        id: "writer",
        systemPrompt: "Write what you are asked.",
        source: { sourceId: "role/writer" },
      }),
      [],
    );
    const coordinator = fakeDirector(
      delegating(
        defineAgent({
          id: "coordinator",
          systemPrompt: "Resume the writer.",
          source: { sourceId: "coordinator" },
          conversation: "open",
        }),
      ),
      [
        defineTool({
          name: "execute",
          description: "Start a specialist.",
          inputSchema: { type: "object" },
          handler: () => ({
            content: "Started.",
            detail: [
              {
                childRunId: CHILD_RUN_ID,
                ref: writer.ref,
                content: "Make it shorter.",
                conversation: earlier,
              },
            ],
          }),
        }),
      ],
    );
    const writerAsked: InferenceRequest[] = [];
    const h = harness({
      directors: [coordinator, writer],
      script: (request) => {
        if (systemPromptOf(request) === "Write what you are asked.") {
          writerAsked.push(request);
          return "Sun-boiled water.";
        }
        return (
          [callTool("execute"), "Resumed."][assistantTurns(request)] ?? "Noted."
        );
      },
    });

    await h.client.start(coordinator.ref, {
      input: "Shorter, please.",
      labels: LABELS,
    });
    const child = await until(
      () => h.client.state(CHILD_RUN_ID).catch(() => undefined),
      (report) => report?.status === "completed",
    );

    expect(
      child?.state.conversation.map((entry) => textOf(entry.turn)),
    ).toEqual([
      "Write a tagline.",
      "Boil water with sunshine.",
      "Make it shorter.",
      "Sun-boiled water.",
    ]);
    expect(writerAsked).toHaveLength(1);
  });
});
