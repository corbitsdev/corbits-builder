import { describe, expect, test } from "bun:test";
import {
  callTool,
  type InferenceRequest,
  type ScriptedReply,
} from "@corbits-experimental/core-adapter-inference-scripted";
import {
  textOf,
  type Event,
  type Turn,
} from "@corbits-experimental/core-protocol";
import {
  defineTool,
  type PluginTool,
  type ToolContext,
} from "@corbits-builder/plugin/tools";
import { type } from "arktype";
import {
  agentDirector,
  delegationDetail,
  directorRef,
  type AgentAdapters,
  type AgentDirectorSpec,
  type BoundModel,
  type FinishCheckReport,
} from "./index.ts";
import { runScripted } from "./testing.ts";

const WORDING: AgentDirectorSpec["wording"] = {
  holds: {
    held: "Builder held your reply: {reasons}",
    notFinished: "not finished after {count} replies: {reasons}",
    repeatedCheckFailure: "{check} failed {count} times; {remaining} left.",
  },
  failures: {
    default: "The model call failed.",
    "model-quota": "Your provider's limit is reached.",
  },
  brakes: {
    repeatedFailure: "Your last {count} calls failed alike: {latest}.",
    repeatedCheckFailureEnd: "{check} failed {count} times in a row",
    blockedRule: "Report a block with report_blocked.",
  },
  childEnded: {
    lead: "[hub] ",
    completed: "The {plugin}'s {action} finished: {output}",
    failed: "The {plugin}'s {action} stopped in run {runId}: {reason}",
    cancelled: "The {plugin}'s {action} was stopped.",
    presents: "It presents {presents}.",
  },
};

function contextOf(): ToolContext {
  throw new Error("set per test");
}

function spec(overrides: Partial<AgentDirectorSpec> = {}): AgentDirectorSpec {
  return {
    ref: directorRef("specialist", "coder", "coder"),
    role: "coder",
    prompts: { default: "You build apps." },
    promptVariant: [],
    tools: [],
    source: "role/coder",
    conversation: "single",
    toolRoundLimit: 50,
    brakes: {
      noteAfterFailures: 3,
      endAfterFailures: 6,
      noteAfterCheckFailures: 5,
      endAfterCheckFailures: 8,
    },
    compaction: {
      keepTurns: 4,
      maxToolResultChars: 2_000,
      resumeTurns: 40,
      minColdTokens: 15_000,
    },
    onFailure: "fail",
    delegates: false,
    wording: WORDING,
    contextOf,
    ...overrides,
  };
}

const toolContext = (use: {
  call: { id: string; name: string };
}): ToolContext => ({
  role: "coder",
  call: use.call,
  signal: new AbortController().signal,
  hub: {} as ToolContext["hub"],
  workspace: undefined,
  credentials: {
    http: () => Promise.resolve(undefined),
    ssh: () => Promise.resolve(undefined),
  },
});

const failing = (name: string, message: string): PluginTool =>
  defineTool({
    name,
    description: `${name} for tests`,
    input: type({ "n?": "number" }),
    run: () => ({ content: message, isError: true }),
  });

const reportBlocked = defineTool({
  name: "report_blocked",
  description: "Report a block.",
  input: type({ reason: "string", tried: "string" }),
  run: () => "Recorded.",
});

const texts = (conversation: readonly Turn[]): string[] =>
  conversation.map((turn) => textOf(turn));

const promptOf = (request: InferenceRequest): string =>
  request.options?.systemPrompt ?? "";

const kinds = (events: readonly Event[]): string[] =>
  events.map((event) => event.kind);

const adapters = (overrides: Partial<AgentAdapters> = {}): AgentAdapters => ({
  finishChecks: () => Promise.resolve({ accessRefused: false, holds: [] }),
  boundModel: () =>
    Promise.resolve({
      kind: "anthropic",
      model: "claude-test",
      contextTokens: 200_000,
      softCapTokens: 170_000,
      cacheTtlMs: 300_000,
    }),
  ...overrides,
});

