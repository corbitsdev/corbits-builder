import { describe, expect, test } from "bun:test";
import { CATALOG, isDirectorAction } from "../plugins/catalog.ts";
import type { Project } from "../plugins/discover.ts";
import { execute, executePause } from "../plugins/execute.ts";
import { setPlanCommand } from "../coordinator/command-handlers.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import { factsOf, planFor, planText, readyPlanSteps } from "./plan.ts";
import type { ProjectData } from "./project-types.ts";
import { DEFAULT_PERSONA, persona } from "../coordinator/prompt.ts";
import type { SessionContext } from "./shared.ts";

const SAMPLE_INSTRUCTION =
  "Build the web application on the web-app starter using the filed build plan and default theme.";

function makeProjectData(options: {
  buildPlanFiled?: boolean;
  buildPlanApproved?: boolean;
  skipDesign?: boolean;
  skipStakeholder?: boolean;
  approvalsAsks?: boolean;
}): ProjectData {
  let seq = 0;
  const steps =
    readyPlanSteps(CATALOG, "build-web-app", () => `s-${String(++seq)}`) ?? [];
  const skipMark = {
    by: "coordinator" as const,
    why: "not needed for this request",
    at: "2026-01-01T00:00:00.000Z",
  };
  const mappedSteps = steps.map((step) => {
    if ("plugin" in step && step.plugin === "designer" && options.skipDesign) {
      return { ...step, skipped: skipMark };
    }
    if (
      "plugin" in step &&
      step.plugin === "stakeholder-approvals" &&
      options.skipStakeholder
    ) {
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
    values:
      options.approvalsAsks === undefined
        ? {}
        : { "approvals.asks": options.approvalsAsks },
  };
}

function makeHostProject(
  data: ProjectData,
  prefs?: Readonly<BuilderPreferences>,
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
    state: async () => ({
      facts: new Set(["app_exists"]),
      personFacts: new Set(),
      asksApprovals: false,
    }),
    values: async (names) =>
      Object.fromEntries(
        names.map((name) => [
          name,
          name === "cloudflare.terms" ? termsValue : undefined,
        ]),
      ),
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
    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: true,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBe(true);
    expect(startedInputs).toHaveLength(0);
    expect(outcome.content).toContain("build_plan");
    expect(outcome.content).toContain("designer review");
    expect(outcome.content).toContain("builder set_plan");
  });

  test("unblocks coder build when design steps are skipped and build_plan is approved", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: true,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("run-coder-1");
    expect(startedInputs).toEqual([
      { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    ]);
  });

  test("re-gates build_plan when a coordinator rewrites an approved v1 to unapproved v2", () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const planArtifact = data.artifacts[0]!;
    planArtifact.versions.push({
      version: 2,
      sha256: "def456",
      filedAt: "2026-01-02T00:02:00.000Z",
    });
    const stateFacts = factsOf(data, { askBeforeBuild: true });
    expect(stateFacts.facts.has("approved:build_plan")).toBe(false);
    expect(stateFacts.personFacts.has("approved:build_plan")).toBe(false);
  });

  test("unblocks coder build when askBeforeBuild preference is false", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: true,
      skipStakeholder: true,
    });
    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: false,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("run-coder-1");
    expect(startedInputs).toEqual([
      { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    ]);
  });

  test("unblocks coder build when person left approvals to Builder", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: false,
      skipStakeholder: true,
      approvalsAsks: false,
    });
    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: true,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("run-coder-1");
    expect(startedInputs).toHaveLength(1);
  });

  test("planText formats skip hint using builder set_plan skipped reason", () => {
    const data = makeProjectData({ buildPlanFiled: false });
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    const text = planText(steps);
    expect(text).toContain("builder set_plan");
    expect(text).toContain("skipped");
    expect(text).toContain("s-1");
  });
});

describe("deep starter build_plan gate", () => {
  test("gates build_plan on web-app starter while allowing bare builds and coder change without one", async () => {
    const buildAction = CATALOG.action("coder", "build");
    const changeAction = CATALOG.action("coder", "change");
    if (
      !buildAction ||
      !isDirectorAction(buildAction) ||
      !changeAction ||
      !isDirectorAction(changeAction)
    ) {
      throw new Error("Expected coder build and change workflow actions");
    }
    const noPlanData = makeProjectData({
      buildPlanFiled: false,
      skipDesign: true,
      skipStakeholder: true,
    });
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
    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: false,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: SAMPLE_INSTRUCTION,
    });

    expect(outcome.isError).toBeUndefined();
    expect(outcome.content).toContain("run-coder-1");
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
    expect(outcome.content).toContain("builder execute coder build");
    expect(outcome.content).toContain("instruction");
    expect(outcome.content).toContain(
      "builder discover --plugin coder --action build",
    );
  });

  test("Cloudflare consent passes when fresh and pauses when expired", async () => {
    const freshIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const expiredIso = new Date(Date.now() - 61 * 60 * 1000).toISOString();
    expect(
      await executePause(CATALOG, makeConsentProject(freshIso), {
        plugin: "cloudflare",
        action: "publish",
      }),
    ).toBeUndefined();
    expect(
      await executePause(CATALOG, makeConsentProject(expiredIso), {
        plugin: "cloudflare",
        action: "publish",
      }),
    ).toEqual({
      plugin: "cloudflare",
      action: "account",
      input: {},
      resume: "rerun",
    });
  });
});

describe("coordinator persona", () => {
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
        {
          id: "r3",
          rule: "personality: direct; verbosity: terse; technical_speak: technical",
          why: "test",
        },
      ])
      .settings();
    expect(explicit).toEqual({
      personality: "direct",
      verbosity: "terse",
      technicalSpeak: "technical",
    });
  });
});

