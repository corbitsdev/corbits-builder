import { describe, expect, test } from "bun:test";
import { runCall } from "@corbits-builder/isolation/host";
import type { HostTool } from "@corbits-builder/isolation/tools";
import { CATALOG, isWorkflowAction } from "../plugins/catalog.ts";
import type { Project } from "../plugins/discover.ts";
import { execute } from "../plugins/execute.ts";
import { factsOf, planFor, planText, readyPlanSteps } from "../projects/plan.ts";
import type { ProjectData } from "../projects/project-types.ts";

const SAMPLE_INSTRUCTION = "Build the web application on the web-app starter using the filed build plan and default theme.";

function makeProjectData(options: {
  buildPlanFiled?: boolean;
  buildPlanApproved?: boolean;
  skipDesign?: boolean;
  skipStakeholder?: boolean;
  approvalsAsks?: boolean;
}): ProjectData {
  let seq = 0;
  const steps = readyPlanSteps(CATALOG, "build-web-app", () => `s-${String(++seq)}`) ?? [];
  const skipMark = { by: "coordinator" as const, why: "not needed for this request", at: "2026-01-01T00:00:00.000Z" };
  const mappedSteps = steps.map((step) => {
    if ("plugin" in step && step.plugin === "designer" && options.skipDesign) {
      return { ...step, skipped: skipMark };
    }
    if ("plugin" in step && step.plugin === "stakeholder-approvals" && options.skipStakeholder) {
      return { ...step, skipped: skipMark };
    }
    return step;
  });

  const artifacts: ProjectData["artifacts"] = options.buildPlanFiled
    ? [
        {
          artifactId: "art-bp",
          kind: "build_plan",
          title: "Build Plan",
          versions: [
            {
              version: 1,
              sha256: "abc123",
              filedAt: "2026-01-02T00:00:00.000Z",
            },
          ],
          ...(options.buildPlanApproved
            ? { approvedVersion: 1, approvedAt: "2026-01-02T00:01:00.000Z" }
            : {}),
        },
      ]
    : [];

  return {
    plan: { steps: mappedSteps, updatedAt: "2026-01-01T00:00:00.000Z" },
    following: ["build-web-app"],
    artifacts,
    runs: [],
    rules: [],
    checks: [],
    values: options.approvalsAsks === undefined ? {} : { "approvals.asks": options.approvalsAsks },
  };
}

function makeHostProject(
  data: ProjectData,
  prefs?: Readonly<Record<string, unknown>>,
): { project: Project; startedInputs: unknown[] } {
  const startedInputs: unknown[] = [];
  const stateFacts = factsOf(data, prefs);
  const steps = planFor(CATALOG, data, { open: [], answered: [] });
  const project: Project = {
    appStarters: CATALOG.appStarters,
    heldBack: (runIds) => `held back: ${runIds}`,
    state: async () => ({
      facts: stateFacts.facts,
      personFacts: stateFacts.personFacts,
      asksApprovals: stateFacts.asksApprovals,
      artifacts: data.artifacts.map(({ kind, title }) => ({ kind, title })),
    }),
    values: async () => ({}),
    working: async () => [],
    following: async () => data.following,
    plan: async () => ({ steps }),
    hasCredential: async () => true,
    workStanding: async () => ({ admitted: true }),
    deploy: async () => ({ runId: "run-1" }),
    startConcepts: async () => [],
    start: async (_action, input) => {
      startedInputs.push(input);
      return { runs: [{ runId: "run-coder-1" }], notStarted: [] };
    },
  };
  return { project, startedInputs };
}

describe("1. Execution gate unblocking for coder build", () => {
  test("keeps approval gate active when design is not skipped and askBeforeBuild is on", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: false,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, { askBeforeBuild: true });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBe(true);
    expect(startedInputs).toHaveLength(0);
    expect(outcome.content).toContain('Plan step "Build the app" waits for the person\'s go-ahead:');
    expect(outcome.content).toContain("build_plan");
    expect(outcome.content).toContain("designer review");
    expect(outcome.content).toContain("builder plan skip --stepIds");
  });

  test("unblocks coder build when design steps are skipped and build_plan is approved", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, { askBeforeBuild: true });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("Started coder build as run-coder-1.");
    expect(startedInputs).toEqual([{ instruction: SAMPLE_INSTRUCTION, starter: "web-app" }]);
  });

  test("unblocks coder build when askBeforeBuild preference is false", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, { askBeforeBuild: false });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("Started coder build as run-coder-1.");
    expect(startedInputs).toEqual([{ instruction: SAMPLE_INSTRUCTION, starter: "web-app" }]);
  });

  test("unblocks coder build when person left approvals to Builder (approvals.asks = false)", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: false,
      skipStakeholder: true,
      approvalsAsks: false,
    });
    const { project, startedInputs } = makeHostProject(data, { askBeforeBuild: true });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("Started coder build as run-coder-1.");
    expect(startedInputs).toHaveLength(1);
  });

  test("planText formats skip hint with JSON array syntax for --stepIds", () => {
    const data = makeProjectData({ buildPlanFiled: false });
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    const text = planText(steps);
    expect(text).toContain(`builder plan skip --stepIds '["s-1"]'`);
  });
});

