import { describe, expect, test } from "bun:test";
import { CATALOG, isDirectorAction } from "../plugins/catalog.ts";
import type { Project } from "../plugins/discover.ts";
import { execute, executePause } from "../plugins/execute.ts";
import {
  handleSetPlanAnswer,
  PLAN_CHANGE_APPROVE_LABEL,
  PLAN_CHANGE_KEEP_LABEL,
  setPlanCommand,
} from "../coordinator/command-handlers.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import { agentsCommand } from "./agents.ts";
import {
  agentStartApprovalRefusal,
  factsOf,
  planFor,
  planText,
  readyPlanSteps,
} from "./plan.ts";
import type { ProjectData, Question } from "./project-types.ts";
import { pendingDocumentApproval } from "./project-routes-helpers.ts";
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

  test("holds stakeholder sign-off until the owner approves the build plan", async () => {
    const unapproved = makeHostProject(
      makeProjectData({ buildPlanFiled: true, buildPlanApproved: false }),
      { askBeforeBuild: true },
    );
    const blocked = await executePause(CATALOG, unapproved.project, {
      plugin: "stakeholder-approvals",
      action: "sign-off",
      input: {},
    });
    expect(typeof blocked).toBe("string");
    expect(blocked).toContain("build_plan");

    const approved = makeHostProject(
      makeProjectData({ buildPlanFiled: true, buildPlanApproved: true }),
      { askBeforeBuild: true },
    );
    const open = await executePause(CATALOG, approved.project, {
      plugin: "stakeholder-approvals",
      action: "sign-off",
      input: {},
    });
    expect(open).toMatchObject({
      plugin: "stakeholder-approvals",
      action: "sign-off",
    });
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

  test("keeps build_plan approved and un-gated when an approved v1 is revised to v2", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const planArtifact = data.artifacts[0];
    if (!planArtifact) throw new Error("Expected build_plan artifact");
    planArtifact.versions.push({
      version: 2,
      sha256: "def456",
      filedAt: "2026-01-02T00:02:00.000Z",
    });
    const stateFacts = factsOf(data, { askBeforeBuild: true });
    expect(stateFacts.facts.has("approved:build_plan")).toBe(true);
    expect(stateFacts.personFacts.has("approved:build_plan")).toBe(true);
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    expect(pendingDocumentApproval(data, steps, true)).toBeNull();

    const { project, startedInputs } = makeHostProject(data, {
      askBeforeBuild: true,
    });
    const outcome = await execute(CATALOG, project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });
    expect(outcome.isError).toBeUndefined();
    expect(startedInputs).toEqual([
      { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    ]);
  });

  test("gates and approves v2 when build_plan is revised to v2 before first approval", async () => {
    const data = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: false,
      skipDesign: true,
      skipStakeholder: true,
    });
    const planArtifact = data.artifacts[0];
    if (!planArtifact) throw new Error("Expected build_plan artifact");
    planArtifact.versions.push({
      version: 2,
      sha256: "def456",
      filedAt: "2026-01-02T00:02:00.000Z",
    });

    const beforeFacts = factsOf(data, { askBeforeBuild: true });
    expect(beforeFacts.facts.has("approved:build_plan")).toBe(false);
    expect(beforeFacts.personFacts.has("approved:build_plan")).toBe(false);
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    expect(pendingDocumentApproval(data, steps, true)).toEqual({
      artifactId: "art-bp",
      kind: "build_plan",
      title: "Build Plan",
      version: 2,
      gated: true,
    });

    const gated = makeHostProject(data, { askBeforeBuild: true });
    const gatedOutcome = await execute(CATALOG, gated.project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });
    expect(gatedOutcome.isError).toBe(true);
    expect(gatedOutcome.content).toContain("build_plan");
    expect(gated.startedInputs).toHaveLength(0);

    planArtifact.approvedVersion = 2;
    planArtifact.approvedAt = "2026-01-02T00:03:00.000Z";
    const approvedFacts = factsOf(data, { askBeforeBuild: true });
    expect(approvedFacts.facts.has("approved:build_plan")).toBe(true);
    expect(approvedFacts.personFacts.has("approved:build_plan")).toBe(true);
    expect(pendingDocumentApproval(data, steps, true)).toBeNull();

    // A later revision after v2's approval stays un-gated.
    planArtifact.versions.push({
      version: 3,
      sha256: "ghi789",
      filedAt: "2026-01-02T00:04:00.000Z",
    });
    expect(pendingDocumentApproval(data, steps, true)).toBeNull();
    const unblocked = makeHostProject(data, { askBeforeBuild: true });
    const outcome = await execute(CATALOG, unblocked.project, {
      plugin: "coder",
      action: "build",
      input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    });
    expect(outcome.isError).toBeUndefined();
    expect(unblocked.startedInputs).toEqual([
      { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
    ]);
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

  test("planText shows the next step without suggesting skipping it", () => {
    const data = makeProjectData({ buildPlanFiled: false });
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    const text = planText(steps);
    expect(text).toContain("Next:");
    expect(text).not.toContain("builder set_plan");
    expect(text).not.toContain("skipped");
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

function makePlanSession(
  initial: ProjectData,
  prefs?: Readonly<BuilderPreferences>,
  asked: Question[] = [],
): SessionContext {
  let data = initial;
  let questionSeq = 0;
  return {
    catalog: CATALOG,
    project: {
      get data() {
        return data;
      },
      ask: async (input: Omit<Question, "id">) => {
        const question: Question = {
          id: `q-${String(++questionSeq)}`,
          ...input,
        };
        asked.push(question);
        return question;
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
    facts: () => factsOf(data, prefs),
    planSteps: () => planFor(CATALOG, data, { open: [], answered: [] }),
  } as unknown as SessionContext;
}

function stepInputOf(
  step: NonNullable<ProjectData["plan"]>["steps"][number],
  extra?: Record<string, unknown>,
) {
  return "kind" in step
    ? { id: step.id, title: step.title, kind: step.kind, ...extra }
    : {
        id: step.id,
        title: step.title,
        plugin: step.plugin,
        action: step.action,
        input: step.input,
        ...extra,
      };
}

describe("builder set_plan command handler", () => {
  test("adopts ready-made plan and appends steps immediately without confirmation", async () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    const asked: Question[] = [];
    const session = makePlanSession(emptyData, undefined, asked);

    const adopted = await setPlanCommand(session, { plan: "build-web-app" });
    expect(adopted.isError).toBeUndefined();
    expect(asked).toHaveLength(0);
    const initialSteps = session.project.data.plan?.steps ?? [];
    expect(initialSteps.length).toBeGreaterThan(2);

    const appended = await setPlanCommand(session, {
      steps: [
        ...initialSteps.map((step) => stepInputOf(step)),
        { title: "Write launch checklist", kind: "launch_checklist" },
      ],
    });
    expect(appended.isError).toBeUndefined();
    expect(asked).toHaveLength(0);
    expect(session.project.data.plan?.steps).toHaveLength(
      initialSteps.length + 1,
    );
  });

  test("rejects approveReplace bypass flag and requires confirmation before skipping an unfinished step", async () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    const asked: Question[] = [];
    const session = makePlanSession(emptyData, undefined, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const second = initialSteps[1]!;

    // approveReplace is no longer accepted as a bypass flag
    const bypassRefused = await setPlanCommand(session, {
      steps: [],
      approveReplace: true,
    });
    expect(bypassRefused.isError).toBe(true);
    expect(asked).toHaveLength(0);
    expect(session.project.data.plan?.steps).toEqual(initialSteps);

    // Skipping an unfinished step opens a confirmation card without mutating the saved plan
    const skipPending = await setPlanCommand(session, {
      steps: initialSteps.map((step) =>
        step.id === second.id
          ? stepInputOf(step, {
              skipped: { why: "Not needed for this request." },
            })
          : stepInputOf(step),
      ),
    });
    expect(skipPending.isError).toBeUndefined();
    expect(skipPending.data).toEqual({
      card: "q-1",
      status: "pending_approval",
    });
    expect(session.project.data.plan?.steps).toEqual(initialSteps);

    const skipCard = asked[0];
    expect(skipCard?.resume?.mode).toBe("result");
    expect(skipCard?.resume?.call["command"]).toBe("set_plan");
    const skipPrompt =
      skipCard && "questions" in skipCard.asked
        ? skipCard.asked.questions?.[0]
        : undefined;
    expect(skipPrompt?.header).toBe("Change the plan");
    expect(skipPrompt?.question).toBe(`Skip "${second.title}"?`);
    expect(skipPrompt?.options?.map((opt) => opt.label)).toEqual([
      PLAN_CHANGE_APPROVE_LABEL,
      PLAN_CHANGE_KEEP_LABEL,
    ]);

    // Declining keeps the current plan intact and surfaces any custom note
    const declined = await handleSetPlanAnswer(
      session,
      skipCard!.resume!.call,
      {
        answers: { confirm: [PLAN_CHANGE_KEEP_LABEL] },
        details: { confirm: "Keep requirements first." },
      },
    );
    expect(declined.isError).toBeUndefined();
    expect(declined.content).toContain("kept the current plan");
    expect(declined.content).toContain("Keep requirements first.");
    expect(session.project.data.plan?.steps).toEqual(initialSteps);

    // Approving commits the skip and preserves plan metadata
    const approvedSkip = await handleSetPlanAnswer(
      session,
      skipCard!.resume!.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedSkip.isError).toBeUndefined();
    const updatedSecond = session.project.data.plan?.steps.find(
      (s) => s.id === second.id,
    );
    expect(updatedSecond?.skipped?.why).toBe("Not needed for this request.");
    expect(updatedSecond?.plan).toBe("build-web-app");
  });

  test("requires confirmation before replacing or dropping unfinished steps", async () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    const asked: Question[] = [];
    const session = makePlanSession(emptyData, undefined, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const first = initialSteps[0]!;

    // Replacing an unfinished step target opens a confirmation card without mutating until approved
    const replacePending = await setPlanCommand(session, {
      steps: initialSteps.map((step) =>
        step.id === first.id
          ? { id: step.id, title: "Write summary", kind: "summary" }
          : stepInputOf(step),
      ),
    });
    expect(replacePending.isError).toBeUndefined();
    expect(replacePending.data).toEqual({
      card: "q-1",
      status: "pending_approval",
    });
    expect(session.project.data.plan?.steps).toEqual(initialSteps);
    const replaceCard = asked[0];
    const replacePrompt =
      replaceCard && "questions" in replaceCard.asked
        ? replaceCard.asked.questions?.[0]
        : undefined;
    expect(replacePrompt?.question).toContain(first.title);
    expect(replacePrompt?.question).toContain("summary");

    const approvedReplace = await handleSetPlanAnswer(
      session,
      replaceCard!.resume!.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedReplace.isError).toBeUndefined();
    const replacedFirst = session.project.data.plan?.steps.find(
      (s) => s.id === first.id,
    );
    expect(
      replacedFirst && "kind" in replacedFirst ? replacedFirst.kind : undefined,
    ).toBe("summary");

    // Dropping unfinished steps (including wiping the plan) opens a confirmation card
    const stepsBeforeDrop = session.project.data.plan?.steps ?? [];
    const dropPending = await setPlanCommand(session, { steps: [] });
    expect(dropPending.isError).toBeUndefined();
    expect(dropPending.data).toEqual({
      card: "q-2",
      status: "pending_approval",
    });
    expect(session.project.data.plan?.steps).toEqual(stepsBeforeDrop);
    const dropCard = asked[1];
    const dropPrompt =
      dropCard && "questions" in dropCard.asked
        ? dropCard.asked.questions?.[0]
        : undefined;
    expect(dropPrompt?.question).toContain("Update the active plan");
    expect(dropPrompt?.question).toContain("step changes");

    const declinedDrop = await handleSetPlanAnswer(
      session,
      dropCard!.resume!.call,
      { reply: "Do not clear the plan." },
    );
    expect(declinedDrop.content).toContain("Do not clear the plan.");
    expect(session.project.data.plan?.steps).toEqual(stepsBeforeDrop);

    const approvedDrop = await handleSetPlanAnswer(
      session,
      dropCard!.resume!.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedDrop.isError).toBeUndefined();
    expect(session.project.data.plan?.steps).toEqual([]);
  });

  test("refuses stale set_plan confirmation when plan changed concurrently", async () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    const asked: Question[] = [];
    const session = makePlanSession(emptyData, undefined, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const second = initialSteps[1]!;

    // Open a confirmation card to skip an unfinished step.
    const skipPending = await setPlanCommand(session, {
      steps: initialSteps.map((step) =>
        step.id === second.id
          ? stepInputOf(step, {
              skipped: { why: "Skip based on older plan." },
            })
          : stepInputOf(step),
      ),
    });
    expect(skipPending.isError).toBeUndefined();
    const staleCard = asked[0];
    expect(staleCard?.resume?.call["baseUpdatedAt"]).toBe(
      session.project.data.plan?.updatedAt,
    );

    // Concurrent edit appends a new step while the confirmation card is still open.
    const appended = await setPlanCommand(session, {
      steps: [
        ...initialSteps.map((step) => stepInputOf(step)),
        { title: "Write launch checklist", kind: "launch_checklist" },
      ],
    });
    expect(appended.isError).toBeUndefined();
    const stepsAfterConcurrentEdit = session.project.data.plan?.steps ?? [];
    expect(stepsAfterConcurrentEdit).toHaveLength(initialSteps.length + 1);

    // Approving the stale confirmation card must refuse instead of clobbering the concurrent edit.
    const staleOutcome = await handleSetPlanAnswer(
      session,
      staleCard!.resume!.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(staleOutcome.isError).toBe(true);
    expect(staleOutcome.content).toContain("plan changed");
    expect(staleOutcome.content).toContain("Write launch checklist");
    expect(session.project.data.plan?.steps).toEqual(stepsAfterConcurrentEdit);
    expect(
      session.project.data.plan?.steps.find((s) => s.id === second.id)?.skipped,
    ).toBeUndefined();
  });

  test("refuses dropping a done step immediately without opening a confirmation card", async () => {
    const doneData = makeProjectData({
      buildPlanFiled: true,
      buildPlanApproved: true,
      skipDesign: true,
      skipStakeholder: true,
    });
    const first = doneData.plan?.steps[0];
    const doneAsked: Question[] = [];
    const doneSession = makePlanSession(
      {
        ...doneData,
        artifacts: [
          ...doneData.artifacts,
          {
            artifactId: "art-brief",
            kind: first && "kind" in first ? first.kind : "problem_brief",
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
      },
      undefined,
      doneAsked,
    );
    const doneView = doneSession
      .planSteps()
      .flatMap((s) => ("steps" in s ? s.steps : [s]))
      .find((s) => s.state === "done");
    expect(doneView).toBeDefined();
    const dropDone = await setPlanCommand(doneSession, {
      steps: (doneSession.project.data.plan?.steps ?? [])
        .filter((s) => s.id !== doneView?.id)
        .map((s) => stepInputOf(s)),
    });
    expect(dropDone.isError).toBe(true);
    expect(doneAsked).toHaveLength(0);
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

  test("rejects invalid kinds, done-step kind resets, and skipping done steps", async () => {
    const toStepInput = (
      step: NonNullable<ProjectData["plan"]>["steps"][number],
      extra?: Record<string, unknown>,
    ) =>
      "kind" in step
        ? { id: step.id, title: step.title, kind: step.kind, ...extra }
        : {
            id: step.id,
            title: step.title,
            plugin: step.plugin,
            action: step.action,
            input: step.input,
            ...extra,
          };
    const filedDoc = (kind: string, title: string) => ({
      artifactId: `art-${kind}`,
      kind,
      title,
      versions: [
        { version: 1, sha256: `hash-${kind}`, filedAt: "2099-01-01T00:00:00Z" },
      ],
    });
    const base = makeProjectData({ skipDesign: true, skipStakeholder: true });
    const session = makePlanSession({
      ...base,
      artifacts: [
        filedDoc("problem_brief", "Problem Brief"),
        filedDoc("product_requirements", "Product Requirements"),
      ],
    });
    const steps = session.project.data.plan?.steps ?? [];

    const genericRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step
          ? toStepInput(step, { kind: "document" })
          : toStepInput(step),
      ),
    });
    expect(genericRefused.isError).toBe(true);
    expect(genericRefused.content).toContain("problem_brief");
    expect(genericRefused.content).toContain("product_requirements");

    const bundleRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "build_plan"
          ? toStepInput(step, { kind: "app" })
          : toStepInput(step),
      ),
    });
    expect(bundleRefused.isError).toBe(true);
    expect(bundleRefused.content).toContain('Invalid document kind "app"');

    const mutateDoneRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "problem_brief"
          ? toStepInput(step, { kind: "summary" })
          : toStepInput(step),
      ),
    });
    expect(mutateDoneRefused.isError).toBe(true);
    expect(mutateDoneRefused.content).toContain('Keep kind "problem_brief"');

    const skipDoneRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "product_requirements"
          ? toStepInput(step, { skipped: { why: "bypass approval" } })
          : toStepInput(step),
      ),
    });
    expect(skipDoneRefused.isError).toBe(true);
    expect(skipDoneRefused.content).toContain("Cannot skip step");

    const views = session
      .planSteps()
      .flatMap((step) => ("steps" in step ? step.steps : [step]));
    expect(views.find((s) => s.title === "Write the brief")?.state).toBe(
      "done",
    );
    expect(views.find((s) => s.title === "Write the requirements")?.state).toBe(
      "done",
    );

    const customAdded = await setPlanCommand(session, {
      steps: [
        ...steps.map((step) => toStepInput(step)),
        { title: "Write market analysis", kind: "market_analysis" },
      ],
    });
    expect(customAdded.isError).toBeUndefined();
  });
});