describe("a specialist", () => {
  test("completes with its reply, bound once to the model its source names", async () => {
    const sources: string[] = [];
    const run = await runScripted(agentDirector(spec()), ["Built it."], {
      content: "Build a timer.",
      adapters: adapters({
        boundModel: (run, source) => {
          sources.push(`${run.directorRef} ${source}`);
          return adapters().boundModel(
            run,
            source,
            new AbortController().signal,
          );
        },
      }),
    });

    expect(run.status).toBe("completed");
    expect(run.output).toBe("Built it.");
    expect(texts(run.conversation)).toEqual(["Build a timer.", "Built it."]);
    expect(sources).toEqual(["specialist/coder/coder role/coder"]);
  });

  test("fails when no model can be bound for its source, logging the cause and showing none of it", async () => {
    const logged: unknown[] = [];
    const run = await runScripted(agentDirector(spec()), ["Never sent."], {
      adapters: adapters({
        boundModel: () =>
          Promise.reject(new Error("model_credential_inactive:row-7")),
      }),
      onError: (error) => logged.push(error),
    });

    expect(run.status).toBe("failed");
    expect(run.failure?.code).toBe("model-unavailable");
    expect(run.failure?.message).not.toContain("row-7");
    expect(String(logged[0])).toContain("model_credential_inactive:row-7");
  });

  test("binds again once a reply was served by another model", async () => {
    const models = ["model-a", "model-b"];
    const served = ["model-a", "model-b", "model-b"];
    const bound: string[] = [];
    const ok = defineTool({
      name: "ok",
      description: "Succeeds.",
      input: type({}),
      run: () => "fine",
    });
    const run = await runScripted(
      agentDirector(spec({ tools: [ok], contextOf: toolContext })),
      [callTool("ok"), callTool("ok"), "Done."],
      {
        served: () => served.shift() ?? "model-b",
        adapters: adapters({
          boundModel: async (run, source, signal) => {
            const model = models.shift() ?? "model-b";
            bound.push(model);
            return {
              ...(await adapters().boundModel(run, source, signal)),
              model,
            };
          },
        }),
      },
    );

    expect(run.status).toBe("completed");
    expect(bound).toEqual(["model-a", "model-b"]);
  });

  test("is prompted by the variant for its bound model, and the blocked rule rides along", async () => {
    const prompts: string[] = [];
    const director = agentDirector(
      spec({
        prompts: { default: "Default prompt.", fable: "Fable prompt." },
        promptVariant: [
          { kind: "anthropic", model: "claude-fable", variant: "fable" },
        ],
        tools: [reportBlocked],
      }),
    );
    await runScripted(
      director,
      (request) => {
        prompts.push(promptOf(request));
        return "Done.";
      },
      {
        adapters: adapters({
          boundModel: () =>
            Promise.resolve({
              kind: "anthropic",
              model: "claude-fable",
              contextTokens: 200_000,
              softCapTokens: 170_000,
              cacheTtlMs: 300_000,
            }),
        }),
      },
    );

    expect(prompts).toEqual([
      "Fable prompt.\n\nReport a block with report_blocked.",
    ]);
  });

  test("runs a plugin tool with the context its spec builds, and the model reads the result", async () => {
    const seen: string[] = [];
    const lookup = defineTool({
      name: "lookup",
      description: "Looks a word up.",
      input: type({ word: "string" }),
      run: ({ word }, context) => {
        seen.push(`${context.call.name} ${context.role} ${word}`);
        return { content: `${word} means hello`, detail: { found: true } };
      },
    });
    const director = agentDirector(
      spec({ tools: [lookup], contextOf: toolContext }),
    );
    const run = await runScripted(director, [
      callTool("lookup", { word: "ciao" }),
      callTool("lookup", { word: 3 }),
      "Ciao means hello.",
    ]);

    expect(seen).toEqual(["lookup coder ciao"]);
    const results = run.conversation.flatMap((turn) =>
      turn.content.flatMap((block) =>
        block.type === "tool_result" ? [block] : [],
      ),
    );
    expect(results[0]).toMatchObject({ detail: { found: true } });
    expect(textOf(results[0]?.content ?? [])).toBe("ciao means hello");
    expect(results[1]?.isError).toBe(true);
    expect(textOf(results[1]?.content ?? [])).toContain("arguments for lookup");
    expect(run.output).toBe("Ciao means hello.");
  });

  test("a checked run asks its bound model's routine effort after tool results, and the binding's otherwise", async () => {
    const efforts: (string | undefined)[] = [];
    const ok = defineTool({
      name: "ok",
      description: "Succeeds.",
      input: type({}),
      run: () => "fine",
    });
    const director = agentDirector(
      spec({
        tools: [ok],
        contextOf: toolContext,
        finish: { checkBeforeDone: true, maxHeldReplies: 3 },
      }),
    );
    await runScripted(
      director,
      (request) => {
        efforts.push(request.options?.effort);
        return efforts.length === 1 ? callTool("ok") : "Done.";
      },
      {
        adapters: adapters({
          boundModel: async (run, source, signal) => ({
            ...(await adapters().boundModel(run, source, signal)),
            routineEffort: "low",
          }),
        }),
      },
    );

    expect(efforts).toEqual([undefined, "low"]);
  });
});

