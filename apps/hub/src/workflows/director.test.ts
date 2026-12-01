import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createCapabilities } from "@intx/inference";
import type {
  ConversationTurn,
  InferenceError,
  ReactorAction,
  ReactorDirector,
  ReactorInboundEvent,
  ReactorState,
  RetryPolicy,
  ToolCall,
} from "@intx/types/runtime";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import { fileDesignOption } from "../artifacts/design-tools.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  CHECK_DESIGN_TOOL,
  createDesignSubmission,
} from "../builds/design-submission.ts";
import { designCheckRunning } from "../config/design.ts";
import { COORDINATOR_NOTE_LEAD } from "@corbits-builder/schemas/native-specialist";
import { MODEL_FAILURE_REPLIES } from "../config/models.ts";
import { REPETITION_ABORT } from "../inference/repetition.ts";
import { trimHistory } from "./compaction.ts";
import { END_BLOCKED_RUN, REPORT_BLOCKED } from "./blocked.ts";
import { compactingDirector, finishCheckFailureStreak } from "./director.ts";

const director = (
  replyOnFailure: boolean,
  timeouts: { totalTimeoutMs?: number } = {},
) =>
  compactingDirector("@corbits-builder/test").factory(
    { contextWindow: 200_000, compactAt: 0.8, replyOnFailure, timeouts },
    {} as never,
    { systemPrompt: "", toolDefinitions: [], compactorNames: [] },
  ) as ReactorDirector;

const state: ReactorState = {
  turns: [],
  activeForks: [],
  pendingOperations: [],
  activeGates: [],
  tokenUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, thinking: 0 },
  lastCycleUsage: null,
  lastCycleSource: null,
  sessionId: "session",
};

const decide = async (subject: ReactorDirector, event: ReactorInboundEvent) => {
  const actions = await subject.decide(event, state, createCapabilities());
  return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
};

const failed = (error: InferenceError): ReactorInboundEvent => ({
  type: "inference.error",
  error,
  partial: { text: "" },
});

const retryPolicy = (actions: ReactorAction[]): RetryPolicy => {
  const infer = actions.find((action) => action.type === "infer");
  const policy =
    infer?.type === "infer" ? infer.options?.retryPolicy : undefined;
  if (!policy) throw new Error("infer_without_retry_policy");
  return policy;
};

test("every inference carries the source's total timeout, and none without one", async () => {
  const events: ReactorInboundEvent[] = [
    {
      type: "message.received",
      message: { role: "user", content: [{ type: "text", text: "hi" }] },
    } as never,
    failed({ category: "protocol_mismatch", message: `${REPETITION_ABORT} x` }),
  ];
  for (const event of events) {
    const timed = (
      await decide(director(false, { totalTimeoutMs: 900_000 }), event)
    ).filter((action) => action.type === "infer");
    const untimed = (await decide(director(false), event)).filter(
      (action) => action.type === "infer",
    );
    expect(timed.length).toBeGreaterThan(0);
    expect(untimed.length).toBeGreaterThan(0);
    for (const action of timed)
      expect(action.options?.totalTimeoutMs).toBe(900_000);
    for (const action of untimed)
      expect(action.options).not.toHaveProperty("totalTimeoutMs");
  }
});

const overloaded: InferenceError = {
  category: "retryable",
  message: "overloaded",
  statusCode: 529,
};

test("every inference retries a busy model on a bounded backoff", async () => {
  const subject = director(false);
  const policies = [
    retryPolicy(
      await decide(subject, {
        type: "reactor.gate.cleared",
        gateId: "gate",
        reason: "resolved",
      }),
    ),
    retryPolicy(
      await decide(
        subject,
        failed({
          category: "protocol_mismatch",
          message: `${REPETITION_ABORT} repeated`,
        }),
      ),
    ),
  ];
  const timeout: InferenceError = { category: "timeout", message: "stall" };
  const quota = (retryAfterMs: number): InferenceError => ({
    category: "quota_exhausted",
    message: "rate limited",
    retryAfterMs,
  });
  for (const policy of policies) {
    const decision = (error: InferenceError, attempt: number, elapsedMs = 0) =>
      policy({ error, attempt, elapsedMs });
    expect(
      await Promise.all([
        decision(overloaded, 1),
        decision(overloaded, 2),
        decision(overloaded, 3),
        decision(overloaded, 4),
        decision(overloaded, 2, 6 * 60_000),
        decision(timeout, 1, 10 * 60_000),
        decision(timeout, 2),
        decision(quota(45_000), 1),
        decision(quota(90_000), 1),
        decision({ category: "fatal", message: "bad request" }, 1),
      ]),
    ).toEqual([
      { kind: "retry", delayMs: 2_000 },
      { kind: "retry", delayMs: 8_000 },
      { kind: "retry", delayMs: 30_000 },
      { kind: "abort" },
      { kind: "abort" },
      { kind: "retry", delayMs: 2_000 },
      { kind: "abort" },
      { kind: "retry", delayMs: 45_000 },
      { kind: "abort" },
      { kind: "abort" },
    ]);
  }
});

test("a model error that outlasts the retries fails a specialist", async () => {
  await expect(decide(director(false), failed(overloaded))).rejects.toThrow(
    "model_unavailable",
  );
});

test("a coordinator whose model keeps repeating itself says so, not that its provider failed", async () => {
  const subject = director(true);
  const repeated = failed({
    category: "protocol_mismatch",
    message: `${REPETITION_ABORT} repeated`,
  });
  await decide(subject, repeated);
  await decide(subject, repeated);
  const reply = (await decide(subject, repeated)).find(
    (action) => action.type === "reply",
  );
  expect(reply?.type === "reply" ? reply.content : "").toBe(
    MODEL_FAILURE_REPLIES.repeated,
  );
});