function makePlanSession(initial: ProjectData): SessionContext {
  let data = initial;
  return {
    catalog: CATALOG,
    project: {
      get data() {
        return data;
      },
      record: async (change: unknown) => {
        const c = change as {
          type: string;
          plan?: ProjectData["plan"];
          handles?: string[];
        };
        if (c.type === "plan.saved" && c.plan) data = { ...data, plan: c.plan };
        if (c.type === "following.set" && c.handles)
          data = { ...data, following: c.handles };
      },
    },
    planSteps: () => planFor(CATALOG, data, { open: [], answered: [] }),
  } as unknown as SessionContext;
}

describe("builder set_plan command handler", () => {
  test("adopts ready-made plan, preserves metadata on overwrite, skips with reason, and enforces canDrop + wipe guards", async () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    const session = makePlanSession(emptyData);

    // Adopt ready-made plan
    const adopted = await setPlanCommand(session, { plan: "build-web-app" });
    expect(adopted.isError).toBeUndefined();
    const initialSteps = session.project.data.plan?.steps ?? [];
    expect(initialSteps.length).toBeGreaterThan(2);
    const first = initialSteps[0]!;
    const second = initialSteps[1]!;

    // Refuses wiping active unfinished plan without skip reasons or approveReplace
    const wipeRefused = await setPlanCommand(session, { steps: [] });
    expect(wipeRefused.isError).toBe(true);
    expect(session.project.data.plan?.steps).toEqual(initialSteps);
    expect((wipeRefused.data as { status?: string }).status).toBe("pending");

    // Skips a step with explicit skipped.why while preserving kept step id and plan metadata
    const skipped = await setPlanCommand(session, {
      steps: initialSteps.map((step) =>
        step.id === second.id
          ? "kind" in step
            ? {
                id: step.id,
                title: step.title,
                kind: step.kind,
                skipped: { why: "Not needed for this request." },
              }
            : {
                id: step.id,
                title: step.title,
                plugin: step.plugin,
                action: step.action,
                input: step.input,
                skipped: { why: "Not needed for this request." },
              }
          : "kind" in step
            ? { id: step.id, title: step.title, kind: step.kind }
            : {
                id: step.id,
                title: step.title,
                plugin: step.plugin,
                action: step.action,
                input: step.input,
              },
      ),
    });
    expect(skipped.isError).toBeUndefined();
    const updatedSecond = session.project.data.plan?.steps.find(
      (s) => s.id === second.id,
    );
    expect(updatedSecond?.skipped?.why).toBe("Not needed for this request.");
    expect(updatedSecond?.plan).toBe("build-web-app");

    // Enforces canDrop: cannot drop a done step
    const doneData = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    // Mark first outcome step as done by adding an artifact after its added timestamp
    const doneSession = makePlanSession({
      ...doneData,
      artifacts: [
        ...doneData.artifacts,
        {
          artifactId: "art-brief",
          kind: "kind" in first ? first.kind : "problem_brief",
          title: "Brief",
          versions: [
            {
              version: 1,
              sha256: "hash1",
              filedAt: "2099-01-01T00:00:00.000Z",
            },
          ],
        },
      ],
    });
    const doneView = doneSession
      .planSteps()
      .flatMap((s) => ("steps" in s ? s.steps : [s]))
      .find((s) => s.state === "done");
    expect(doneView).toBeDefined();
    const dropDone = await setPlanCommand(doneSession, {
      steps: (doneSession.project.data.plan?.steps ?? [])
        .filter((s) => s.id !== doneView?.id)
        .map((s) =>
          "kind" in s
            ? { id: s.id, title: s.title, kind: s.kind }
            : {
                id: s.id,
                title: s.title,
                plugin: s.plugin,
                action: s.action,
                input: s.input,
              },
        ),
    });
    expect(dropDone.isError).toBe(true);
    expect(
      doneSession.project.data.plan?.steps.some((s) => s.id === doneView?.id),
    ).toBe(true);
  });

  test("readyPlanSteps clones input, approval, and requires so project plans never alias CATALOG", () => {
    let seq = 0;
    const first =
      readyPlanSteps(CATALOG, "build-web-app", () => `a-${String(++seq)}`) ??
      [];
    const second =
      readyPlanSteps(CATALOG, "build-web-app", () => `b-${String(++seq)}`) ??
      [];

    const pairs = first.flatMap((a, index) => {
      const b = second[index];
      if (!b || "kind" in a || "kind" in b) return [];
      return [[a, b] as const];
    });
    expect(pairs.length).toBeGreaterThan(0);

    for (const [a, b] of pairs) {
      expect(a.input).not.toBe(b.input);
      a.input["mutated"] = true;
      expect(b.input["mutated"]).toBeUndefined();
    }

    const approvalPairs = pairs.flatMap(([a, b]) => {
      const aApproval: unknown = Reflect.get(a, "approval");
      const bApproval: unknown = Reflect.get(b, "approval");
      return aApproval !== undefined && bApproval !== undefined
        ? [[aApproval, bApproval] as const]
        : [];
    });
    for (const [aApproval, bApproval] of approvalPairs) {
      expect(aApproval).not.toBe(bApproval);
    }

    const requiresPairs = pairs.flatMap(([a, b]) => {
      const aReq: unknown = Reflect.get(a, "requires");
      const bReq: unknown = Reflect.get(b, "requires");
      return Array.isArray(aReq) && Array.isArray(bReq)
        ? [[aReq, bReq] as const]
        : [];
    });
    for (const [aReq, bReq] of requiresPairs) {
      expect(aReq).not.toBe(bReq);
      aReq.push("tampered");
      expect(bReq).not.toContain("tampered");
    }
  });
});