describe("finish checks", () => {
  const finished = (reports: FinishCheckReport[]) => {
    const asked: string[] = [];
    return {
      asked,
      adapters: adapters({
        finishChecks: (_run, request) => {
          asked.push(
            `${request.role} ${String(request.checkBeforeDone)} ${request.done.join(",")}`,
          );
          return Promise.resolve(
            reports.shift() ?? { accessRefused: false, holds: [] },
          );
        },
      }),
    };
  };

  test("hold a reply with the checks' reasons until they pass, and the model is asked again", async () => {
    const { asked, adapters: fakes } = finished([
      { accessRefused: false, holds: [{ reason: "check_app has not run." }] },
    ]);
    const director = agentDirector(
      spec({
        finish: { checkBeforeDone: true, done: ["smoke"], maxHeldReplies: 3 },
      }),
    );
    const run = await runScripted(director, ["Done early.", "Done now."], {
      adapters: fakes,
    });

    expect(run.status).toBe("completed");
    expect(run.output).toBe("Done now.");
    expect(texts(run.conversation).slice(1)).toEqual([
      "Done early.",
      "Builder held your reply: check_app has not run.",
      "Done now.",
    ]);
    expect(asked).toEqual(["coder true smoke", "coder true smoke"]);
  });

  test("let a reply stand when access was refused, whatever they hold", async () => {
    const { adapters: fakes } = finished([
      { accessRefused: true, holds: [{ reason: "never filed" }] },
    ]);
    const director = agentDirector(spec({ finish: { maxHeldReplies: 3 } }));
    const run = await runScripted(director, ["I was refused."], {
      adapters: fakes,
    });

    expect(run.status).toBe("completed");
    expect(run.output).toBe("I was refused.");
  });

  test("record each run of the done checks as a call of its own, with what it came to", async () => {
    const call = { plugin: "coder", checks: ["builds"] };
    const failed = {
      results: [
        {
          check: "builds",
          result: "fail" as const,
          summary: "no build script",
          evidence: [],
        },
      ],
    };
    const passed = {
      results: [
        {
          check: "builds",
          result: "pass" as const,
          summary: "built",
          evidence: [],
        },
      ],
    };
    const { adapters: fakes } = finished([
      {
        accessRefused: false,
        holds: [{ reason: "builds failed" }],
        doneChecks: { call, result: failed },
      },
      { accessRefused: false, holds: [], doneChecks: { call, result: passed } },
    ]);
    const director = agentDirector(
      spec({ finish: { done: ["builds"], maxHeldReplies: 3 } }),
    );
    const run = await runScripted(director, ["Done early.", "Done now."], {
      adapters: fakes,
    });

    expect(run.status).toBe("completed");
    const called = run.events.flatMap((event) =>
      event.kind === "supervision:called"
        ? [(event.data as { data: unknown }).data]
        : [],
    );
    expect(called).toEqual([
      {
        call: { id: "done-checks-1", name: "run_done_checks", arguments: call },
        result: { content: JSON.stringify(failed), detail: failed },
      },
      {
        call: { id: "done-checks-2", name: "run_done_checks", arguments: call },
        result: { content: JSON.stringify(passed), detail: passed },
      },
    ]);
  });

  test("that cannot be run end the run with a fixed failure rather than holding the reply", async () => {
    const logged: unknown[] = [];
    const director = agentDirector(spec({ finish: { maxHeldReplies: 3 } }));
    const run = await runScripted(director, ["Done.", "Done again."], {
      adapters: adapters({
        finishChecks: () => Promise.reject(new Error("database is down")),
      }),
      onError: (error) => logged.push(error),
    });

    expect(run.status).toBe("failed");
    expect(run.failure?.code).toBe("checks-unavailable");
    expect(run.failure?.message).not.toContain("database");
    expect(texts(run.conversation)).toHaveLength(2);
    expect(String(logged[0])).toContain("database is down");
  });

  test("that fail once are asked again, and the reply stands", async () => {
    const logged: unknown[] = [];
    let asks = 0;
    const director = agentDirector(spec({ finish: { maxHeldReplies: 3 } }));
    const run = await runScripted(director, ["Done."], {
      adapters: adapters({
        finishChecks: () => {
          asks += 1;
          return asks === 1
            ? Promise.reject(new Error("connection reset"))
            : Promise.resolve({ accessRefused: false, holds: [] });
        },
      }),
      onError: (error) => logged.push(error),
    });

    expect(run.status).toBe("completed");
    expect(asks).toBe(2);
    expect(logged).toHaveLength(1);
  });

  test("end the run as not finished once the replies held reach the limit", async () => {
    const hold = { accessRefused: false, holds: [{ reason: "still failing" }] };
    const { adapters: fakes } = finished([hold, hold, hold]);
    const director = agentDirector(spec({ finish: { maxHeldReplies: 2 } }));
    const run = await runScripted(director, ["One.", "Two.", "Three."], {
      adapters: fakes,
    });

    expect(run.status).toBe("failed");
    expect(run.failure).toMatchObject({
      code: "not-finished",
      message: "not finished after 3 replies: still failing",
    });
  });
});

