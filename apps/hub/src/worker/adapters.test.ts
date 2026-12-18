import { describe, expect, test } from "bun:test";
import type { RunRef } from "@corbits-builder/agent-runtime";
import type {
  PromptCache,
  ProviderBinding,
} from "@corbits-builder/inference-providers";
import type { Catalog } from "@corbits-builder/plugin-host/catalog";
import type {
  ConversationEntry,
  RunRecord,
  TurnBlock,
} from "@corbits-builder/run-control";
import { ACCESS_REFUSED_DETAIL } from "@corbits-builder/schemas/check-detail";
import {
  agentAdapters,
  boundModelOf,
  type AdapterServices,
} from "./adapters.ts";

const run: RunRef = {
  runId: "r-coder",
  directorRef: "specialist/app/coder",
  labels: { workspace: "t-1", project: "p-1" },
};
const STARTED = "2026-12-14T10:00:00.000Z";

const catalog = {
  agents: new Map([
    [
      "app-coder",
      {
        role: { name: "coder", tools: [] },
        workspace: { kind: "app", browser: false },
        done: { plugin: "app", checks: ["serves"] },
      },
    ],
  ]),
} as unknown as Catalog;

let seq = 0;
const entry = (
  role: "user" | "assistant",
  content: TurnBlock[],
  at = "2026-12-14T10:01:00.000Z",
): ConversationEntry => ({ seq: (seq += 1), at, role, content });
const call = (id: string, name: string, args: Record<string, unknown>) =>
  entry("assistant", [{ type: "tool_call", id, name, arguments: args }]);
const result = (callId: string, detail?: unknown, isError?: true) =>
  entry("user", [
    {
      type: "tool_result",
      callId,
      content: "ok",
      ...(detail === undefined ? {} : { detail }),
      ...(isError === undefined ? {} : { isError }),
    },
  ]);
const assignment = entry(
  "user",
  [{ type: "text", text: "Build the app." }],
  STARTED,
);
const reply = entry("assistant", [{ type: "text", text: "Done." }]);
const edit = [call("w1", "write_file", { path: "src/app.ts" }), result("w1")];
const check = (id: string, passed: boolean) => [
  call(id, "run_shell", { command: "check-stack" }),
  result(id, { checkPassed: passed }),
];

function adapters(
  entries: readonly ConversationEntry[],
  checks: Record<string, "pass" | "fail" | "started"> = {},
) {
  const ran: string[] = [];
  const services = {
    access: { actorForRun: () => ({ principal: "p", scope: {} }) },
    runs: {
      status: async () => ({ startedAt: STARTED }) as RunRecord,
      conversation: async () => [...entries],
    },
    checks: {
      run: async (
        _run: RunRef,
        _projectId: string,
        call: { plugin: string; checks: string[] },
      ) => {
        const results = [];
        for (const check of call.checks) {
          ran.push(`${call.plugin} ${check}`);
          const outcome = checks[check] ?? "pass";
          if (outcome === "started")
            return {
              unrun: `${call.plugin} ${check} keeps trying and has no result yet`,
            };
          results.push({
            check,
            result: outcome,
            summary: `the app ${outcome === "pass" ? "serves" : "does not serve"}`,
            evidence: outcome === "pass" ? [] : ["GET / answered 500"],
          });
        }
        return { results };
      },
    },
  } as unknown as AdapterServices;
  const models = {
    bind: async () => binding("anthropic", 200_000, 16_000),
  };
  const made = agentAdapters(services, models, catalog, {
    app: "check-stack",
    design: "check_design",
  });
  return {
    ran,
    finish: (request: {
      checkBeforeDone?: boolean;
      fileBeforeDone?: boolean;
      done?: string[];
    }) =>
      made.finishChecks(
        run,
        {
          role: "coder",
          checkBeforeDone: request.checkBeforeDone ?? false,
          fileBeforeDone: request.fileBeforeDone ?? false,
          done: request.done ?? [],
        },
        AbortSignal.timeout(1_000),
      ),
  };
}

const CACHES = {
  anthropic: { softCapTokens: 170_000, ttlMs: 300_000 },
  xai: { softCapTokens: 180_000, ttlMs: 300_000 },
};

function binding(
  kind: ProviderBinding["kind"],
  contextTokens: number,
  maxOutputTokens: number,
  promptCache?: PromptCache,
): ProviderBinding {
  return {
    kind,
    model: "a-model",
    credential: { type: "none" },
    limits: {
      contextTokens,
      maxOutputTokens,
      ...(promptCache === undefined ? {} : { promptCache }),
    },
    timeouts: { totalMs: 1, inactivityMs: 1 },
    retry: { backoffMs: [], budgetMs: 1, maxRetryAfterMs: 1 },
    resample: { attempts: 1, repetitionRatio: 1 },
  };
}