describe("4. Deep starter build_plan gate", () => {
  test("gates build_plan on web-app starter while allowing bare builds and coder change without one", async () => {
    const buildAction = CATALOG.action("coder", "build");
    const changeAction = CATALOG.action("coder", "change");
    if (!buildAction || !isWorkflowAction(buildAction) || !changeAction || !isWorkflowAction(changeAction)) {
      throw new Error("Expected coder build and change workflow actions");
    }
    const noPlanData = makeProjectData({ buildPlanFiled: false, skipDesign: true, skipStakeholder: true });
    const { project } = makeHostProject(noPlanData, { askBeforeBuild: false });

    let refusal: unknown;
    try {
      await buildAction.starter.run(
        buildAction.builder.start,
        { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
        project,
        "",
      );
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(Error);
    expect(String(refusal)).toContain(".inputs/build-plan.md");

    const bareResult = await buildAction.starter.run(
      buildAction.builder.start,
      { instruction: SAMPLE_INSTRUCTION, starter: "bare" },
      project,
      "",
    );
    expect(bareResult.runs).toEqual([{ runId: "run-1" }]);

    const changeResult = await changeAction.starter.run(
      changeAction.builder.start,
      { instruction: "Tighten the table padding." },
      project,
      "",
    );
    expect(changeResult.runs).toEqual([{ runId: "run-1" }]);
  });
});

describe("2. Plain prose --input on builder execute", () => {
  test("wraps plain prose string as { instruction } for actions accepting instruction", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, { askBeforeBuild: false });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: SAMPLE_INSTRUCTION,
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("Started coder build as run-coder-1.");
    expect(startedInputs).toEqual([{ instruction: SAMPLE_INSTRUCTION }]);
  });

  test("returns actionable next command when required input fields are missing", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project } = makeHostProject(data, { askBeforeBuild: false });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
    });

    expect(outcome.isError).toBe(true);
    expect(outcome.content).toContain('Next: builder execute coder build --input \'{"instruction":"..."}\'');
    expect(outcome.content).toContain("builder discover --plugin coder --action build");
  });
});

describe("3. Actionable CLI error guidance in isolation host", () => {
  const sampleTools: HostTool[] = [
    {
      name: "plan",
      description: "Shows and changes the plan.",
      inputSchema: {
        type: "object",
        properties: {
          operation: { enum: ["show", "add", "set", "remove", "skip"] },
          stepIds: { type: "array", items: { type: "string" } },
          steps: { type: "array", items: { type: "object" } },
          why: { type: "string" },
        },
        required: ["operation"],
      },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "agents",
      description: "Starts and steers agents.",
      inputSchema: { type: "object", properties: { operation: { enum: ["list", "start"] } } },
      run: async () => ({ content: "ok" }),
    },
    {
      name: "discover",
      description: "Finds plugin actions and skills.",
      inputSchema: { type: "object", properties: { query: { type: "string" } } },
      run: async () => ({ content: "ok" }),
    },
  ];

  test("gives copy-pasteable JSON array example when --stepIds receives a comma-separated string", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["plan", "skip", "--stepIds", "s-1,s-2", "--why", "skip design"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(2);
    expect(result.err).toBe(`stepIds must be a JSON array, for example: --stepIds '["s-1","s-2"]'`);
  });

  test("lists closest valid commands for unknown subcommand like builder status", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["status"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain('builder has no command "status".');
    expect(result.err).toContain("builder plan show");
    expect(result.err).toContain("builder agents list");
    expect(result.err).toContain("builder discover");
  });

  test("fuzzy-matches typos like builder discovr to builder discover", async () => {
    const result = await runCall(sampleTools, {
      plugin: "builder",
      argv: ["discovr"],
      stdin: "",
      cwd: "/tmp",
    });

    expect(result.code).toBe(127);
    expect(result.err).toContain("builder discover");
  });
});