test.each([
  [403, "credential_failure", "credential_failure"],
  [529, "retryable", "retryable"],
] as const)(
  "a coordinator's failed model call (%d %s) gets the %s reply",
  async (statusCode, category, failure) => {
    const reply = (
      await decide(
        director(true),
        failed({ category, message: "invalid api key", statusCode }),
      )
    ).find((action) => action.type === "reply");
    expect(reply?.type === "reply" ? reply.content : "").toBe(
      MODEL_FAILURE_REPLIES[failure],
    );
  },
);

test("a refused model is still a specialist's reply, not a rejected sign-in", async () => {
  const refused: InferenceError = {
    category: "credential_failure",
    message: "invalid api key",
    statusCode: 403,
  };
  const reply = (await decide(director(false), failed(refused))).find(
    (action) => action.type === "reply",
  );
  expect(reply?.type === "reply" ? reply.content : "").toContain(
    "invalid api key",
  );
});

test("a turn with two calls that wait on the person ends with a result for each", async () => {
  const subject = compactingDirector("@corbits-builder/test").factory(
    {
      contextWindow: 200_000,
      compactAt: 0.8,
      asks: ["install_packages"],
      timeouts: {},
    },
    {} as never,
    { systemPrompt: "", toolDefinitions: [], compactorNames: [] },
  ) as ReactorDirector;
  const installHono = {
    id: "a",
    name: "install_packages",
    arguments: { packages: ["hono"] },
  };
  const installZod = {
    id: "b",
    name: "install_packages",
    arguments: { packages: ["zod"] },
  };
  const report = { id: "c", name: "report_values", arguments: {} };
  const turnOf = (calls: ToolCall[]) => ({
    role: "assistant" as const,
    model: "gpt-5",
    content: calls.map((call) => ({
      type: "tool_call" as const,
      id: call.id,
      name: call.name,
      arguments: call.arguments,
    })),
    timestamp: 1,
  });
  const inferred = (turn: ReturnType<typeof turnOf>): ReactorInboundEvent => ({
    type: "inference.done",
    turn,
    usage: state.tokenUsage,
    source: { sourceId: "openai", provider: "openai", model: "gpt-5" },
  });
  // A turn with at most one call that asks runs all its calls together, as before.
  const single = turnOf([installHono, report]);
  const together = await subject.decide(
    inferred(single),
    { ...state, turns: [single] },
    createCapabilities(),
  );
  expect(
    (Array.isArray(together) ? together : [together]).flatMap((action) =>
      action.type === "execute_tools" ? action.calls : [],
    ),
  ).toEqual([installHono, report]);

  const turn = turnOf([installHono, installZod, report]);
  const turns: ConversationTurn[] = [
    {
      role: "user",
      content: [{ type: "text", text: "Build it." }],
      timestamp: 0,
    },
    turn,
  ];
  const decideOn = async (event: ReactorInboundEvent) => {
    const actions = await subject.decide(
      event,
      { ...state, turns },
      createCapabilities(),
    );
    return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
  };
  const dispatched = (actions: ReactorAction[]) =>
    actions.flatMap((action) =>
      action.type === "execute_tools" ? action.calls : [],
    );
  const answer = (id: string) => {
    turns.push({
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: id,
          content: [{ type: "text", text: "ok" }],
        },
      ],
      timestamp: 2,
    });
    return decideOn({
      type: "tool.done",
      result: { callId: id, content: "ok" },
    });
  };

  // Each install parks the run on its own approval, so each is dispatched alone and the next only
  // once the one before it has its result.
  expect(dispatched(await decideOn(inferred(turn)))).toEqual([installHono]);
  expect(
    dispatched(
      await decideOn({ type: "resume.execute_tools", calls: [installHono] }),
    ),
  ).toEqual([installHono]);
  expect(dispatched(await answer("a"))).toEqual([installZod]);
  expect(
    dispatched(
      await decideOn({ type: "resume.execute_tools", calls: [installZod] }),
    ),
  ).toEqual([installZod]);
  expect(dispatched(await answer("b"))).toEqual([report]);
  const last = await answer("c");
  expect(dispatched(last)).toEqual([]);
  expect(last.some((action) => action.type === "infer")).toBe(true);
});

test("a model call that hits a time limit fails a specialist as a timeout naming the limit", async () => {
  const limit = "inference call exceeded total timeout (900000 ms wall-clock)";
  await expect(
    decide(director(false), failed({ category: "timeout", message: limit })),
  ).rejects.toThrow(`model_timed_out: ${limit}`);
});