describe("ungated document approval", () => {
  const brief = (...filedAt: string[]): ProjectData["artifacts"][number] => ({
    artifactId: "art-brief",
    kind: "problem_brief",
    title: "Problem Brief",
    versions: filedAt.map((at, index) => ({
      version: index + 1,
      sha256: `brief-${String(index + 1)}`,
      filedAt: at,
    })),
  });
  const pendingFor = (artifacts: ProjectData["artifacts"]) => {
    const data: ProjectData = { ...makeProjectData({}), artifacts };
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    return pendingDocumentApproval(data, steps, true);
  };

  test("offers the first problem_brief for approval", () => {
    expect(pendingFor([brief("2026-01-02T00:00:00.000Z")])).toEqual({
      artifactId: "art-brief",
      kind: "problem_brief",
      title: "Problem Brief",
      version: 1,
      gated: false,
    });
  });

  test("keeps a problem_brief revised after product_requirements approval out of the prompt box", () => {
    expect(
      pendingFor([
        brief("2026-01-02T00:00:00.000Z", "2026-01-02T00:03:00.000Z"),
        {
          artifactId: "art-prd",
          kind: "product_requirements",
          title: "Product Requirements",
          versions: [
            {
              version: 1,
              sha256: "prd-1",
              filedAt: "2026-01-02T00:01:00.000Z",
            },
          ],
          approvedVersion: 1,
          approvedAt: "2026-01-02T00:02:00.000Z",
        },
      ]),
    ).toBeNull();
  });

  test.each(["design_option", "design", "app"])(
    "keeps a problem_brief out of the prompt box once a %s is filed",
    (kind) => {
      const progress: ProjectData["artifacts"][number] = {
        artifactId: `art-${kind}`,
        kind,
        title: kind,
        versions: [
          { version: 1, sha256: kind, filedAt: "2026-01-02T00:01:00.000Z" },
        ],
      };
      expect(
        pendingFor([brief("2026-01-02T00:00:00.000Z"), progress]),
      ).toBeNull();
      expect(
        pendingFor([
          brief("2026-01-02T00:00:00.000Z", "2026-01-02T00:02:00.000Z"),
          progress,
        ]),
      ).toBeNull();
    },
  );
});

