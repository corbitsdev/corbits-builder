import { describe, expect, test } from "bun:test";
import { actionSteps } from "@corbits-builder/plan";
import { CATALOG, isDirectorAction } from "../plugins/catalog.ts";
import type { Project } from "../plugins/discover.ts";
import { execute, executePause } from "../plugins/execute.ts";
import { approvalWaits, recoveryActions } from "../plugins/facts.ts";
import {
  handleSetPlanAnswer,
  PLAN_CHANGE_APPROVE_LABEL,
  PLAN_CHANGE_KEEP_LABEL,
  setPlanCommand,
} from "../coordinator/command-handlers.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import {
  agentStartApprovalRefusal,
  factsOf,
  pendingDocumentApproval,
  listedArtifacts,
  planFor,
  planText,
  readyPlanSteps,
  type Cards,
} from "./plan.ts";
import type { Change, ProjectData, Question } from "./project-types.ts";
import { DEFAULT_PERSONA, persona } from "../coordinator/prompt.ts";

type PlanSession = Parameters<typeof setPlanCommand>[0];
type PlanStep = NonNullable<ProjectData["plan"]>["steps"][number];

const EMPTY_DATA: ProjectData = {
  plan: null,
  following: [],
  artifacts: [],
  runs: [],
  rules: [],
  values: {},
};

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
  const skipMark: NonNullable<PlanStep["skipped"]> = {
    by: "coordinator",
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

function filedDoc(
  kind: string,
  title: string,
  approved = false,
): ProjectData["artifacts"][number] {
  const artifact: ProjectData["artifacts"][number] = {
    artifactId: `art-${kind}`,
    kind,
    title,
    versions: [
      { version: 1, sha256: `hash-${kind}`, filedAt: "2099-01-01T00:00:00Z" },
    ],
  };
  if (approved) {
    artifact.approvedVersion = 1;
    artifact.approvedAt = "2099-01-01T00:01:00Z";
  }
  return artifact;
}

function makeHostProject(
  data: ProjectData,
  prefs?: Readonly<BuilderPreferences>,
  cards: Cards = { open: [], answered: [] },
): { project: Project; startedInputs: unknown[] } {
  const startedInputs: unknown[] = [];
  const stateFacts = factsOf(data, prefs);
  const steps = planFor(CATALOG, data, cards);
  const project: Project = {
    appStarters: CATALOG.appStarters,
    heldBack: (runIds) => `held back: ${runIds}`,
    state: async () => ({
      facts: stateFacts.facts,
      personFacts: stateFacts.personFacts,
      approvalGates: stateFacts.approvalGates,
      artifacts: listedArtifacts(data),
    }),
    values: async () => ({}),
    working: async () => [],
    following: async () => data.following,
    plan: async () => ({ steps }),
    hasCredential: async () => true,
    workStanding: async () => ({ admitted: true }),
    deploy: async () => ({ runId: "run-1" }),
    startConcepts: async () => [],
    startTogether: async () => [],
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
      approvalGates: { design: false, build: false },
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
    startTogether: async () => [],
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

  test("blocks build until the first plan approval and allows later revisions", async () => {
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
    expect(
      pendingDocumentApproval(data, steps, beforeFacts.approvalGates),
    ).toEqual({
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
    planArtifact.versions.push({
      version: 3,
      sha256: "ghi789",
      filedAt: "2026-01-02T00:04:00.000Z",
    });
    const approvedFacts = factsOf(data, { askBeforeBuild: true });
    expect(approvedFacts.facts.has("approved:build_plan")).toBe(true);
    expect(approvedFacts.personFacts.has("approved:build_plan")).toBe(true);
    expect(
      pendingDocumentApproval(data, steps, approvedFacts.approvalGates),
    ).toBeNull();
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
  initial = EMPTY_DATA,
  asked: Question[] = [],
): PlanSession {
  let data = initial;
  return {
    catalog: CATALOG,
    project: {
      get data() {
        return data;
      },
      ask: async (input: Omit<Question, "id">) => {
        const question = { ...input, id: `q-${String(asked.length + 1)}` };
        asked.push(question);
        return question;
      },
      record: async (change: Change) => {
        if (change.type === "plan.saved") data = { ...data, plan: change.plan };
        if (change.type === "following.set")
          data = { ...data, following: change.handles };
      },
    },
    planSteps: () => planFor(CATALOG, data, { open: [], answered: [] }),
  };
}

function stepInputOf(step: PlanStep, extra?: Record<string, unknown>) {
  const base = { id: step.id, title: step.title };
  if ("kind" in step) return { ...base, kind: step.kind, ...extra };
  return {
    ...base,
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    ...extra,
  };
}

describe("builder set_plan command handler", () => {
  test("skips an optional step immediately and directs screen-owned skips to the screen", async () => {
    const asked: Question[] = [];
    const session = makePlanSession(EMPTY_DATA, asked);
    const adopted = await setPlanCommand(session, { plan: "build-web-app" });
    expect(adopted.isError).toBeUndefined();
    const skip = (action: string) =>
      setPlanCommand(session, {
        steps: session.project.data.plan?.steps.map((step) => {
          if ("action" in step && step.action === action) {
            return stepInputOf(step, {
              skipped: { why: "Single-screen app." },
            });
          }
          return stepInputOf(step);
        }),
      });

    const original = session.project.data.plan;
    const signOff = await skip("sign-off");
    expect(signOff.isError).toBe(true);
    expect(signOff.content).toContain(
      "builder execute stakeholder-approvals sign-off",
    );
    expect(session.project.data.plan).toEqual(original);

    const layout = await skip("decide-layout");
    expect(layout.isError).toBeUndefined();
    expect(asked).toHaveLength(0);
    const step = session.project.data.plan?.steps.find(
      (item) => "action" in item && item.action === "decide-layout",
    );
    expect(step?.skipped?.why).toBe("Single-screen app.");
  });

  test("adopts ready-made plan and appends steps immediately without confirmation", async () => {
    const asked: Question[] = [];
    const session = makePlanSession(EMPTY_DATA, asked);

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
    const asked: Question[] = [];
    const session = makePlanSession(EMPTY_DATA, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const second = initialSteps[1];
    if (!second) throw new Error("Expected a second plan step");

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
    if (!skipCard?.resume) throw new Error("Missing skip confirmation");
    const declined = await handleSetPlanAnswer(session, skipCard.resume.call, {
      answers: { confirm: [PLAN_CHANGE_KEEP_LABEL] },
      details: { confirm: "Keep requirements first." },
    });
    expect(declined.isError).toBeUndefined();
    expect(declined.content).toContain("kept the current plan");
    expect(declined.content).toContain("Keep requirements first.");
    expect(session.project.data.plan?.steps).toEqual(initialSteps);

    // Approving commits the skip and preserves plan metadata
    const approvedSkip = await handleSetPlanAnswer(
      session,
      skipCard.resume.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedSkip.isError).toBeUndefined();
    const updatedSecond = session.project.data.plan?.steps.find(
      (s) => s.id === second.id,
    );
    expect(updatedSecond?.skipped?.why).toBe("Not needed for this request.");
    expect(updatedSecond?.plan).toBe("build-web-app");
  });

  test("requires confirmation for a combined replace and skip, and for dropping steps", async () => {
    const asked: Question[] = [];
    const session = makePlanSession(EMPTY_DATA, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const first = initialSteps.find(
      (step) => "action" in step && step.action === "design-application",
    );
    if (!first) throw new Error("No design application step");

    // Replacing an unfinished step target opens a confirmation card without mutating until approved
    const replacePending = await setPlanCommand(session, {
      steps: initialSteps.map((step) =>
        step.id === first.id
          ? {
              id: step.id,
              title: "Write summary",
              kind: "summary",
              skipped: { why: "Covered elsewhere." },
            }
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
    expect(replacePrompt?.question).toContain(`skip "${first.title}"`);
    expect(replacePrompt?.question).toContain(
      `replace "${first.title}" with "Write summary"`,
    );

    if (!replaceCard?.resume) throw new Error("Missing replace confirmation");
    const approvedReplace = await handleSetPlanAnswer(
      session,
      replaceCard.resume.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedReplace.isError).toBeUndefined();
    const replacedFirst = session.project.data.plan?.steps.find(
      (s) => s.id === first.id,
    );
    expect(
      replacedFirst && "kind" in replacedFirst ? replacedFirst.kind : undefined,
    ).toBe("summary");
    expect(replacedFirst?.skipped?.why).toBe("Covered elsewhere.");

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

    if (!dropCard?.resume) throw new Error("Missing drop confirmation");
    const declinedDrop = await handleSetPlanAnswer(
      session,
      dropCard.resume.call,
      { reply: "Do not clear the plan." },
    );
    expect(declinedDrop.content).toContain("Do not clear the plan.");
    expect(session.project.data.plan?.steps).toEqual(stepsBeforeDrop);

    const approvedDrop = await handleSetPlanAnswer(
      session,
      dropCard.resume.call,
      { answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] } },
    );
    expect(approvedDrop.isError).toBeUndefined();
    expect(session.project.data.plan?.steps).toEqual([]);
  });

  test("refuses stale set_plan confirmation when plan changed concurrently", async () => {
    const asked: Question[] = [];
    const session = makePlanSession(EMPTY_DATA, asked);
    await setPlanCommand(session, { plan: "build-web-app" });
    const initialSteps = session.project.data.plan?.steps ?? [];
    const second = initialSteps[1];
    if (!second) throw new Error("Expected a second plan step");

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
    if (!staleCard?.resume) throw new Error("Missing stale confirmation");
    const staleOutcome = await handleSetPlanAnswer(
      session,
      staleCard.resume.call,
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

    const clonedFields = new Set<string>();
    for (const [index, a] of first.entries()) {
      const b = second[index];
      if (!b) throw new Error("Expected a copy of the plan step");
      for (const field of ["input", "approval", "requires"]) {
        const value: unknown = Reflect.get(a, field);
        if (value === undefined) continue;
        const copy: unknown = Reflect.get(b, field);
        expect(copy).toEqual(value);
        expect(copy).not.toBe(value);
        clonedFields.add(field);
      }
    }
    expect(clonedFields).toEqual(new Set(["input", "approval", "requires"]));
  });

  test("rejects invalid kinds, done-step kind resets, and skipping done steps", async () => {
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
          ? stepInputOf(step, { kind: "document" })
          : stepInputOf(step),
      ),
    });
    expect(genericRefused.isError).toBe(true);
    expect(genericRefused.content).toContain("problem_brief");
    expect(genericRefused.content).toContain("product_requirements");

    const bundleRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "build_plan"
          ? stepInputOf(step, { kind: "app" })
          : stepInputOf(step),
      ),
    });
    expect(bundleRefused.isError).toBe(true);
    expect(bundleRefused.content).toContain('Invalid document kind "app"');

    const mutateDoneRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "problem_brief"
          ? stepInputOf(step, { kind: "summary" })
          : stepInputOf(step),
      ),
    });
    expect(mutateDoneRefused.isError).toBe(true);
    expect(mutateDoneRefused.content).toContain('Keep kind "problem_brief"');

    const skipDoneRefused = await setPlanCommand(session, {
      steps: steps.map((step) =>
        "kind" in step && step.kind === "product_requirements"
          ? stepInputOf(step, { skipped: { why: "bypass approval" } })
          : stepInputOf(step),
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
        ...steps.map((step) => stepInputOf(step)),
        { title: "Write market analysis", kind: "market_analysis" },
      ],
    });
    expect(customAdded.isError).toBeUndefined();
  });
});

describe("plan document approvals", () => {
  const pending = (data: ProjectData, prefs: BuilderPreferences = {}) =>
    pendingDocumentApproval(
      data,
      planFor(CATALOG, data, { open: [], answered: [] }),
      factsOf(data, prefs).approvalGates,
    );

  test("an imported app does not hide the brief before requirements", () => {
    const data = makeProjectData({});
    data.artifacts.push(
      { ...filedDoc("app", "Imported"), filedSeq: 3 },
      { ...filedDoc("problem_brief", "Brief"), filedSeq: 4 },
    );
    expect(pending(data)?.kind).toBe("problem_brief");
    expect(pending(data, { askBeforeDesign: false })).toBeNull();
    expect(
      agentStartApprovalRefusal(
        CATALOG,
        planFor(CATALOG, data, { open: [], answered: [] }),
        factsOf(data),
        "product_requirements",
      ),
    ).toContain("problem_brief");
    expect(
      agentStartApprovalRefusal(
        CATALOG,
        planFor(CATALOG, data, { open: [], answered: [] }),
        factsOf(data, { askBeforeDesign: false }),
        "product_requirements",
      ),
    ).toBeUndefined();
  });

  test.each([
    "user_manual",
    "digitalocean_publish",
    "cloudflare_publish",
    "server_publish",
    "status_note",
    "app",
    "material",
    "file",
    "approval_package",
    "design_option",
  ])("%s is informational", (kind) => {
    expect(
      pending({ ...makeProjectData({}), artifacts: [filedDoc(kind, kind)] }),
    ).toBeNull();
  });

  test("a skipped optional producer waives the brief even when filed", () => {
    const data = makeProjectData({});
    const brief = data.plan?.steps.find(
      (step) => "kind" in step && step.kind === "problem_brief",
    );
    if (!brief) throw new Error("Missing brief step");
    brief.skipped = {
      by: "coordinator",
      at: "2026-01-01T00:00:00Z",
      why: "Not needed",
    };
    data.artifacts.push(filedDoc("problem_brief", "Brief"));
    expect(pending(data)).toBeNull();
    expect(
      agentStartApprovalRefusal(
        CATALOG,
        planFor(CATALOG, data, { open: [], answered: [] }),
        factsOf(data),
        "product_requirements",
      ),
    ).toBeUndefined();
  });

  test("a required gate still blocks execution and shows a card with both preferences off", () => {
    const data = makeProjectData({ approvalsAsks: false });
    data.artifacts.push(filedDoc("problem_brief", "Brief"));
    const steps = planFor(CATALOG, data, { open: [], answered: [] });
    const requirements = actionSteps(steps).find((step) =>
      step.makes?.includes("product_requirements"),
    );
    if (!requirements) throw new Error("Missing requirements step");
    requirements.approval = { of: ["problem_brief"], when: "required" };
    const state = factsOf(data, {
      askBeforeDesign: false,
      askBeforeBuild: false,
    });
    expect(
      pendingDocumentApproval(data, steps, state.approvalGates)?.kind,
    ).toBe("problem_brief");
    expect(
      agentStartApprovalRefusal(CATALOG, steps, state, "product_requirements"),
    ).toContain("problem_brief");
  });

  test("Core order beats clock order and legacy fixtures use array order", () => {
    const data = makeProjectData({ buildPlanFiled: true });
    const build = data.artifacts[0];
    if (!build) throw new Error("Missing build plan");
    const brief = filedDoc("problem_brief", "Brief");
    data.artifacts.push(brief);
    expect(pending(data)?.kind).toBe("problem_brief");
    build.filedSeq = 9;
    expect(pending(data)?.kind).toBe("build_plan");
    brief.filedSeq = 8;
    expect(pending(data)?.kind).toBe("build_plan");
  });
});

describe("custom plan approvals", () => {
  const design: PlanStep = {
    id: "c-design",
    title: "Design",
    plugin: "designer",
    action: "mockup",
    input: {},
  };
  const buildPlan: PlanStep = {
    id: "c-plan",
    title: "Build plan",
    kind: "build_plan",
    added: "2026-01-02T00:00:00.000Z",
  };
  const build: PlanStep = {
    id: "c-build",
    title: "Build",
    plugin: "coder",
    action: "build",
    input: {},
  };
  const filed = (kind: string, filedAt: string) => ({
    artifactId: `art-${kind}`,
    kind,
    title: kind,
    versions: [{ version: 1, sha256: kind, filedAt }],
  });
  const designThenPlan = [
    filed("design_option", "2026-01-02T00:01:00.000Z"),
    filed("build_plan", "2026-01-02T00:02:00.000Z"),
  ];
  const withSteps = (
    steps: PlanStep[],
    artifacts: ProjectData["artifacts"],
  ): ProjectData => ({
    ...EMPTY_DATA,
    plan: { steps, updatedAt: "2026-01-02T00:00:00.000Z" },
    artifacts,
  });
  const pending = (data: ProjectData, asksApprovals: boolean) =>
    pendingDocumentApproval(
      data,
      planFor(CATALOG, data, { open: [], answered: [] }),
      { design: asksApprovals, build: asksApprovals },
    );

  test("gates a build plan filed after design as the ready-made plan does", () => {
    const custom = withSteps([design, buildPlan, build], designThenPlan);
    const ready = { ...makeProjectData({}), artifacts: designThenPlan };
    expect(pending(custom, true)).toEqual({
      artifactId: "art-build_plan",
      kind: "build_plan",
      title: "build_plan",
      version: 1,
      gated: true,
    });
    expect(pending(custom, true)).toEqual(pending(ready, true));
  });

  test("hides documents when optional gates are off", () => {
    const steps = [design, buildPlan, build];
    expect(pending(withSteps(steps, designThenPlan), false)).toBeNull();
    expect(
      pending(
        withSteps(steps, [
          ...designThenPlan,
          filed("app", "2026-01-02T00:03:00.000Z"),
          filed("user_manual", "2026-01-02T00:04:00.000Z"),
        ]),
        false,
      ),
    ).toBeNull();
  });

  test("waits only on documents its own plan makes", () => {
    const views = planFor(CATALOG, withSteps([build], []), {
      open: [],
      answered: [],
    });
    expect(views[0]).not.toHaveProperty("approval");
  });
});

describe("builder agents start approval gate", () => {
  const gateRefusal = (
    data: ProjectData,
    kind?: string,
    cards: Cards = { open: [], answered: [] },
  ) =>
    agentStartApprovalRefusal(
      CATALOG,
      planFor(CATALOG, data, cards),
      factsOf(data, { askBeforeBuild: true }),
      kind,
    );

  test("refuses bypasses while allowing revisions of unapproved documents", () => {
    const prdUnapproved: ProjectData = {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [filedDoc("product_requirements", "Product Requirements")],
    };
    const prdBlocked = gateRefusal(prdUnapproved);
    expect(prdBlocked).toContain("product_requirements");
    expect(prdBlocked).toContain(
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
    const buildBlocked = gateRefusal(buildPlanUnapproved);
    expect(buildBlocked).toContain("Build the app");
    expect(buildBlocked).toContain("build_plan");
    expect(buildBlocked).toContain("builder execute");
    expect(gateRefusal(buildPlanUnapproved, "build_plan")).toBeUndefined();
    expect(gateRefusal(buildPlanUnapproved, "user_manual")).toContain(
      "prerequisites are not met",
    );
  });

  test("gates pending design review and allows helper agents when no gate blocks", () => {
    expect(gateRefusal(EMPTY_DATA)).toBeUndefined();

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
    const artifact = data.artifacts[0];
    if (!artifact) throw new Error("Missing build plan");
    data.stepAddedSeq = { [step.id]: 5 };
    artifact.filedSeq = 4;
    expect(planFor(CATALOG, data, { open: [], answered: [] })[0]?.state).toBe(
      "not_started",
    );
    step.added = "2100-01-01T00:00:00Z";
    artifact.filedSeq = 6;
    expect(planFor(CATALOG, data, { open: [], answered: [] })[0]?.state).toBe(
      "done",
    );
  });
});

describe("independent design and build approval preferences", () => {
  const MOCKUP_INPUT = {
    instruction: SAMPLE_INSTRUCTION,
    lookIdeas: "Clean minimal look",
    concepts: [
      { label: "Editorial", direction: "Crisp neutral editorial layout" },
    ],
  };

  const DESIGN_ANSWERED: Cards = {
    open: [],
    answered: [
      { plugin: "designer", action: "design-application" },
      { plugin: "designer", action: "decide-layout" },
    ],
  };

  function makeDesignReadyData(): ProjectData {
    return {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [filedDoc("product_requirements", "Product Requirements")],
    };
  }

  function makeWriteBuildPlanData(): ProjectData {
    return {
      ...makeProjectData({ skipDesign: false, skipStakeholder: true }),
      artifacts: [
        filedDoc("product_requirements", "Product Requirements"),
        filedDoc("design_option", "Design Option"),
      ],
    };
  }

  function stripApprovalBefore(data: ProjectData): ProjectData {
    const legacySteps = (data.plan?.steps ?? []).map((step) => {
      if ("approval" in step && step.approval !== undefined) {
        const { of, when } = step.approval;
        return { ...step, approval: { of, when } };
      }
      return step;
    });
    return {
      ...data,
      plan: {
        steps: legacySteps,
        updatedAt: data.plan?.updatedAt ?? "2026-01-01T00:00:00.000Z",
      },
    };
  }

  test("approvalWaits evaluates required, design, build, and untyped optional approvals", () => {
    const required = {
      of: ["product_requirements"],
      when: "required" as const,
    };
    const beforeDesign = {
      of: ["product_requirements"],
      when: "optional" as const,
      before: "design" as const,
    };
    const beforeBuild = {
      of: ["build_plan"],
      when: "optional" as const,
      before: "build" as const,
    };
    const untypedOptional = {
      of: ["product_requirements"],
      when: "optional" as const,
    };

    const allOn = { design: true, build: true };
    const designOff = { design: false, build: true };
    const buildOff = { design: true, build: false };
    const allOff = { design: false, build: false };

    expect(approvalWaits(required, allOn)).toBe(true);
    expect(approvalWaits(required, designOff)).toBe(true);
    expect(approvalWaits(required, buildOff)).toBe(true);
    expect(approvalWaits(required, allOff)).toBe(true);

    expect(approvalWaits(beforeDesign, allOn)).toBe(true);
    expect(approvalWaits(beforeDesign, designOff)).toBe(false);
    expect(approvalWaits(beforeDesign, buildOff)).toBe(true);
    expect(approvalWaits(beforeDesign, allOff)).toBe(false);

    expect(approvalWaits(beforeBuild, allOn)).toBe(true);
    expect(approvalWaits(beforeBuild, designOff)).toBe(true);
    expect(approvalWaits(beforeBuild, buildOff)).toBe(false);
    expect(approvalWaits(beforeBuild, allOff)).toBe(false);

    expect(approvalWaits(untypedOptional, allOn)).toBe(true);
    expect(approvalWaits(untypedOptional, designOff)).toBe(true);
    expect(approvalWaits(untypedOptional, buildOff)).toBe(true);
    expect(approvalWaits(untypedOptional, allOff)).toBe(false);
  });

  test("recoveryActions names the matching Settings toggle for design and build gates and omits it otherwise", () => {
    const noMakers = () => [];
    const filed = new Set(["filed:product_requirements", "filed:build_plan"]);

    const [designHint] = recoveryActions(
      noMakers,
      {
        own: [],
        steps: [
          {
            step: "Choose the look",
            goAhead: ["approved:product_requirements"],
            waitsFor: [],
            advice: [],
            approval: {
              of: ["product_requirements"],
              when: "optional",
              before: "design",
            },
          },
        ],
      },
      filed,
    );
    expect(designHint).toContain(
      'or turn off "Ask before starting design work" in Settings',
    );

    const [buildHint] = recoveryActions(
      noMakers,
      {
        own: [],
        steps: [
          {
            step: "Build the app",
            goAhead: ["approved:build_plan"],
            waitsFor: [],
            advice: [],
            approval: { of: ["build_plan"], when: "optional", before: "build" },
          },
        ],
      },
      filed,
    );
    expect(buildHint).toContain(
      'or turn off "Ask before starting a build" in Settings',
    );

    const [untypedHint] = recoveryActions(
      noMakers,
      {
        own: [],
        steps: [
          {
            step: "Legacy step",
            goAhead: ["approved:product_requirements"],
            waitsFor: [],
            advice: [],
            approval: { of: ["product_requirements"], when: "optional" },
          },
        ],
      },
      filed,
    );
    expect(untypedHint).toBeDefined();
    expect(untypedHint).not.toContain("in Settings");

    const [requiredHint] = recoveryActions(
      noMakers,
      {
        own: [],
        steps: [
          {
            step: "Required step",
            goAhead: ["approved:build_plan"],
            waitsFor: [],
            advice: [],
            approval: { of: ["build_plan"], when: "required" },
          },
        ],
      },
      filed,
    );
    expect(requiredHint).toBeDefined();
    expect(requiredHint).not.toContain("in Settings");
  });

  test("factsOf derives design and build approval gates from preferences and project override", () => {
    const data = makeDesignReadyData();
    expect(factsOf(data, {}).approvalGates).toEqual({
      design: true,
      build: true,
    });
    expect(
      factsOf(data, { askBeforeDesign: true, askBeforeBuild: true })
        .approvalGates,
    ).toEqual({ design: true, build: true });
    expect(
      factsOf(data, { askBeforeDesign: false, askBeforeBuild: true })
        .approvalGates,
    ).toEqual({ design: false, build: true });
    expect(
      factsOf(data, { askBeforeDesign: true, askBeforeBuild: false })
        .approvalGates,
    ).toEqual({ design: true, build: false });
    expect(
      factsOf(data, { askBeforeDesign: false, askBeforeBuild: false })
        .approvalGates,
    ).toEqual({ design: false, build: false });

    const optedOut = makeProjectData({ approvalsAsks: false });
    expect(
      factsOf(optedOut, { askBeforeDesign: true, askBeforeBuild: true })
        .approvalGates,
    ).toEqual({ design: false, build: false });
  });

  test.each<{ label: string; prefs: BuilderPreferences }>([
    { label: "default empty preferences", prefs: {} },
    {
      label: "askBeforeDesign=true with askBeforeBuild=false",
      prefs: { askBeforeDesign: true, askBeforeBuild: false },
    },
  ])("blocks design steps for $label", async ({ prefs }) => {
    const designData = makeDesignReadyData();

    const lookHost = makeHostProject(designData, prefs);
    const lookRes = await executePause(CATALOG, lookHost.project, {
      plugin: "designer",
      action: "design-application",
      input: {},
    });
    expect(typeof lookRes).toBe("string");
    expect(lookRes).toContain("Ask before starting design work");
    expect(lookRes).not.toContain("askBeforeBuild");
    expect(lookRes).not.toContain("askBeforeDesign");

    const layoutHost = makeHostProject(designData, prefs, {
      open: [],
      answered: [{ plugin: "designer", action: "design-application" }],
    });
    const layoutRes = await executePause(CATALOG, layoutHost.project, {
      plugin: "designer",
      action: "decide-layout",
      input: {},
    });
    expect(typeof layoutRes).toBe("string");
    expect(layoutRes).toContain("Ask before starting design work");

    const mockupHost = makeHostProject(designData, prefs, DESIGN_ANSWERED);
    const mockupRes = await execute(CATALOG, mockupHost.project, {
      plugin: "designer",
      action: "mockup",
      input: MOCKUP_INPUT,
    });
    expect(mockupRes.isError).toBe(true);
    expect(mockupHost.startedInputs).toHaveLength(0);
    expect(mockupRes.content).toContain("Ask before starting design work");
    expect(mockupRes.content).not.toContain("askBeforeBuild");
  });

  test.each<{ label: string; prefs: BuilderPreferences }>([
    {
      label: "askBeforeDesign=false with askBeforeBuild=true",
      prefs: { askBeforeDesign: false, askBeforeBuild: true },
    },
    {
      label: "both toggles off",
      prefs: { askBeforeDesign: false, askBeforeBuild: false },
    },
  ])("unblocks design steps for $label", async ({ prefs }) => {
    const designData = makeDesignReadyData();

    const lookHost = makeHostProject(designData, prefs);
    const lookRes = await executePause(CATALOG, lookHost.project, {
      plugin: "designer",
      action: "design-application",
      input: {},
    });
    expect(lookRes).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });

    const layoutHost = makeHostProject(designData, prefs, {
      open: [],
      answered: [{ plugin: "designer", action: "design-application" }],
    });
    const layoutRes = await executePause(CATALOG, layoutHost.project, {
      plugin: "designer",
      action: "decide-layout",
      input: {},
    });
    expect(layoutRes).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
    });

    const mockupHost = makeHostProject(designData, prefs, DESIGN_ANSWERED);
    const mockupRes = await execute(CATALOG, mockupHost.project, {
      plugin: "designer",
      action: "mockup",
      input: MOCKUP_INPUT,
    });
    expect(mockupRes.isError).toBeUndefined();
    expect(mockupHost.startedInputs).toHaveLength(1);
  });

  test.each<{ label: string; prefs: BuilderPreferences }>([
    { label: "default empty preferences", prefs: {} },
    {
      label: "askBeforeDesign=false with askBeforeBuild=true",
      prefs: { askBeforeDesign: false, askBeforeBuild: true },
    },
  ])(
    "blocks build steps and gates pending build_plan approval for $label",
    async ({ prefs }) => {
      const writeBuildPlanData = makeWriteBuildPlanData();
      const writeBuildPlanRefusal = agentStartApprovalRefusal(
        CATALOG,
        planFor(CATALOG, writeBuildPlanData, DESIGN_ANSWERED),
        factsOf(writeBuildPlanData, prefs),
        "build_plan",
      );
      expect(typeof writeBuildPlanRefusal).toBe("string");
      expect(writeBuildPlanRefusal).not.toBe("");

      const signOffData = makeProjectData({
        buildPlanFiled: true,
        buildPlanApproved: false,
        skipDesign: true,
        skipStakeholder: false,
      });
      const signOffHost = makeHostProject(signOffData, prefs);
      const signOffRes = await executePause(CATALOG, signOffHost.project, {
        plugin: "stakeholder-approvals",
        action: "sign-off",
        input: {},
      });
      expect(typeof signOffRes).toBe("string");
      expect(signOffRes).toContain("Ask before starting a build");
      expect(signOffRes).not.toContain("askBeforeBuild");

      const buildData = makeProjectData({
        buildPlanFiled: true,
        buildPlanApproved: false,
        skipDesign: true,
        skipStakeholder: true,
      });
      const buildHost = makeHostProject(buildData, prefs);
      const buildRes = await execute(CATALOG, buildHost.project, {
        plugin: "coder",
        action: "build",
        input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
      });
      expect(buildRes.isError).toBe(true);
      expect(buildHost.startedInputs).toHaveLength(0);
      expect(buildRes.content).toContain("Ask before starting a build");
      expect(buildRes.content).not.toContain("askBeforeBuild");

      const buildSteps = planFor(CATALOG, buildData, {
        open: [],
        answered: [],
      });
      const pendingBuild = pendingDocumentApproval(
        buildData,
        buildSteps,
        factsOf(buildData, prefs).approvalGates,
      );
      expect(pendingBuild?.kind).toBe("build_plan");
    },
  );

  test.each<{ label: string; prefs: BuilderPreferences }>([
    {
      label: "askBeforeDesign=true with askBeforeBuild=false",
      prefs: { askBeforeDesign: true, askBeforeBuild: false },
    },
    {
      label: "both toggles off",
      prefs: { askBeforeDesign: false, askBeforeBuild: false },
    },
  ])(
    "unblocks build steps and ungates pending build_plan approval for $label",
    async ({ prefs }) => {
      const writeBuildPlanData = makeWriteBuildPlanData();
      const writeBuildPlanRefusal = agentStartApprovalRefusal(
        CATALOG,
        planFor(CATALOG, writeBuildPlanData, DESIGN_ANSWERED),
        factsOf(writeBuildPlanData, prefs),
        "build_plan",
      );
      expect(writeBuildPlanRefusal).toBeUndefined();

      const signOffData = makeProjectData({
        buildPlanFiled: true,
        buildPlanApproved: false,
        skipDesign: true,
        skipStakeholder: false,
      });
      const signOffHost = makeHostProject(signOffData, prefs);
      const signOffRes = await executePause(CATALOG, signOffHost.project, {
        plugin: "stakeholder-approvals",
        action: "sign-off",
        input: {},
      });
      expect(signOffRes).toMatchObject({
        plugin: "stakeholder-approvals",
        action: "sign-off",
      });

      const buildData = makeProjectData({
        buildPlanFiled: true,
        buildPlanApproved: false,
        skipDesign: true,
        skipStakeholder: true,
      });
      const buildHost = makeHostProject(buildData, prefs);
      const buildRes = await execute(CATALOG, buildHost.project, {
        plugin: "coder",
        action: "build",
        input: { instruction: SAMPLE_INSTRUCTION, starter: "web-app" },
      });
      expect(buildRes.isError).toBeUndefined();
      expect(buildHost.startedInputs).toHaveLength(1);

      const buildSteps = planFor(CATALOG, buildData, {
        open: [],
        answered: [],
      });
      const pendingBuild = pendingDocumentApproval(
        buildData,
        buildSteps,
        factsOf(buildData, prefs).approvalGates,
      );
      expect(pendingBuild).toBeNull();
    },
  );

  test("inherits approval.before from the ready-made plan for legacy stored ActionStep and OutcomeStep", async () => {
    const legacyDesignData = stripApprovalBefore(makeDesignReadyData());
    const designOffHost = makeHostProject(legacyDesignData, {
      askBeforeDesign: false,
      askBeforeBuild: true,
    });
    const designUnblocked = await executePause(CATALOG, designOffHost.project, {
      plugin: "designer",
      action: "design-application",
      input: {},
    });
    expect(designUnblocked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });

    const designOnHost = makeHostProject(legacyDesignData, {
      askBeforeDesign: true,
      askBeforeBuild: false,
    });
    const designBlocked = await executePause(CATALOG, designOnHost.project, {
      plugin: "designer",
      action: "design-application",
      input: {},
    });
    expect(typeof designBlocked).toBe("string");
    expect(designBlocked).toContain("Ask before starting design work");

    const legacyBuildPlanData = stripApprovalBefore(makeWriteBuildPlanData());
    const legacyBuildSteps = planFor(
      CATALOG,
      legacyBuildPlanData,
      DESIGN_ANSWERED,
    );
    const buildPlanStep = actionSteps(legacyBuildSteps).find((step) =>
      step.makes?.includes("build_plan"),
    );
    expect(buildPlanStep?.approval?.before).toBe("build");

    const buildPlanUnblocked = agentStartApprovalRefusal(
      CATALOG,
      legacyBuildSteps,
      factsOf(legacyBuildPlanData, {
        askBeforeDesign: true,
        askBeforeBuild: false,
      }),
      "build_plan",
    );
    expect(buildPlanUnblocked).toBeUndefined();

    const buildPlanBlocked = agentStartApprovalRefusal(
      CATALOG,
      legacyBuildSteps,
      factsOf(legacyBuildPlanData, {
        askBeforeDesign: false,
        askBeforeBuild: true,
      }),
      "build_plan",
    );
    expect(typeof buildPlanBlocked).toBe("string");
    expect(buildPlanBlocked).not.toBe("");
  });
});
