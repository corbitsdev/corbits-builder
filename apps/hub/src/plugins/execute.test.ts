import { expect, test } from "bun:test";
import { planState, type PlanRecords } from "@corbits-builder/plugin-host/plan";
import type {
  PlanViewStep,
  StoredPlanChild,
} from "@corbits-builder/schemas/plan";
import { agentDecidesApprovals } from "../config/preferences.ts";
import { CATALOG } from "./catalog.ts";
import { personFacts, projectFacts, stepApprovals } from "./facts.ts";

function stepsOf(step: PlanViewStep | undefined) {
  if (step === undefined || !("steps" in step)) return [];
  return step.steps;
}

test.each([
  [
    { navigation: "top-bar" },
    { "layout.navigation": "top-bar", "layout.details": null },
  ],
  [
    { records: "cards", details: "Big photos" },
    { "layout.records": "cards", "layout.details": "Big photos" },
  ],
])(
  "designer decide-layout's answer %o saves only the layout it picked",
  (output, values) => {
    const decideLayout = CATALOG.screens.find(
      ({ plugin, action }) =>
        plugin === "designer" && action === "decide-layout",
    );
    const answered = decideLayout?.answer(output, {});
    expect(answered?.ok && answered.values).toEqual(values);
  },
);

test("an optional screen step is done once the person answers it, and skipped when they hand approvals over", () => {
  const step = {
    id: "fonts",
    title: "Pick the fonts",
    plugin: "designer",
    action: "pick-fonts",
    input: {},
    askFirst: false,
    optional: true,
  };
  const answeredStep = {
    id: "fonts",
    title: "Pick the fonts",
    plugin: "designer",
    action: "pick-fonts",
    input: {},
    askFirst: false,
    optional: true,
    answered: { by: "person", at: new Date(0).toISOString() },
  };
  const stateOf = (saved: typeof step, asksApprovals: boolean) =>
    planState(CATALOG, [saved], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals,
      stepApprovals: new Map(),
      checks: [],
      runs: [],
      questions: [],
    })[0]?.state;
  expect(stateOf(step, true)).toBe("not_started");
  expect(stateOf(answeredStep, true)).toBe("done");
  expect(stateOf(step, false)).toBe("skipped");
});