test("designer director holds replies until the latest edits pass check_design and file a design option", async () => {
  const subject = compactingDirector("@corbits-builder/designer-test").factory(
    {
      contextWindow: 200_000,
      compactAt: 0.8,
      checkBeforeDone: CHECK_DESIGN_TOOL,
      fileBeforeDone: true,
    },
    {} as never,
    { systemPrompt: "Base prompt.", toolDefinitions: [], compactorNames: [] },
  ) as ReactorDirector;

  const replyTurn = {
    role: "assistant" as const,
    model: "claude-sonnet-4-6",
    content: [{ type: "text" as const, text: "Done." }],
    timestamp: 1,
  };
  const decideWithTurns = async (
    turns: ConversationTurn[],
    event: ReactorInboundEvent,
  ) => {
    const actions = await subject.decide(
      event,
      { ...state, turns },
      createCapabilities(),
    );
    return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
  };

  // 1. Reply before any check or filing after write_file -> held by checkBeforeDone.
  const uncheckedTurns: ConversationTurn[] = [
    {
      role: "user",
      content: [{ type: "text", text: "Design the app." }],
      timestamp: 0,
    },
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "call-1",
          name: "write_file",
          arguments: { path: "designs/index.html", content: "<h1>App</h1>" },
        },
      ],
      timestamp: 1,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "call-1",
          content: [{ type: "text", text: "wrote designs/index.html" }],
        },
      ],
      timestamp: 2,
    },
    replyTurn,
  ];
  const cycleSource = {
    sourceId: "anthropic",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
  };
  const heldUnchecked = await decideWithTurns(uncheckedTurns, {
    type: "inference.done",
    turn: replyTurn,
    usage: state.tokenUsage,
    source: cycleSource,
  });
  const note1 = heldUnchecked.find((action) => action.type === "compact");
  expect(note1?.type === "compact" ? note1.reason : "").toContain(
    `${CHECK_DESIGN_TOOL} has not run in this task, so the work is not done yet.`,
  );

  // 2. Reply when no files changed yet and no design option was filed -> held by fileBeforeDone.
  const unfiledTurns: ConversationTurn[] = [
    {
      role: "user",
      content: [{ type: "text", text: "Design the app." }],
      timestamp: 0,
    },
    replyTurn,
  ];
  const heldUnfiled = await decideWithTurns(unfiledTurns, {
    type: "inference.done",
    turn: replyTurn,
    usage: state.tokenUsage,
    source: cycleSource,
  });
  const note2 = heldUnfiled.find((action) => action.type === "compact");
  expect(note2?.type === "compact" ? note2.reason : "").toContain(
    "The design option is not filed yet; check_design validates and files it.",
  );

  // 3. Passing check_design that auto-filed the design option -> reply is accepted without extra turn.
  const autoFiledTurns: ConversationTurn[] = [
    ...uncheckedTurns.slice(0, -1),
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "call-check",
          name: CHECK_DESIGN_TOOL,
          arguments: {},
        },
      ],
      timestamp: 3,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "call-check",
          content: [
            {
              type: "text",
              text: 'check passed: served .builder/designs\nFiled design_option: {"artifactId":"design-1","kind":"design_option","version":1,"sha256":"a"}',
            },
          ],
          detail: { checkPassed: true, filed: true },
        },
      ],
      timestamp: 4,
    },
    replyTurn,
  ];
  const accepted = await decideWithTurns(autoFiledTurns, {
    type: "inference.done",
    turn: replyTurn,
    usage: state.tokenUsage,
    source: cycleSource,
  });
  expect(accepted.some((action) => action.type === "reply")).toBe(true);

  // 4. A second check_design in the same turn, refused while the first ran, does not hold the reply.
  const overlappingTurns: ConversationTurn[] = [
    ...uncheckedTurns.slice(0, -1),
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "call-check",
          name: CHECK_DESIGN_TOOL,
          arguments: {},
        },
        {
          type: "tool_call",
          id: "call-check-2",
          name: CHECK_DESIGN_TOOL,
          arguments: {},
        },
      ],
      timestamp: 3,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "call-check",
          content: [{ type: "text", text: "check passed" }],
          detail: { checkPassed: true, filed: true },
        },
        {
          type: "tool_result",
          callId: "call-check-2",
          content: [{ type: "text", text: designCheckRunning }],
        },
      ],
      timestamp: 4,
    },
    replyTurn,
  ];
  const acceptedOverlap = await decideWithTurns(overlappingTurns, {
    type: "inference.done",
    turn: replyTurn,
    usage: state.tokenUsage,
    source: cycleSource,
  });
  expect(acceptedOverlap.some((action) => action.type === "reply")).toBe(true);

  // 5. Filed work's reply carries the screens that show it, as Builder's note after the designer's words.
  const presenting = compactingDirector(
    "@corbits-builder/designer-test",
  ).factory(
    {
      contextWindow: 200_000,
      compactAt: 0.8,
      checkBeforeDone: CHECK_DESIGN_TOOL,
      fileBeforeDone: true,
      presents: "Open the choose screen.",
    },
    {} as never,
    { systemPrompt: "Base prompt.", toolDefinitions: [], compactorNames: [] },
  ) as ReactorDirector;
  const presented = await presenting.decide(
    {
      type: "inference.done",
      turn: replyTurn,
      usage: state.tokenUsage,
      source: cycleSource,
    },
    { ...state, turns: autoFiledTurns },
    createCapabilities(),
  );
  const reply = (Array.isArray(presented) ? presented : [presented]).find(
    (action) => action.type === "reply",
  );
  const [own, note] = (reply?.type === "reply" ? reply.content : "").split(
    COORDINATOR_NOTE_LEAD,
  );
  expect(own).toBe("Done.");
  expect(note).toBe("Open the choose screen.");
});