describe("finish checks", () => {
  test("a reply after a change with no check run is held, naming the check", async () => {
    const { finish } = adapters([assignment, ...edit, reply]);
    const report = await finish({ checkBeforeDone: true });
    expect(report.accessRefused).toBe(false);
    expect(report.holds).toHaveLength(1);
    expect(report.holds[0]!.reason).toContain("check-stack has not run");
  });

  test("a check that passed after the last change lets the reply stand", async () => {
    const { finish } = adapters([
      assignment,
      ...edit,
      ...check("c1", true),
      reply,
    ]);
    expect(await finish({ checkBeforeDone: true })).toEqual({
      accessRefused: false,
      holds: [],
    });
  });

  test("a failed check, or a change after a pass, holds the reply", async () => {
    const failed = adapters([
      assignment,
      ...edit,
      ...check("c1", false),
      reply,
    ]);
    expect(
      (await failed.finish({ checkBeforeDone: true })).holds[0]!.reason,
    ).toContain("The last check-stack run failed");
    const changed = adapters([
      assignment,
      ...check("c1", true),
      ...edit,
      reply,
    ]);
    expect(
      (await changed.finish({ checkBeforeDone: true })).holds[0]!.reason,
    ).toContain("Files changed after check-stack last passed");
  });

  test("calls of an earlier run carried over on resume are not this task's", async () => {
    const earlier = "2026-12-13T09:00:00.000Z";
    const { finish } = adapters(
      [
        call("old", "write_file", { path: "src/old.ts" }),
        result("old"),
        entry("assistant", [{ type: "text", text: "Earlier." }], earlier),
        assignment,
        reply,
      ].map((each, index) => (index < 3 ? { ...each, at: earlier } : each)),
    );
    expect((await finish({ checkBeforeDone: true })).holds).toEqual([]);
  });

  test("a reply after a refusal for access stands without checks", async () => {
    const { finish, ran } = adapters([
      assignment,
      ...edit,
      call("r1", "report_values", {}),
      result("r1", ACCESS_REFUSED_DETAIL, true),
      reply,
    ]);
    expect(await finish({ checkBeforeDone: true, done: ["serves"] })).toEqual({
      accessRefused: true,
      holds: [],
    });
    expect(ran).toEqual([]);
  });

  test("a document not filed holds the reply", async () => {
    const unfiled = adapters([assignment, reply]);
    expect(
      (await unfiled.finish({ fileBeforeDone: true })).holds[0]!.reason,
    ).toContain("write_artifact files it");
    const filed = adapters([
      assignment,
      call("a1", "write_artifact", {}),
      result("a1"),
      reply,
    ]);
    expect((await filed.finish({ fileBeforeDone: true })).holds).toEqual([]);
  });

  test("the plugin's done checks run on the saved project and a failure holds the reply with its evidence", async () => {
    const passing = adapters([assignment, reply]);
    expect((await passing.finish({ done: ["serves"] })).holds).toEqual([]);
    expect(passing.ran).toEqual(["app serves"]);

    const failing = adapters([assignment, reply], { serves: "fail" });
    const [hold] = (await failing.finish({ done: ["serves"] })).holds;
    expect(hold!.reason).toContain("app serves failed: the app does not serve");
    expect(hold!.reason).toContain("GET / answered 500");

    const pending = adapters([assignment, reply], { serves: "started" });
    expect(
      (await pending.finish({ done: ["serves"] })).holds[0]!.reason,
    ).toContain("keeps trying and has no result yet");
  });

  test("the report carries what each done check came to, or why they did not run", async () => {
    const failing = adapters([assignment, reply], { serves: "fail" });
    expect((await failing.finish({ done: ["serves"] })).doneChecks).toEqual({
      call: { plugin: "app", checks: ["serves"] },
      result: {
        results: [
          {
            check: "serves",
            result: "fail",
            summary: "the app does not serve",
            evidence: ["GET / answered 500"],
          },
        ],
      },
    });

    const pending = adapters([assignment, reply], { serves: "started" });
    expect((await pending.finish({ done: ["serves"] })).doneChecks).toEqual({
      call: { plugin: "app", checks: ["serves"] },
      result: { unrun: "app serves keeps trying and has no result yet" },
    });
  });

  test("the done checks wait for the workspace check", async () => {
    const { finish, ran } = adapters([assignment, ...edit, reply]);
    await finish({ checkBeforeDone: true, done: ["serves"] });
    expect(ran).toEqual([]);
  });
});

describe("bound model", () => {
  test("a caching provider compacts at its soft cap within the input room", () => {
    expect(
      boundModelOf(binding("anthropic", 200_000, 16_000, CACHES.anthropic)),
    ).toMatchObject({ softCapTokens: 170_000, cacheTtlMs: 300_000 });
    expect(
      boundModelOf(binding("anthropic", 100_000, 16_000, CACHES.anthropic))
        .softCapTokens,
    ).toBe(84_000);
    expect(
      boundModelOf(binding("openai-responses", 400_000, 32_000, CACHES.xai)),
    ).toMatchObject({ softCapTokens: 180_000, cacheTtlMs: 300_000 });
  });

  test("a provider without a prompt cache compacts at a share of its window and never goes cold", () => {
    const bound = boundModelOf(binding("openai-compatible", 100_000, 8_000));
    expect(bound.softCapTokens).toBe(60_000);
    expect(Number.isSafeInteger(bound.cacheTtlMs)).toBe(true);
  });
});