describe("brakes", () => {
  test("three identical failures get one note, and six end a specialist that can report a block", async () => {
    const director = agentDirector(
      spec({
        tools: [failing("deploy", "deploy_refused: no key"), reportBlocked],
        contextOf: toolContext,
      }),
    );
    const run = await runScripted(director, (request) => {
      void request;
      return callTool("deploy");
    });

    expect(run.status).toBe("failed");
    expect(run.failure).toMatchObject({
      code: "repeated-failures",
      message: "deploy_refused: no key",
    });
    const notes = texts(run.conversation).filter((text) =>
      text.startsWith("Your last"),
    );
    expect(notes).toEqual([
      'Your last 3 calls failed alike: "deploy_refused: no key".',
    ]);
  });

  test("two notes shown together are one note, so both streaks keep counting past it", async () => {
    const check = defineTool({
      name: "check_app",
      description: "Checks the app.",
      input: type({}),
      run: () => ({
        content: "build failed",
        detail: { checkPassed: false },
        isError: true,
      }),
    });
    let checks = 0;
    const director = agentDirector(
      spec({
        tools: [check, reportBlocked],
        contextOf: toolContext,
        finish: { checkBeforeDone: true, maxHeldReplies: 3 },
        brakes: {
          noteAfterFailures: 3,
          endAfterFailures: 6,
          noteAfterCheckFailures: 3,
          endAfterCheckFailures: 8,
        },
      }),
    );
    const run = await runScripted(director, () => {
      checks += 1;
      return callTool("check_app");
    });

    expect(run.failure?.code).toBe("repeated-failures");
    expect(checks).toBe(6);
    const notes = texts(run.conversation).filter((text) =>
      text.includes("failed 3 times"),
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("Your last 3 calls failed alike");
  });

  test("one reply's batch of identical failures counts once", async () => {
    const director = agentDirector(
      spec({
        tools: [failing("deploy", "deploy_refused: no key")],
        contextOf: toolContext,
      }),
    );
    const batch: ScriptedReply = {
      content: [
        { type: "tool_call", name: "deploy", arguments: { n: 1 } },
        { type: "tool_call", name: "deploy", arguments: { n: 2 } },
        { type: "tool_call", name: "deploy", arguments: { n: 3 } },
      ],
    };
    const run = await runScripted(director, [batch, batch, "Giving up."]);

    expect(run.status).toBe("completed");
    expect(
      texts(run.conversation).some((text) => text.startsWith("Your last")),
    ).toBe(false);
  });

  test("the coordinator hears the note but is never ended by the brake", async () => {
    const director = agentDirector(
      spec({
        ref: directorRef("coordinator"),
        tools: [failing("runs", "runs_failed: busy")],
        contextOf: toolContext,
        conversation: "open",
        onFailure: "reply",
        toolRoundLimit: 100,
      }),
    );
    let asked = 0;
    const run = await runScripted(director, () => {
      asked += 1;
      return asked <= 8 ? callTool("runs") : "I could not list the runs.";
    });

    expect(run.status).toBe("running");
    expect(run.failure).toBeUndefined();
    expect(texts(run.conversation).at(-1)).toBe("I could not list the runs.");
    expect(
      texts(run.conversation).filter((text) => text.startsWith("Your last")),
    ).toHaveLength(1);
  });

  test("a reported block ends the run as blocked with its reason, before the model is asked again", async () => {
    const director = agentDirector(
      spec({ tools: [reportBlocked], contextOf: toolContext }),
    );
    let asked = 0;
    const run = await runScripted(director, () => {
      asked += 1;
      return callTool("report_blocked", {
        reason: "The registry refuses the token.",
        tried: "Two fresh tokens.",
      });
    });

    expect(asked).toBe(1);
    expect(run.failure).toMatchObject({
      code: "blocked",
      message: "The registry refuses the token.",
    });
    expect(kinds(run.events)).toContain("supervision:blocked");
  });
});

describe("the coordinator", () => {
  const coordinator = (overrides: Partial<AgentDirectorSpec> = {}) =>
    spec({
      ref: directorRef("coordinator"),
      role: "coordinator",
      source: "coordinator",
      conversation: "open",
      onFailure: "reply",
      delegates: true,
      toolRoundLimit: 100,
      contextOf: toolContext,
      ...overrides,
    });

  test("answers a model failure with its configured wording and rests instead of ending", async () => {
    const run = await runScripted(agentDirector(coordinator()), [
      { message: "limit reached", code: "model-quota", retryable: false },
    ]);

    expect(run.status).toBe("running");
    expect(texts(run.conversation)).toEqual([
      "Go.",
      "Your provider's limit is reached.",
    ]);
  });

  test("answers the calls a failure left open before it replies", async () => {
    const ok = defineTool({
      name: "ok",
      description: "Succeeds.",
      input: type({}),
      run: () => "fine",
    });
    const run = await runScripted(
      agentDirector(coordinator({ tools: [ok], toolRoundLimit: 1 })),
      [callTool("ok")],
    );

    expect(run.status).toBe("running");
    const last = run.conversation.slice(-2);
    expect(last[0]?.content[0]).toMatchObject({
      type: "tool_result",
      isError: true,
    });
    expect(textOf(last[1]!)).toBe("The model call failed.");
  });

  test("starts each child an execute result names once, and shows its end as the hub's note", async () => {
    const childRunId = "r-child-1";
    const execute = defineTool({
      name: "execute",
      description: "Starts a plugin action.",
      input: type({}),
      run: () => ({
        content: "Started the change.",
        detail: delegationDetail([
          {
            childRunId,
            ref: "specialist/writer/writer",
            content: "Write a tagline.",
            plugin: "writer",
            action: "write-copy",
          },
        ]),
      }),
    });
    const run = await runScripted(
      agentDirector(coordinator({ tools: [execute] })),
      [
        callTool("execute"),
        callTool("execute"),
        "Started the writer.",
        "The writer could not start.",
      ],
    );

    const spawned = run.events.filter(
      (event) => event.kind === "child.spawned",
    );
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.data).toMatchObject({
      childRunId,
      directorRef: "specialist/writer/writer",
    });
    expect(kinds(run.events)).toContain("delegation:spawned");
    // No worker serves the writer here, so the child fails and the coordinator hears why.
    const note = texts(run.conversation).find((text) =>
      text.startsWith("[hub] "),
    );
    expect(note).toStartWith(
      `[hub] The writer's write copy stopped in run ${childRunId}: `,
    );
  });
});