test("a step held with no input is done once its run files what the run was given", () => {
  const step = {
    id: "write",
    title: "Write the user manual",
    plugin: "writer",
    action: "write",
    input: {},
    askFirst: false,
  };
  const view = planState(CATALOG, [step], {
    facts: new Set(["filed:user_manual"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [
      {
        runId: "run-writer",
        plugin: "writer",
        action: "write",
        step: "write",
        status: "completed",
        startedAt: new Date(0).toISOString(),
        endedAt: new Date(1).toISOString(),
      },
    ],
    questions: [],
  })[0];
  expect(view?.state).toBe("done");
});

const byPerson = { by: "person", at: new Date(2).toISOString() };
const reviewAsked = [{ plugin: "designer", action: "review" }];

const filedAt = (time: number) => new Date(time).toISOString();
// An option from an earlier pass has no plan step.
const earlierOption = {
  kind: "design_option",
  version: 1,
  filedAt: filedAt(0),
};
const optionForCraft = {
  kind: "design_option",
  version: 1,
  filedAt: filedAt(1),
  writtenFor: { step: "craft", version: 1, at: filedAt(1) },
};
const designChosenAt = (time: number) => ({
  kind: "design",
  version: 1,
  approvedVersion: 1,
  filedAt: filedAt(time),
});
// The design choice comes before the craft option, so the newer option waits for the person.
const newerOptionWaits = [designChosenAt(0), optionForCraft];
const optionChosen = [optionForCraft, designChosenAt(2)];
const decidedByBuilder = { agent_decides_approvals: "yes" };

test.each([
  {
    case: "not asked yet",
    design: newerOptionWaits,
    states: ["not_started", "done", "not_started"],
  },
  {
    case: "answered before a newer design",
    design: newerOptionWaits,
    review: { answered: byPerson },
    states: ["not_started", "needs_you", "done"],
  },
  {
    case: "declined",
    design: newerOptionWaits,
    review: { optional: true, declined: byPerson },
    states: ["not_started", "needs_you", "skipped"],
  },
  {
    case: "optional and never opened",
    design: newerOptionWaits,
    review: { optional: true },
    states: ["not_started", "needs_you", "not_started"],
  },
  {
    case: "optional and open in front of the person",
    design: newerOptionWaits,
    review: { optional: true },
    questions: reviewAsked,
    states: ["not_started", "done", "needs_you"],
  },
  {
    case: "behind a mockup not run yet once a design was chosen",
    design: [earlierOption, designChosenAt(0)],
    crafted: false,
    states: ["not_started", "not_started", "not_started"],
  },
  {
    case: "chosen with a second pass not crafted yet",
    design: optionChosen,
    secondPass: true,
    states: ["not_started", "done", "done", "not_started", "not_started"],
  },
  {
    case: "never asked once the person chose elsewhere",
    design: optionChosen,
    states: ["not_started", "done", "done"],
  },
  {
    case: "open after the person chose elsewhere",
    design: optionChosen,
    questions: reviewAsked,
    states: ["not_started", "done", "needs_you"],
  },
  {
    case: "never opened once Builder chose",
    design: optionChosen,
    preferences: decidedByBuilder,
    look: { answered: byPerson },
    planWritten: true,
    states: ["done", "done", "done"],
    finished: true,
  },
])(
  "a filed design with its review step $case asks the person on one row at most",
  ({
    design,
    review = {},
    look = {},
    questions = [],
    preferences = {},
    crafted = true,
    secondPass = false,
    planWritten = false,
    states,
    finished = false,
  }) => {
    const step = (id: string, plugin: string, action: string) => ({
      id,
      title: id,
      plugin,
      action,
      input: {},
      askFirst: false,
    });
    const run = (step: string, plugin: string, action: string) => ({
      runId: `run-${step}`,
      plugin,
      action,
      step,
      status: "completed" as const,
      startedAt: filedAt(0),
      endedAt: filedAt(1),
    });
    const artifacts = [
      { kind: "product_requirements", version: 1, approvedVersion: 1 },
      ...design,
    ];
    const runs: PlanRecords["runs"][number][] = [];
    if (crafted) runs.push(run("craft", "designer", "mockup"));
    if (planWritten) {
      artifacts.push({ kind: "build_plan", version: 1, approvedVersion: 1 });
      runs.push(run("plan", "writer", "write-build-plan"));
    }
    const steps: StoredPlanChild[] = [
      { ...step("look", "designer", "design-application"), ...look },
      step("craft", "designer", "mockup"),
      { ...step("review", "designer", "review"), ...review },
    ];
    if (secondPass) {
      steps.push(
        step("craft2", "designer", "mockup"),
        step("review2", "designer", "review"),
      );
    }
    steps.push({
      ...step("plan", "writer", "write-build-plan"),
      approval: { of: ["product_requirements", "design"], when: "optional" },
    });
    const [group] = planState(
      CATALOG,
      [{ id: "design", title: "design", steps }],
      {
        facts: projectFacts({ artifacts, preferences, checks: [] }),
        personFacts: personFacts(artifacts),
        asksApprovals: !agentDecidesApprovals(preferences),
        stepApprovals: stepApprovals(artifacts),
        checks: [],
        runs,
        questions,
      },
    );
    const rows = stepsOf(group).map((view): string => view.state);
    expect(rows.slice(0, -1)).toEqual([...states]);
    expect(group?.finished).toBe(finished);
  },
);

test("a step says what it makes, as its action's returns name it for its input", () => {
  const records = {
    facts: new Set<string>(),
    personFacts: new Set<string>(),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [],
    questions: [],
  };
  const step = (id: string, action: string, input: Record<string, unknown>) =>
    planState(
      CATALOG,
      [{ id, title: id, plugin: "writer", action, input, askFirst: false }],
      records,
    )[0];
  const makes = (view: ReturnType<typeof step>) => {
    if (!view || !("makes" in view)) return undefined;
    return view.makes;
  };
  expect(makes(step("requirements", "write-requirements", {}))).toEqual([
    "product_requirements",
  ]);
  expect(makes(step("manual", "write", { kind: "user_manual" }))).toEqual([
    "user_manual",
  ]);
  expect(makes(step("review", "review", { kind: "user_manual" }))).toBe(
    undefined,
  );
  expect(
    makes(
      planState(
        CATALOG,
        [
          {
            id: "build",
            title: "Build the app",
            plugin: "coder",
            action: "build",
            input: {},
            askFirst: false,
          },
        ],
        records,
      )[0],
    ),
  ).toEqual(["app"]);
});

test("a step whose run ended blocked waits again rather than failing", () => {
  const step = {
    id: "mockup",
    title: "Draft the design",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const ended = {
    runId: "run-designer",
    plugin: "designer",
    action: "mockup",
    step: "mockup",
    status: "cancelled" as const,
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const viewOf = (run: typeof ended & { blocked?: { reason: string } }) =>
    planState(CATALOG, [step], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs: [run],
      questions: [],
    })[0];
  expect(viewOf(ended)?.state).toBe("failed");
  const blocked = viewOf({
    ...ended,
    blocked: { reason: "The hub refused every file write." },
  });
  expect(blocked?.state).toBe("waiting");
  expect(blocked).toHaveProperty(
    "summary",
    "The hub refused every file write.",
  );
});

test("a group is finished once nothing in it is left to do, so an optional step that ran keeps it open", () => {
  const at = new Date(0).toISOString();
  const step = (
    id: string,
    marks: Partial<
      Pick<StoredPlanChild, "cancelled" | "declined" | "goAhead" | "optional">
    >,
  ): StoredPlanChild => {
    const made: StoredPlanChild = {
      id,
      title: id,
      plugin: "designer",
      action: "mockup",
      input: {},
      askFirst: false,
    };
    if (marks.cancelled) made.cancelled = marks.cancelled;
    if (marks.declined) made.declined = marks.declined;
    if (marks.goAhead) made.goAhead = marks.goAhead;
    if (marks.optional) made.optional = marks.optional;
    return made;
  };
  const cancelled = (id: string) =>
    step(id, { cancelled: { by: "person", at } });
  const optional = step("extra", { optional: true });
  const groupOf = (steps: StoredPlanChild[], runs: PlanRecords["runs"] = []) =>
    planState(CATALOG, [{ id: "group", title: "Publish", steps }], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  expect(
    groupOf([cancelled("first"), cancelled("second"), optional]),
  ).toMatchObject({ state: "cancelled", finished: true });
  const wanted = step("extra", {
    optional: true,
    goAhead: { by: "person", at },
  });
  expect(groupOf([cancelled("first"), wanted])).toMatchObject({
    finished: false,
  });
  const declined = step("skipped", {
    optional: true,
    declined: { by: "person", at },
  });
  expect(groupOf([declined, cancelled("publish")])).toMatchObject({
    state: "cancelled",
    finished: true,
  });
  const blocked = {
    runId: "run",
    plugin: "designer",
    action: "mockup",
    step: "extra",
    status: "cancelled" as const,
    startedAt: at,
    endedAt: at,
    blocked: { reason: "The hub refused every file write." },
  };
  expect(
    groupOf([cancelled("first"), cancelled("second"), optional], [blocked]),
  ).toMatchObject({ state: "waiting", finished: false });
});

test("a step whose run is held on the person's approval needs them, and its group says so", () => {
  const step = {
    id: "build",
    title: "Build the app",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const stateOf = (state: string) =>
    planState(CATALOG, [{ id: "group", title: "Build", steps: [step] }], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs: [
        {
          runId: "run-designer",
          plugin: "designer",
          action: "mockup",
          step: "build",
          status: "running",
          state,
          startedAt: new Date(0).toISOString(),
        },
      ],
      questions: [],
    })[0];
  expect(stateOf("working")).toMatchObject({
    state: "running",
    steps: [{ state: "running" }],
  });
  expect(stateOf("approval")).toMatchObject({
    state: "needs_you",
    steps: [{ state: "needs_you" }],
  });
});

test("a step with several runs is at work while one is, then done by one that completed, however the others ended", () => {
  const step = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const run = (
    runId: string,
    status: PlanRecords["runs"][number]["status"],
    startedAt: number,
    endedAt?: number,
  ) => {
    const record: PlanRecords["runs"][number] = {
      runId,
      plugin: "designer",
      action: "mockup",
      step: "design",
      status,
      startedAt: new Date(startedAt).toISOString(),
    };
    if (endedAt !== undefined) record.endedAt = new Date(endedAt).toISOString();
    return record;
  };
  const viewOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(["filed:design_option"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  const stoppedLater = [
    run("third", "cancelled", 2, 3),
    run("second", "failed", 1, 3),
  ];
  expect(viewOf([...stoppedLater, run("first", "running", 0)])).toMatchObject({
    state: "running",
    runId: "first",
  });
  expect(
    viewOf([...stoppedLater, run("first", "cancelled", 0, 3)]),
  ).toMatchObject({ state: "failed", runId: "third" });
  expect(
    viewOf([
      run("third", "cancelled", 2, 3),
      run("second", "cancelled", 1, 3),
      run("first", "completed", 0, 4),
    ]),
  ).toMatchObject({ state: "done", runId: "first" });
  // A try started after the completed run ended replaces it.
  expect(
    viewOf([run("again", "cancelled", 2, 3), run("first", "completed", 0, 1)]),
  ).toMatchObject({ state: "failed", runId: "again" });
  // A try that began the instant the completed run ended did not overlap it.
  expect(
    viewOf([run("again", "failed", 2, 3), run("first", "completed", 0, 2)]),
  ).toMatchObject({ state: "failed", runId: "again" });
});

test("a step with a run held on approval is still at work while another of its runs is", () => {
  const step = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const held: PlanRecords["runs"][number] = {
    runId: "held",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "running",
    state: "approval",
    startedAt: new Date(1).toISOString(),
    lastActivity: "Waiting for approval",
  };
  const working: PlanRecords["runs"][number] = {
    runId: "working",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "running",
    startedAt: new Date(0).toISOString(),
    lastActivity: "Generating mockup",
  };
  const viewOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  expect(viewOf([held, working])).toMatchObject({
    state: "running",
    runId: "working",
    startedAt: working.startedAt,
    summary: working.lastActivity,
  });
  expect(viewOf([held])).toMatchObject({
    state: "needs_you",
    runId: "held",
  });
});

test("a step is done once its own run finished and its result exists, never by an older result alone", () => {
  const step = {
    id: "revise",
    title: "Revise the design",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const unplanned = {
    runId: "earlier",
    plugin: "designer",
    action: "mockup",
    status: "completed" as const,
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const run = (runId: string, stepId: string) => ({
    runId,
    plugin: "designer",
    action: "mockup",
    step: stepId,
    status: "completed" as const,
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
  });
  const stateOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(["filed:design_option"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0]?.state;
  // Added while an older design exists, from a run of no step or of another plan's step.
  expect(stateOf([])).toBe("not_started");
  expect(stateOf([unplanned])).toBe("not_started");
  expect(stateOf([run("earlier", "first-mockup")])).toBe("not_started");
  // A first-time step whose own run filed the result.
  expect(stateOf([run("own", "revise"), unplanned])).toBe("done");
});

test("a filing step waits in needs_you until its work is approved by a downstream gate, then becomes done", () => {
  const reqStep: StoredPlanChild = {
    id: "requirements",
    title: "Write the requirements",
    plugin: "writer",
    action: "write-requirements",
    input: {},
    askFirst: false,
  };
  const designStep: StoredPlanChild = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
    approval: { of: ["product_requirements"], when: "optional" },
  };
  const completedRun: PlanRecords["runs"][number] = {
    runId: "run-req",
    plugin: "writer",
    action: "write-requirements",
    step: "requirements",
    status: "completed",
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const awaiting = planState(CATALOG, [reqStep, designStep], {
    facts: new Set(["filed:product_requirements"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(awaiting[0]?.state).toBe("needs_you");
  expect(awaiting[0]?.finished).toBe(false);
  expect(awaiting[1]?.state).toBe("waiting");

  // Once approved, the filing step is done and the downstream step can start.
  const approved = planState(CATALOG, [reqStep, designStep], {
    facts: new Set([
      "filed:product_requirements",
      "approved:product_requirements",
    ]),
    personFacts: new Set(["approved:product_requirements"]),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(approved[0]?.state).toBe("done");
  expect(approved[1]?.state).toBe("not_started");

  // When Builder decides approvals automatically, the filing step is done without waiting.
  const automatic = planState(CATALOG, [reqStep, designStep], {
    facts: new Set([
      "filed:product_requirements",
      "approved:product_requirements",
    ]),
    personFacts: new Set(),
    asksApprovals: false,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(automatic[0]?.state).toBe("done");

  // When no unfinished downstream step awaits approval, the filing step is done.
  const cancelledDesign: StoredPlanChild = {
    ...designStep,
    cancelled: { by: "person", at: new Date(2).toISOString() },
  };
  const noGate = planState(CATALOG, [reqStep, cancelledDesign], {
    facts: new Set(["filed:product_requirements"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(noGate[0]?.state).toBe("done");

  // Rewritten requirements stay needs_you when a downstream required step previously failed or blocked.
  const failedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design-failed",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "failed",
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
    error: "timed out",
  };
  const blockedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design-blocked",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "cancelled",
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
    blocked: { reason: "hub refused write" },
  };
  for (const downstreamRun of [failedDesignRun, blockedDesignRun]) {
    const retrying = planState(CATALOG, [reqStep, designStep], {
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map([
        ["requirements", ["approved:product_requirements"]],
      ]),
      checks: [],
      runs: [downstreamRun, completedRun],
      questions: [],
    });
    expect(retrying[0]?.state).toBe("needs_you");
  }

  // An untouched optional downstream step does not hold completed requirements or its group in needs_you.
  const optionalDesign: StoredPlanChild = { ...designStep, optional: true };
  const optionalGroup = planState(
    CATALOG,
    [{ id: "group", title: "Plan", steps: [reqStep, optionalDesign] }],
    {
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map([
        ["requirements", ["approved:product_requirements"]],
      ]),
      checks: [],
      runs: [completedRun],
      questions: [],
    },
  )[0];
  expect(optionalGroup).toMatchObject({
    state: "done",
    finished: true,
    steps: [{ id: "requirements", state: "done" }, { id: "design" }],
  });

  // A step that files a design_option waits in needs_you on design_chosen for a downstream gate.
  const buildPlanStep: StoredPlanChild = {
    id: "build-plan",
    title: "Write the build plan",
    plugin: "writer",
    action: "write-build-plan",
    input: {},
    askFirst: false,
    approval: { of: ["design"], when: "optional" },
  };
  const completedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "completed",
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const awaitingDesign = planState(CATALOG, [designStep, buildPlanStep], {
    facts: new Set(["filed:design_option", "approved:product_requirements"]),
    personFacts: new Set(["approved:product_requirements"]),
    asksApprovals: true,
    stepApprovals: new Map([["design", ["design_chosen"]]]),
    checks: [],
    runs: [completedDesignRun],
    questions: [],
  });
  expect(awaitingDesign[0]?.state).toBe("needs_you");
  expect(awaitingDesign[1]?.state).toBe("waiting");
});