describe("builder agents start approval gate", () => {
  const filedDoc = (kind: string, title: string, approved = false) => ({
    artifactId: `art-${kind}`,
    kind,
    title,
    versions: [
      { version: 1, sha256: `hash-${kind}`, filedAt: "2099-01-01T00:00:00Z" },
    ],
    ...(approved
      ? { approvedVersion: 1, approvedAt: "2099-01-01T00:01:00Z" }
      : {}),
  });

  const gateRefusal = (
    data: ProjectData,
    kind?: string,
    cards = {
      open: [] as { plugin: string; action: string }[],
      answered: [] as { plugin: string; action: string }[],
    },
  ) =>
    agentStartApprovalRefusal(
      CATALOG,
      planFor(CATALOG, data, cards),
      factsOf(data, { askBeforeBuild: true }),
      kind,
    );

  test("refuses bypasses while allowing revisions of unapproved documents", async () => {
    const prdUnapproved: ProjectData = {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [filedDoc("product_requirements", "Product Requirements")],
    };
    const prdBlocked = await agentsCommand(
      makePlanSession(prdUnapproved, { askBeforeBuild: true }),
      { operation: "start", id: "Build app v1 in app/server.js" },
    );
    expect(prdBlocked.isError).toBe(true);
    expect(prdBlocked.content).toContain("product_requirements");
    expect(prdBlocked.content).toContain(
      "Do not mention blocked steps, refused actions, or internal approval gates.",
    );
    expect(gateRefusal(prdUnapproved, "product_requirements")).toBeUndefined();
    expect(gateRefusal(prdUnapproved, "build_plan")).toContain(
      "product_requirements",
    );

    const buildPlanUnapproved: ProjectData = {
      ...makeProjectData({ skipDesign: true, skipStakeholder: false }),
      artifacts: [
        filedDoc("product_requirements", "Product Requirements", true),
        filedDoc("build_plan", "Build Plan"),
      ],
    };
    const buildBlocked = await agentsCommand(
      makePlanSession(buildPlanUnapproved, { askBeforeBuild: true }),
      { operation: "start", id: "Build app v1 in app/server.js" },
    );
    expect(buildBlocked.isError).toBe(true);
    expect(buildBlocked.content).toContain("Build the app");
    expect(buildBlocked.content).toContain("build_plan");
    expect(buildBlocked.content).toContain("builder execute");
    expect(gateRefusal(buildPlanUnapproved, "build_plan")).toBeUndefined();
    expect(gateRefusal(buildPlanUnapproved, "user_manual")).toContain(
      "prerequisites are not met",
    );
  });

  test("gates pending design review and allows helper agents when no gate blocks", () => {
    const emptyData: ProjectData = {
      plan: null,
      following: [],
      artifacts: [],
      runs: [],
      rules: [],
      values: {},
    };
    expect(gateRefusal(emptyData)).toBeUndefined();

    const earlyData = makeProjectData({});
    expect(gateRefusal(earlyData)).toBeUndefined();
    expect(gateRefusal(earlyData, "app")).toContain("Build the app");
    expect(gateRefusal(earlyData, "user_manual")).toContain(
      "prerequisites are not met",
    );

    const prdApprovedChooseLook: ProjectData = {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [
        filedDoc("product_requirements", "Product Requirements", true),
      ],
    };
    expect(gateRefusal(prdApprovedChooseLook)).toContain("Choose the look");

    const designReviewPending: ProjectData = {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [
        filedDoc("product_requirements", "Product Requirements", true),
        filedDoc("design_option", "Design Option"),
      ],
    };
    const designAnswered = {
      open: [],
      answered: [
        { plugin: "designer", action: "design-application" },
        { plugin: "designer", action: "decide-layout" },
      ],
    };
    expect(
      gateRefusal(designReviewPending, undefined, designAnswered),
    ).toContain("Review the design");

    const readyData: ProjectData = {
      ...makeProjectData({ skipDesign: true, skipStakeholder: true }),
      artifacts: [
        filedDoc("product_requirements", "Product Requirements", true),
        filedDoc("build_plan", "Build Plan", true),
      ],
    };
    expect(gateRefusal(readyData)).toBeUndefined();

    const unapprovedNoAsk: ProjectData = {
      ...makeProjectData({
        skipDesign: true,
        skipStakeholder: true,
        approvalsAsks: false,
      }),
      artifacts: [filedDoc("build_plan", "Build Plan")],
    };
    expect(gateRefusal(unapprovedNoAsk)).toBeUndefined();
  });

  test("settles a document filed in the same millisecond its step was added", () => {
    const added = "2099-01-01T00:00:00Z";
    const step = { id: "s-1", title: "Plan it", kind: "build_plan", added };
    const data: ProjectData = {
      ...makeProjectData({}),
      plan: { steps: [step], updatedAt: added },
      artifacts: [filedDoc("build_plan", "Build Plan")],
    };
    const [view] = planFor(CATALOG, data, { open: [], answered: [] });
    expect(view?.state).toBe("done");
  });
});
