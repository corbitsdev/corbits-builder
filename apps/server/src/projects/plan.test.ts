import { describe, expect, test } from "bun:test";
import { CATALOG, isWorkflowAction } from "../plugins/catalog.ts";
import type { Project } from "../plugins/discover.ts";
import { execute, executePause } from "../plugins/execute.ts";
import { factsOf, planFor, planText, readyPlanSteps } from "./plan.ts";
import type { ProjectData } from "./project-types.ts";
import { coordinatorPrompt, DEFAULT_PERSONA, persona } from "./prompt.ts";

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

function makeConsentProject(termsValue: unknown): Project {
  return {
    state: async () => ({ facts: new Set(["app_exists"]), personFacts: new Set(), asksApprovals: false }),
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, name === "cloudflare.terms" ? termsValue : undefined])),
    following: async () => [],
    start: async () => ({ runs: [], notStarted: [] }),
    plan: async () => ({ steps: [] }),
    hasCredential: async () => false,
    workStanding: async () => ({ admitted: true }),
    appStarters: new Map(),
    working: async () => [],
    heldBack: () => "",
    deploy: async () => ({ runId: "run-stub" }),
    startConcepts: async () => [],
  };
}

describe("coder build execution gates", () => {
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

  test("unblocks coder build when person left approvals to Builder", async () => {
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

describe("deep starter build_plan gate", () => {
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

describe("plain prose --input and consent expiry", () => {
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

  test("Cloudflare consent passes when fresh and pauses when expired", async () => {
    const freshIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const expiredIso = new Date(Date.now() - 61 * 60 * 1000).toISOString();
    expect(await executePause(CATALOG, makeConsentProject(freshIso), { plugin: "cloudflare", action: "publish" })).toBeUndefined();
    expect(await executePause(CATALOG, makeConsentProject(expiredIso), { plugin: "cloudflare", action: "publish" })).toEqual({
      plugin: "cloudflare",
      action: "account",
      input: {},
      resume: "rerun",
    });
  });

  test("exa plugin is registered in the catalog with default-enabled settings and web-search skill", () => {
    const exa = CATALOG.installed("exa");
    expect(exa).toBeDefined();
    expect(exa?.label).toBe("Exa Search");
    expect(CATALOG.pluginSettings.get("exa")?.enabled).toBe(true);
    expect(CATALOG.skills.get("web-search")?.plugin).toBe("exa");
  });
});

describe("coordinator prompt and persona", () => {
  test("removes specialist priming from mechanics while keeping user-reply ban and single-writer rule", () => {
    const rendered = coordinatorPrompt([]);
    const mechanics = rendered.split("## Working With the Person")[0] ?? "";
    expect(mechanics.toLowerCase()).not.toContain("specialist");
    expect(mechanics).toContain("Run independent research, design, and document tasks in parallel, while running app/ code edits one at a time.");
    expect(rendered).toContain("keep internal Builder terms (such as plugin, specialist, subagent, or CLI commands) out of your replies");
  });

  test("parseRulePersona ignores incidental words like brief or formal and honors explicit key:value rules", () => {
    const incidental = persona()
      .fromRules([
        { id: "r1", rule: "Write the problem brief first.", why: "test" },
        { id: "r2", rule: "Do not be so formal in product copy.", why: "test" },
      ])
      .settings();
    expect(incidental).toEqual(DEFAULT_PERSONA);

    const explicit = persona()
      .fromRules([
        { id: "r3", rule: "personality: direct; verbosity: terse; technical_speak: technical", why: "test" },
      ])
      .settings();
    expect(explicit).toEqual({ personality: "direct", verbosity: "terse", technicalSpeak: "technical" });
  });
});