test("coder director takes a check-app verdict from the result's detail after trimming drops its text", async () => {
  const subject = compactingDirector("@corbits-builder/coder-test").factory(
    { contextWindow: 200_000, compactAt: 0.8, checkBeforeDone: "check-stack" },
    {} as never,
    { systemPrompt: "", toolDefinitions: [], compactorNames: [] },
  ) as ReactorDirector;
  const replyTurn = {
    role: "assistant" as const,
    model: "gpt-5",
    content: [{ type: "text" as const, text: "Done." }],
    timestamp: 5,
  };
  const checked = (
    output: string,
    checkPassed: boolean,
  ): ConversationTurn[] => [
    {
      role: "user",
      content: [{ type: "text", text: "Build the app." }],
      timestamp: 0,
    },
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "call-write",
          name: "write_file",
          arguments: { path: "src/App.tsx", content: "export {}" },
        },
      ],
      timestamp: 1,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "call-write",
          content: [{ type: "text", text: "wrote src/App.tsx" }],
        },
      ],
      timestamp: 2,
    },
    {
      role: "assistant",
      content: [
        {
          type: "tool_call",
          id: "call-check",
          name: "run_shell",
          arguments: { command: "check-app" },
        },
      ],
      timestamp: 3,
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          callId: "call-check",
          content: [{ type: "text", text: output }],
          detail: { checkPassed },
        },
      ],
      timestamp: 4,
    },
  ];
  const decideTrimmed = async (output: string, checkPassed: boolean) => {
    const { output: turns } = await trimHistory(1).apply(
      checked(output, checkPassed),
      { state, trigger: "context" },
    );
    const result = turns
      .flatMap((turn) => turn.content)
      .find(
        (block) =>
          block.type === "tool_result" && block.callId === "call-check",
      );
    expect(JSON.stringify(result)).not.toContain(output.slice(0, 20));
    const actions = await subject.decide(
      {
        type: "inference.done",
        turn: replyTurn,
        usage: state.tokenUsage,
        source: { sourceId: "openai", provider: "openai", model: "gpt-5" },
      },
      { ...state, turns: [...turns, replyTurn] },
      createCapabilities(),
    );
    return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
  };
  const checklist = "\n✓ every page opened with no errors".repeat(40);

  const passed = await decideTrimmed(
    `check passed: built, started, and opened / at 1280 and 390 px with no errors${checklist}`,
    true,
  );
  expect(passed.some((action) => action.type === "reply")).toBe(true);

  const failed = await decideTrimmed(
    `check failed: 1 problem(s) across 1 page(s)${checklist}`,
    false,
  );
  expect(failed.some((action) => action.type === "reply")).toBe(false);
  expect(failed.some((action) => action.type === "compact")).toBe(true);
});

test("coder director never holds a reply that follows a refused access", async () => {
  const subject = () =>
    compactingDirector("@corbits-builder/coder-test").factory(
      {
        contextWindow: 200_000,
        compactAt: 0.8,
        checkBeforeDone: "check-stack",
      },
      {} as never,
      { systemPrompt: "", toolDefinitions: [], compactorNames: [] },
    ) as ReactorDirector;
  const replyTurn = {
    role: "assistant" as const,
    model: "gpt-5",
    content: [{ type: "text" as const, text: "Done." }],
    timestamp: 5,
  };
  const call = (id: string, name: string, args: Record<string, unknown>) => ({
    role: "assistant" as const,
    content: [{ type: "tool_call" as const, id, name, arguments: args }],
    timestamp: 1,
  });
  const result = (callId: string, detail?: unknown) => ({
    role: "user" as const,
    content: [
      {
        type: "tool_result" as const,
        callId,
        content: [{ type: "text" as const, text: "ok" }],
        ...(detail === undefined ? {} : { detail }),
      },
    ],
    timestamp: 2,
  });
  const decideOn = async (
    director: ReactorDirector,
    turns: ConversationTurn[],
    event: ReactorInboundEvent,
  ) => {
    const actions = await director.decide(
      event,
      { ...state, turns: [...turns, replyTurn] },
      createCapabilities(),
    );
    return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
  };
  const replied: ReactorInboundEvent = {
    type: "inference.done",
    turn: replyTurn,
    usage: state.tokenUsage,
    source: { sourceId: "openai", provider: "openai", model: "gpt-5" },
  };
  // A held reply's note, as its compaction carries it, or undefined once it goes out.
  const heldFor = async (
    director: ReactorDirector,
    turns: ConversationTurn[],
  ) => {
    const actions = await decideOn(director, turns, replied);
    if (actions.some((action) => action.type === "reply")) return undefined;
    const compact = actions.find((action) => action.type === "compact");
    return compact?.type === "compact" ? compact.reason : "";
  };

  const editedAfter: ConversationTurn[] = [
    {
      role: "user",
      content: [{ type: "text", text: "Build the app." }],
      timestamp: 0,
    },
    call("check", "run_shell", { command: "check-app" }),
    result("check", { checkPassed: true }),
    call("write", "write_file", { path: "src/App.tsx", content: "" }),
    result("write"),
  ];
  // A refused access ends the job, so its reply goes out whatever would hold it.
  const refused = [
    ...editedAfter,
    call("read", "read_artifact", {}),
    result("read", { accessRefused: true }),
  ];
  expect(await heldFor(subject(), refused)).toBeUndefined();
  // One the agent already wrote past releases nothing later.
  const wrotePast = [
    ...refused,
    call("write2", "write_file", { path: "src/App.tsx", content: "" }),
    result("write2"),
  ];
  expect(await heldFor(subject(), wrotePast)).toContain(
    "Files changed after check-stack last passed",
  );
});