describe("a director's hash", () => {
  const bound = (model: string): AgentAdapters =>
    adapters({
      boundModel: (): Promise<BoundModel> =>
        Promise.resolve({
          kind: "openai-compatible",
          model,
          contextTokens: 128_000,
          softCapTokens: 100_000,
          cacheTtlMs: 300_000,
        }),
    });

  test("does not change with the model its runs are bound to", async () => {
    const director = agentDirector(spec());
    expect(agentDirector(spec()).hash).toBe(director.hash);
    const hashes: unknown[] = [];
    for (const model of ["small-model", "large-model"]) {
      const run = await runScripted(director, ["Done."], {
        adapters: bound(model),
      });
      for (const event of run.events) {
        if (event.kind === "director.resolved") {
          hashes.push((event.data as { directorHash: string }).directorHash);
        }
      }
    }
    expect(hashes).toEqual([director.hash, director.hash]);
  });

  test("changes with what the agent is told and how it is held", () => {
    const base = agentDirector(spec()).hash;
    expect(
      agentDirector(spec({ prompts: { default: "Another prompt." } })).hash,
    ).not.toBe(base);
    expect(
      agentDirector(
        spec({
          brakes: {
            noteAfterFailures: 2,
            endAfterFailures: 6,
            noteAfterCheckFailures: 5,
            endAfterCheckFailures: 8,
          },
        }),
      ).hash,
    ).not.toBe(base);
  });
});

describe("director refs", () => {
  test("name the coordinator, and a specialist by its plugin and agent handles", () => {
    expect(directorRef("coordinator")).toBe("coordinator");
    expect(directorRef("specialist", "Cloud Flare!", "Deploy_Agent")).toBe(
      "specialist/cloud-flare/deploy-agent",
    );
  });

  test("refuse a handle with nothing to name by, and a ref too long for Core", () => {
    expect(() => directorRef("specialist", "---", "coder")).toThrow();
    expect(() =>
      directorRef("specialist", "p".repeat(60), "a".repeat(60)),
    ).toThrow();
  });
});