test("a coder's held reply says whether its finish check never ran, failed, or passed before a change", async () => {
  const subject = () =>
    compactingDirector("@corbits-builder/coder-test").factory(
      {
        contextWindow: 200_000,
        compactAt: 0.8,
        checkBeforeDone: "check-stack",
      },
      {} as never,
      { systemPrompt: "", toolDefinitions: [], compactorNames: [] },
    ) as ReactorDirector;
  const replyTurn = {
    role: "assistant" as const,
    model: "gpt-5",
    content: [{ type: "text" as const, text: "Done." }],
    timestamp: 5,
  };
  const call = (id: string, name: string, args: Record<string, unknown>) => ({
    role: "assistant" as const,
    content: [{ type: "tool_call" as const, id, name, arguments: args }],
    timestamp: 1,
  });
  const result = (callId: string, detail?: { checkPassed: boolean }) => ({
    role: "user" as const,
    content: [
      {
        type: "tool_result" as const,
        callId,
        content: [{ type: "text" as const, text: "ok" }],
        ...(detail === undefined ? {} : { detail }),
      },
    ],
    timestamp: 2,
  });
  const task = {
    role: "user" as const,
    content: [{ type: "text" as const, text: "Build the app." }],
    timestamp: 0,
  };
  const write = [
    call("write", "write_file", { path: "src/main.ts", content: "" }),
    result("write"),
  ];
  const check = (checkPassed: boolean) => [
    call("check", "run_shell", { command: "check-stack" }),
    result("check", { checkPassed }),
  ];
  const heldFor = async (turns: ConversationTurn[]) => {
    const actions = await subject().decide(
      {
        type: "inference.done",
        turn: replyTurn,
        usage: state.tokenUsage,
        source: { sourceId: "openai", provider: "openai", model: "gpt-5" },
      },
      { ...state, turns: [task, ...turns, replyTurn] },
      createCapabilities(),
    );
    const list = Array.isArray(actions) ? actions : [actions];
    if (list.some((action) => action.type === "reply")) return undefined;
    const compact = list.find((action) => action.type === "compact");
    return compact?.type === "compact" ? compact.reason : "";
  };

  expect(await heldFor(write)).toContain(
    "check-stack has not run in this task",
  );
  expect(await heldFor([...write, ...check(false)])).toContain(
    "The last check-stack run failed",
  );
  expect(await heldFor([...check(true), ...write])).toContain(
    "Files changed after check-stack last passed",
  );
  const cleaned = [
    ...check(true),
    call("clean", "run_shell", { command: "rm -rf dist" }),
    result("clean"),
  ];
  expect(await heldFor(cleaned)).toContain("Make check-stack your last call");
  expect(await heldFor([...write, ...check(true)])).toBeUndefined();

  // Editing docs or scratch files after a passing finish check does not invalidate it.
  for (const path of [
    "ACCEPTANCE.md",
    "README.md",
    "docs/README.md",
    ".scratch/notes.md",
    "sub/.scratch/todo.txt",
  ]) {
    expect(
      await heldFor([
        ...check(true),
        call("doc", "write_file", { path, content: "" }),
        result("doc"),
      ]),
    ).toBeUndefined();
    expect(
      await heldFor([
        ...check(true),
        call("doc-edit", "edit_file", { path, old: "a", new: "b" }),
        result("doc-edit"),
      ]),
    ).toBeUndefined();
  }

  // Traversal paths, designer files under .builder/, and dist/ edits still invalidate the check.
  for (const path of [
    ".scratch/../src/app.ts",
    "sub/.scratch/../../src/app.ts",
    ".scratch\\..\\src\\app.ts",
    "../README.md",
    ".builder/designs/index.html",
    "dist/index.html",
  ]) {
    expect(
      await heldFor([
        ...check(true),
        call("escape", "write_file", { path, content: "" }),
        result("escape"),
      ]),
    ).toContain("Files changed after check-stack last passed");
  }
});

test("check_design validates DESIGN.md and .dark in styles.css and auto-files the design option on pass", async () => {
  const starter = CATALOG.design!.starter;
  const modernSleek = CATALOG.design!.themes.get("modern-sleek")!;
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "sb-design-autocheck-")),
  );
  try {
    for (const [path, text] of Object.entries(starter)) {
      const target = join(workspace, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    const deployment = {
      source: {
        kind: "asset" as const,
        assetId: "asset",
        package: { format: "tarball" as const },
      },
      entry: "entry",
      pin: "@corbits-builder/designer@1.0.0",
      sourceOfferingIds: ["offering"],
      defaultSourceOfferingId: "offering",
    };
    let postCount = 0;
    const fetch = async (path: string, init: RequestInit) => {
      if (path === "/api/workflow-project-scope")
        return Response.json({
          tenantId: "tenant",
          projectId: "project",
          domain: "example.invalid",
          role: "designer",
          workflows: {
            "writer-product-requirements": deployment,
            "writer-build-plan": deployment,
            "writer-document": deployment,
            reviewer: deployment,
            coder: deployment,
            designer: deployment,
          },
          openNetwork: false,
          firstBuild: false,
          toolchains: { paths: [], dataDir: "/unused" },
          build: {
            assetDirectory: "/assets",
            browserCli: "/browser",
            childPath: "/child",
            dependencyRoots: ["/deps"],
            ripgrepPath: "/rg",
            runtimeVersion: "1.0.0",
          },
        });
      if (path === "/api/tenants/tenant/projects/project/artifacts") {
        postCount += 1;
        const body = JSON.parse(String(init.body)) as { title: string };
        return Response.json({
          artifact: {
            artifactId: "design-1",
            kind: "design_option",
            title: body.title,
            version: postCount,
            sha256: "a".repeat(64),
          },
        });
      }
      return Response.json({ code: "unexpected_route" }, { status: 404 });
    };
    const capabilities = {
      resolve: () => ({ resolve: async () => ({ kind: "http", fetch }) }),
    } as unknown as RuntimeCapabilities;
    const tools = createDesignSubmission(
      workspace,
      async () => ({ exitCode: 0, output: "check passed: opened all screens" }),
      (submission, signal) =>
        fileDesignOption(capabilities, "designer", submission, signal),
    );
    const signal = new AbortController().signal;

    // 1. Starter DESIGN.md with template placeholders fails check_design even when check-app exits 0.
    const placeholderCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(placeholderCheck.detail).toMatchObject({ checkPassed: false });
    expect(placeholderCheck.content).toContain(
      "check failed: invalid_design: DESIGN.md still has",
    );
    expect(postCount).toBe(0);

    // 2. Valid DESIGN.md but styles.css missing .dark fails check_design with the exact token error.
    await writeFile(
      join(workspace, ".builder", "DESIGN.md"),
      modernSleek["DESIGN.md"]!,
    );
    const stylesWithoutDark = modernSleek["designs/styles.css"]!.replace(
      /\.dark\s*\{[^}]*\}/,
      "",
    );
    await writeFile(
      join(workspace, ".builder", "designs", "styles.css"),
      stylesWithoutDark,
    );
    const missingDarkCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(missingDarkCheck.detail).toMatchObject({ checkPassed: false });
    expect(missingDarkCheck.content).toContain(
      "check failed: invalid_design: styles.css has no .dark rule",
    );
    expect(postCount).toBe(0);

    // 3. Restoring valid styles.css makes check_design pass AND auto-file the design option.
    await writeFile(
      join(workspace, ".builder", "designs", "styles.css"),
      modernSleek["designs/styles.css"]!,
    );
    const passedCheck = await tools.run(
      { id: "check", name: CHECK_DESIGN_TOOL, arguments: {} },
      signal,
    );
    expect(passedCheck.detail).toMatchObject({ checkPassed: true });
    expect(passedCheck.content).toContain("check passed:");
    expect(passedCheck.content).toContain("Filed design_option:");
    expect(postCount).toBe(1);

    // 4. Calling check_design on the same unchanged files reuses the filed receipt without a second POST.
    const filedResult = await tools.run(
      { id: "call-file", name: "check_design", arguments: {} },
      signal,
    );
    expect(filedResult.isError).toBeUndefined();
    expect(postCount).toBe(1);
    expect(filedResult).toEqual({
      callId: "call-file",
      content: passedCheck.content,
      detail: passedCheck.detail,
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

// A specialist offered the blocked exit, held to every rule a finished reply waits on.
const specialist = () =>
  compactingDirector("@corbits-builder/designer-test").factory(
    {
      contextWindow: 200_000,
      compactAt: 0.8,
      checkBeforeDone: CHECK_DESIGN_TOOL,
      fileBeforeDone: true,
      done: { plugin: "designer", checks: ["check-app"] },
      timeouts: {},
    },
    {} as never,
    {
      systemPrompt: "Base prompt.",
      toolDefinitions: [
        { name: REPORT_BLOCKED, description: "", inputSchema: {} },
        { name: END_BLOCKED_RUN, description: "", inputSchema: {} },
        { name: "write_file", description: "", inputSchema: {} },
      ],
      compactorNames: [],
    },
  ) as ReactorDirector;

const assignment: ConversationTurn = {
  role: "user",
  content: [{ type: "text", text: "Change the font." }],
  timestamp: 0,
};
const called = (
  id: string,
  name: string,
  args: Record<string, unknown> = {},
) => ({
  role: "assistant" as const,
  content: [{ type: "tool_call" as const, id, name, arguments: args }],
  timestamp: 1,
});
const answered = (callId: string, text: string, isError = false) => ({
  role: "user" as const,
  content: [
    {
      type: "tool_result" as const,
      callId,
      content: [{ type: "text" as const, text }],
      ...(isError ? { isError } : {}),
    },
  ],
  timestamp: 2,
});
const said: ConversationTurn = {
  role: "assistant",
  content: [{ type: "text", text: "The hub refuses my file writes." }],
  timestamp: 3,
};
const decideOn = async (
  subject: ReactorDirector,
  turns: ConversationTurn[],
  event: ReactorInboundEvent,
) => {
  const actions = await subject.decide(
    event,
    { ...state, turns },
    createCapabilities(),
  );
  return (Array.isArray(actions) ? actions : [actions]) as ReactorAction[];
};
const replied = (turn: ConversationTurn): ReactorInboundEvent => ({
  type: "inference.done",
  turn: turn as Extract<ConversationTurn, { role: "assistant" }>,
  usage: state.tokenUsage,
  source: { sourceId: "openai", provider: "openai", model: "gpt-5" },
});
const toolDone = (callId: string, isError = false): ReactorInboundEvent => ({
  type: "tool.done",
  result: { callId, content: "x", ...(isError ? { isError } : {}) },
});
const endCallOf = (actions: ReactorAction[]) => {
  const run = actions.find((action) => action.type === "execute_tools");
  return run?.type === "execute_tools" ? run.calls[0] : undefined;
};

test("a reported block lets the next reply through unchecked and ends the run, never replying", async () => {
  const subject = specialist();
  const unfinished = [
    assignment,
    called("write", "write_file", { path: "a.css", content: "" }),
    answered("write", "permission_denied: writes are refused", true),
  ];
  // Without a block the reply is held, as the work is unchecked and unfiled.
  const held = await decideOn(
    specialist(),
    [...unfinished, said],
    replied(said),
  );
  expect(held.some((action) => action.type === "compact")).toBe(true);

  const blocked = [
    ...unfinished,
    called("block", REPORT_BLOCKED, {
      reason: "The hub refuses my file writes.",
      tried: "Writing the stylesheet twice.",
    }),
    answered("block", "Recorded."),
    said,
  ];
  const ending = await decideOn(subject, blocked, replied(said));
  expect(ending.some((action) => action.type === "reply")).toBe(false);
  const end = endCallOf(ending);
  expect(end?.name).toBe(END_BLOCKED_RUN);
  // The agent already recorded its block, so ending records nothing of Builder's.
  expect(end?.arguments).toEqual({});
  // Once the hub has the end, the run waits for its stop rather than replying.
  const after = await decideOn(subject, blocked, toolDone(end!.id));
  expect(after.map((action) => action.type)).toEqual(["checkpoint", "wait"]);

  // An end the hub refused fails the run rather than leaving it waiting.
  const refused = specialist();
  const again = endCallOf(await decideOn(refused, blocked, replied(said)));
  await expect(
    decideOn(refused, blocked, toolDone(again!.id, true)),
  ).rejects.toThrow("blocked_run_not_ended");

  // A refused report is no block: the reply is held as before.
  const unrecorded = [
    ...unfinished,
    called("block", REPORT_BLOCKED, { reason: "r", tried: "t" }),
    answered("block", "run_not_started_for_an_action: no", true),
    said,
  ];
  const stillHeld = await decideOn(specialist(), unrecorded, replied(said));
  expect(endCallOf(stillHeld)).toBeUndefined();
});

test("the shared rule on blocks reaches a specialist's prompt and not the coordinator's", async () => {
  const promptOf = async (subject: ReactorDirector) => {
    const actions = await decideOn(subject, [assignment], {
      type: "message.received",
      message: { role: "user", content: [{ type: "text", text: "go" }] },
    } as never);
    const infer = actions.find((action) => action.type === "infer");
    return infer?.type === "infer" ? infer.options?.systemPrompt : undefined;
  };
  expect(await promptOf(specialist())).toContain(REPORT_BLOCKED);
  expect(await promptOf(director(false))).not.toContain(REPORT_BLOCKED);
});

type Result = { name: string; text: string; isError?: boolean };
// The decision after the last turn's results, with the given turns of results since the assignment.
const afterTurns = async (subject: ReactorDirector, batches: Result[][]) => {
  const turns: ConversationTurn[] = [assignment];
  batches.forEach((batch, turn) => {
    const id = (index: number) => `c${turn}-${index}`;
    turns.push(
      {
        role: "assistant",
        content: batch.map(({ name }, index) => ({
          type: "tool_call" as const,
          id: id(index),
          name,
          arguments: {},
        })),
        timestamp: 1,
      },
      {
        role: "user",
        content: batch.map(({ text, isError }, index) => ({
          type: "tool_result" as const,
          callId: id(index),
          content: [{ type: "text" as const, text }],
          isError: isError === true,
        })),
        timestamp: 2,
      },
    );
  });
  const last = batches.length - 1;
  // The default director infers once the batch it ran has every result.
  await decideOn(subject, turns.slice(0, -2), replied(turns.at(-2)!));
  let actions: ReactorAction[] = [];
  for (let index = 0; index < batches[last]!.length; index++)
    actions = await decideOn(subject, turns, toolDone(`c${last}-${index}`));
  return actions;
};
// The decision after a turn's results, with the given results in a row, one a turn.
const afterResults = (subject: ReactorDirector, results: Result[]) =>
  afterTurns(
    subject,
    results.map((result) => [result]),
  );
const refusal = (name: string) => ({
  name,
  text: `artifact_write_refused: the design is read-only for ${name}`,
  isError: true,
});
const noteOf = (actions: ReactorAction[]) => {
  const compact = actions.find((action) => action.type === "compact");
  return compact?.type === "compact" ? compact.reason : undefined;
};
const inferred = (actions: ReactorAction[]) =>
  actions.some((action) => action.type === "infer");

test("three identical failures from any tool get one note, and six end the run as blocked", async () => {
  const subject = specialist();
  const tools = ["read_file", "write_file", "check_design"];
  const failures = (count: number) =>
    Array.from({ length: count }, (_, index) => refusal(tools[index % 3]!));
  expect(inferred(await afterResults(subject, failures(2)))).toBe(true);
  const note = noteOf(await afterResults(subject, failures(3)));
  expect(note).toContain("artifact_write_refused: the design is read-only");
  expect(note).toContain(REPORT_BLOCKED);
  // Once per streak: the fourth and fifth go on to the model.
  expect(inferred(await afterResults(subject, failures(4)))).toBe(true);
  expect(inferred(await afterResults(subject, failures(5)))).toBe(true);
  const end = endCallOf(await afterResults(subject, failures(6)));
  expect(end?.name).toBe(END_BLOCKED_RUN);
  expect(end?.arguments).toEqual({
    reason: "artifact_write_refused: the design is read-only for check_design",
    tried: "Ended by Builder after 6 identical failures in a row.",
  });
});

test("one turn's identical failures count once, so only six failing turns end the run", async () => {
  const outside = (path: string) => ({
    name: "read_file",
    text: `path_outside_workspace: /workspace/${path} is not inside the workspace /hub/workspace; use the relative path ${path}`,
    isError: true,
  });
  const batch = Array.from({ length: 7 }, (_, index) => outside(`${index}.md`));
  expect(inferred(await afterTurns(specialist(), [batch]))).toBe(true);
  const turns = (count: number) => Array.from({ length: count }, () => batch);
  expect(endCallOf(await afterTurns(specialist(), turns(5)))).toBeUndefined();
  expect(
    endCallOf(await afterTurns(specialist(), turns(6)))?.arguments,
  ).toEqual({
    reason: outside("6.md").text,
    tried: "Ended by Builder after 6 identical failures in a row.",
  });
  // A success in the turn ends the run of failures before it, as a success on its own would.
  const ok = { name: "read_file", text: "# Design" };
  const mixed = await afterTurns(specialist(), [
    ...turns(5),
    [outside("a.md"), ok, outside("b.md")],
  ]);
  expect(inferred(mixed)).toBe(true);
  expect(noteOf(mixed)).toBeUndefined();
});

test("a success, a different error, or a timed-out wait for mail shape the count as they should", async () => {
  const fail = refusal("write_file");
  const ok = { name: "read_file", text: "body {}" };
  // A success between failures starts the count again.
  expect(
    noteOf(await afterResults(specialist(), [fail, fail, ok, fail, fail])),
  ).toBeUndefined();
  // Different errors do not add up, and an error's code is what makes two the same.
  const other = {
    name: "write_file",
    text: "invalid_arguments: path is required",
    isError: true,
  };
  expect(
    noteOf(await afterResults(specialist(), [fail, other, fail, other, fail])),
  ).toBeUndefined();
  const reworded = {
    name: "read_file",
    text: "artifact_write_refused: another wording",
    isError: true,
  };
  expect(
    noteOf(await afterResults(specialist(), [fail, reworded, fail])),
  ).toBeDefined();
});

test("the coordinator gets the note on repeated failures but is never ended as blocked", async () => {
  const coordinator = director(false);
  const failures = Array.from({ length: 6 }, () => refusal("execute"));
  const note = noteOf(await afterResults(coordinator, failures.slice(0, 3)));
  expect(note).toBeDefined();
  expect(note).not.toContain(REPORT_BLOCKED);
  const sixth = await afterResults(coordinator, failures);
  expect(endCallOf(sixth)).toBeUndefined();
  expect(inferred(sixth)).toBe(true);
});

test("finish-check failures persist across intervening edits, warn at 5, end as blocked at 8, and reset on pass", async () => {
  const turn = (
    role: ConversationTurn["role"],
    content: ConversationTurn["content"],
  ): ConversationTurn => ({ role, content, timestamp: 0 });
  const mkCycle = (id: number, passed: boolean): ConversationTurn[] => [
    turn("assistant", [
      {
        type: "tool_call",
        id: `edit-${id}`,
        name: "edit_file",
        arguments: { path: "src/app.ts", old: "a", new: "b" },
      },
    ]),
    turn("user", [
      {
        type: "tool_result",
        callId: `edit-${id}`,
        content: [{ type: "text", text: "edited src/app.ts" }],
      },
    ]),
    turn("assistant", [
      {
        type: "tool_call",
        id: `check-${id}`,
        name: "run_shell",
        arguments: { command: "check-stack" },
      },
    ]),
    turn("user", [
      {
        type: "tool_result",
        callId: `check-${id}`,
        content: [
          {
            type: "text",
            text: passed ? "all checks passed" : `check failed #${id}`,
          },
        ],
        detail: { checkPassed: passed },
      },
    ]),
  ];
  const task = turn("user", [{ type: "text", text: "Build the app." }]);

  // State machine checks: alternating passing edits do not reset the finish-check streak.
  const fiveFails = [
    task,
    ...Array.from({ length: 5 }, (_, i) => mkCycle(i + 1, false)).flat(),
  ];
  expect(finishCheckFailureStreak(fiveFails)).toEqual({
    count: 5,
    latest: "check failed #5",
  });
  // Passing finish check resets streak to 0.
  expect(finishCheckFailureStreak([...fiveFails, ...mkCycle(6, true)])).toEqual(
    { count: 0, latest: undefined },
  );
  // A new task resets streak to 0.
  expect(
    finishCheckFailureStreak([
      ...fiveFails,
      turn("user", [{ type: "text", text: "Next task." }]),
    ]),
  ).toEqual({ count: 0, latest: undefined });

  // Director brake integration: warn once at 5, no duplicate warn on intervening edit, block at 8.
  const subject = compactingDirector("coder").factory(
    {
      contextWindow: 100_000,
      compactAt: 0.85,
      checkBeforeDone: "check-stack",
      timeouts: {},
    },
    {} as never,
    {
      systemPrompt: "sys",
      toolDefinitions: [
        { name: REPORT_BLOCKED, description: "", inputSchema: {} },
        { name: END_BLOCKED_RUN, description: "", inputSchema: {} },
      ],
      compactorNames: [],
    },
  );
  const step = async (turns: ConversationTurn[], callId: string) => {
    const decided = await subject.decide(
      {
        type: "tool.done",
        result: { callId, content: "ok" },
      },
      {
        turns,
        tokenUsage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
      } as never,
      createCapabilities(),
    );
    return Array.isArray(decided) ? decided : [decided];
  };

  const fourFails = [
    task,
    ...Array.from({ length: 4 }, (_, i) => mkCycle(i + 1, false)).flat(),
  ];
  const at4 = await step(fourFails, "check-4");
  expect(inferred(at4)).toBe(true);
  expect(noteOf(at4)).toBeUndefined();

  const at5 = await step(fiveFails, "check-5");
  expect(noteOf(at5)).toBeDefined();
  expect(endCallOf(at5)).toBeUndefined();

  // Intervening edit after 5th failure must not re-fire the warning.
  const editAfter5 = await step(
    [
      ...fiveFails,
      turn("assistant", [
        {
          type: "tool_call",
          id: "edit-mid",
          name: "edit_file",
          arguments: { path: "src/app.ts", old: "a", new: "b" },
        },
      ]),
      turn("user", [
        {
          type: "tool_result",
          callId: "edit-mid",
          content: [{ type: "text", text: "edited" }],
        },
      ]),
    ],
    "edit-mid",
  );
  expect(inferred(editAfter5)).toBe(true);
  expect(noteOf(editAfter5)).toBeUndefined();

  // 8th consecutive finish-check failure ends the run as blocked with the latest failure.
  const eightFails = [
    task,
    ...Array.from({ length: 8 }, (_, i) => mkCycle(i + 1, false)).flat(),
  ];
  const at8 = await step(eightFails, "check-8");
  const ended = endCallOf(at8);
  expect(ended).toBeDefined();
  expect(ended?.arguments).toMatchObject({ reason: "check failed #8" });
});
