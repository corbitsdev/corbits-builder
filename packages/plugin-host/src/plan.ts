import { isDeepStrictEqual } from "node:util";
import type { Fact } from "@corbits-builder/plugin";
import type { ReadyPlanOffer } from "@corbits-builder/schemas/project";
import {
  isCheckAction,
  isReadyPlan,
  isScreenAction,
  isWorkflowAction,
  type Catalog,
} from "./catalog.ts";
import {
  ended,
  gateOf,
  makersIn,
  readiness,
  type Run,
  type StepStanding,
} from "./coordinator.ts";
import {
  actionSteps,
  awaitsGoAhead,
  bridgeAfter,
  groupEndState,
  isDeclined,
  isFinished,
  isLeftToDo,
  isSkipped,
} from "@corbits-builder/plan";
import type {
  PlanStepStateName,
  PlanViewChild,
  PlanViewGroup,
  PlanViewStep,
  StoredPlanChild,
  StoredPlanGroup,
  StoredPlanStep,
} from "@corbits-builder/schemas/plan";
import { holds, patternFact, resolveFacts } from "./facts.ts";
import type { Action } from "./plugins.ts";
import { missingTexts, unfinishedText } from "./text.ts";

// The fact that holds once the project has its app, which the work of the step that makes it returns.
const APP_FACT = "app_exists";
const DECLINED_SUMMARY = "declined by the person";

/** What the host has recorded of a project, which a plan's state is worked out from. */
export type PlanRecords = {
  // What is true of the project now, a check's facts among it while its latest record stands.
  facts: ReadonlySet<Fact>;
  // The go-ahead facts the person's own answers made true, and whether they decide approvals
  // rather than leaving them to Builder, which a step's approval is held to.
  personFacts: ReadonlySet<Fact>;
  asksApprovals: boolean;
  // Unapproved approval facts each plan step's filed work awaits, keyed by step id.
  stepApprovals: ReadonlyMap<string, readonly Fact[]>;
  // The latest record of each check, one for each input it ran on.
  checks: readonly {
    checkId: string;
    plugin: string;
    action: string;
    input: unknown;
    result: "pass" | "fail" | "skipped";
    summary: string;
    evidence: readonly string[];
    current: boolean;
    createdAt: string;
  }[];
  // The runs the coordinator started, newest first, each with the plan step it was started for
  // when the host could tell: a step's newest, its live ones and those completed after that began.
  runs: readonly {
    runId: string;
    plugin: string;
    action: string;
    step?: string;
    status: Run["status"];
    // A live run's state: "approval" while it is held on an approval only the person can give.
    state?: string;
    startedAt: string;
    endedAt?: string;
    lastActivity?: string;
    error?: string;
    // What stopped a run that was blocked.
    blocked?: { reason: string };
  }[];
  // The screens open in front of the person that they have not answered yet.
  questions: readonly { plugin: string; action?: string }[];
};

/** A step only the person may take out of the plan, with why. */
export type ProtectedStep = {
  step: PlanViewChild;
  reason: "approval" | "done" | "started" | "underway";
};

type PlanCheck = PlanRecords["checks"][number];
type PlanRun = PlanRecords["runs"][number];

type StepRunOutcome =
  | { kind: "running"; run: PlanRun }
  | { kind: "approval"; run: PlanRun }
  | { kind: "done"; run: PlanRun }
  | { kind: "blocked"; run: PlanRun }
  | { kind: "failed"; run: PlanRun }
  | { kind: "none" };

type ResolvedStep = {
  step: StoredPlanChild;
  action: Action;
  returns: readonly Fact[];
  missing: readonly Fact[];
  makes: readonly string[];
  // True when an earlier unfinished step of the same plan makes a fact that this step requires.
  needsEarlierWork: boolean;
  outcome: StepRunOutcome;
  record: PlanCheck | undefined;
  own: readonly (readonly Fact[])[];
  goAhead: readonly Fact[];
  waitsFor: readonly string[];
  asked: boolean;
};

type ResolvedEntry =
  | { kind: "group"; group: StoredPlanGroup; children: ResolvedStep[] }
  | { kind: "step"; step: ResolvedStep };

/**
 * The ready-made plans a project's catalog installs, in their manifests' words, each take-down with
 * what its action tells the person it removes.
 */
export const readyPlanOffers = (catalog: Catalog): ReadyPlanOffer[] =>
  catalog.plugins.filter(isReadyPlan).map(({ builder, description }) => {
    const { takeDown, ends, firstRun } = builder;
    const offer: ReadyPlanOffer = {
      handle: builder.handle,
      about: description || builder.when,
      groups: builder.groups,
      plugins: [...new Set(builder.steps.map(({ plugin }) => plugin))],
    };
    if (ends !== undefined) offer.ends = ends;
    if (firstRun !== undefined) offer.firstRun = firstRun;
    if (takeDown !== undefined) {
      offer.takeDown = { ...takeDown };
      const action = catalog.action(takeDown.plugin, takeDown.action);
      if (action && isWorkflowAction(action) && action.removes)
        offer.takeDown.removes = action.removes;
    }
    return offer;
  });

// Runs of one start overlap, so a run that ended by the time the newest began is an earlier try.
export const completedAfterStart = (
  run: { status: string; endedAt?: string | undefined },
  newest: { startedAt: string },
) =>
  run.status === "completed" &&
  run.endedAt !== undefined &&
  run.endedAt > newest.startedAt;

function classifyStepRun(
  started: readonly PlanRun[],
  missingCount: number,
): StepRunOutcome {
  const live = started.filter((each) => !ended(each));
  const working = live.find((each) => each.state !== "approval");
  if (working !== undefined) return { kind: "running", run: working };
  const approval = live[0];
  if (approval !== undefined) return { kind: "approval", run: approval };
  const [newest] = started;
  const completed = started.find(
    (each) =>
      (each === newest && each.status === "completed") ||
      (newest !== undefined && completedAfterStart(each, newest)),
  );
  const run = completed ?? newest;
  if (run === undefined) return { kind: "none" };
  if (run.status === "completed" && missingCount === 0)
    return { kind: "done", run };
  if (run.blocked !== undefined) return { kind: "blocked", run };
  return { kind: "failed", run };
}

function makesOf(returns: readonly Fact[]): string[] {
  return returns.flatMap((fact) => {
    if (fact === APP_FACT) return ["app"];
    const filed = patternFact(fact);
    if (filed?.state === "filed") return [filed.kind];
    return [];
  });
}

function requiredFacts(action: Action, step: StoredPlanChild): Fact[] {
  const required: Fact[] = [];
  const { requires } = action.builder;
  if (requires !== undefined)
    for (const alternative of requires)
      required.push(...resolveFacts(alternative, step.input));
  if (step.requires !== undefined) required.push(...step.requires);
  return required;
}

function findCheckRecord(
  action: Action,
  step: StoredPlanChild,
  checks: readonly PlanCheck[],
): PlanCheck | undefined {
  // A check is recorded on its checked input, so the step's is checked the same way to match.
  let input: unknown = step.input;
  if (isCheckAction(action)) {
    const checked = action.validate(step.input);
    if (checked.ok) input = checked.input;
  }
  return checks.find(
    (each) =>
      each.plugin === step.plugin &&
      each.action === step.action &&
      isDeepStrictEqual(each.input, input),
  );
}

function resolveStep(
  catalog: Catalog,
  records: PlanRecords,
  step: StoredPlanChild,
  standing: StepStanding,
  makingEarlier: ReadonlySet<string>,
): ResolvedStep {
  const action = catalog.action(step.plugin, step.action);
  if (!action)
    throw new Error(
      `The plan names ${step.plugin} ${step.action}, which is not installed`,
    );
  const returns = resolveFacts(action.builder.returns ?? [], step.input);
  const missing = returns.filter((fact) => !holds(fact, records.facts));
  const makes = makesOf(returns);
  const needsEarlierWork = makesOf(requiredFacts(action, step)).some((kind) =>
    makingEarlier.has(kind),
  );
  const started = records.runs.filter(
    (each) =>
      each.step === step.id &&
      (step.goAhead === undefined || each.startedAt >= step.goAhead.at),
  );
  const outcome = classifyStepRun(started, missing.length);
  const record = findCheckRecord(action, step, records.checks);
  const { own, steps: gates } = readiness(
    action,
    records,
    [step],
    standing,
    step.input,
  );
  const goAhead = gates.flatMap((gate) => gate.goAhead);
  const waitsFor = gates.flatMap((gate) => gate.waitsFor);
  const asked = records.questions.some(
    (each) => each.plugin === step.plugin && each.action === step.action,
  );
  return {
    step,
    action,
    returns,
    missing,
    makes,
    needsEarlierWork,
    outcome,
    record,
    own,
    goAhead,
    waitsFor,
    asked,
  };
}

function baseStepState(
  resolved: ResolvedStep,
  records: PlanRecords,
): PlanStepStateName {
  const {
    step,
    action,
    returns,
    missing,
    needsEarlierWork,
    outcome,
    record,
    own,
    goAhead,
    waitsFor,
    asked,
  } = resolved;
  const ready =
    own.length === 0 && goAhead.length === 0 && waitsFor.length === 0;
  if (step.cancelled) return "cancelled";
  if (step.declined) return "skipped";
  if (step.answered) return "done";
  // A question the person may decline is not put to them once they leave the decisions to Builder.
  if (isScreenAction(action) && step.optional && !records.asksApprovals)
    return "skipped";
  if (record?.result === "skipped" && record.current) return "skipped";
  if (record?.result === "fail") return "failed";
  if (record?.result === "pass" && record.current) return "done";
  if (outcome.kind === "running") return "running";
  if (outcome.kind === "approval") return "needs_you";
  // A blocked run did not fail at the work: the step waits for its cause to be dealt with.
  if (outcome.kind === "blocked") return "waiting";
  if (outcome.kind === "failed") return "failed";
  if (ready && isScreenAction(action)) {
    if (asked) return "needs_you";
    // A person can record a decision without an answer to its screen. When every fact the screen
    // returns is present, nothing is left to ask. Earlier unfinished work can still make a new fact
    // to decide on. A screen that returns no facts finishes only on an answer.
    if (returns.length > 0 && missing.length === 0 && !needsEarlierWork)
      return "done";
  }
  if (outcome.kind === "done") return "done";
  if (ready && awaitsGoAhead(step)) return "needs_you";
  if (!ready) return "waiting";
  return "not_started";
}

// An optional step that nobody started, opened or approved takes no part, because the plan can end
// without it.
function takesPartInPlan(
  resolved: ResolvedStep,
  records: PlanRecords,
): boolean {
  if (isFinished(baseStepState(resolved, records))) return false;
  const { step, outcome, asked } = resolved;
  if (step.optional !== true) return true;
  return outcome.kind !== "none" || step.goAhead !== undefined || asked;
}

function awaitedApprovalFacts(
  resolvedSteps: readonly ResolvedStep[],
  records: PlanRecords,
): ReadonlySet<Fact> {
  const taking = resolvedSteps.filter((resolved) =>
    takesPartInPlan(resolved, records),
  );
  // The step that returns a go-ahead asks for it, so the step that needs it does not also wait on
  // the person.
  const givenInPlan = new Set<Fact>();
  for (const resolved of taking)
    for (const fact of resolved.returns) givenInPlan.add(fact);
  const awaited = new Set<Fact>();
  for (const { outcome, goAhead } of taking) {
    // Only unstarted or retryable steps still wait on their approval gate.
    if (outcome.kind === "running" || outcome.kind === "approval") continue;
    for (const fact of goAhead) if (!givenInPlan.has(fact)) awaited.add(fact);
  }
  return awaited;
}

function deriveStepState(
  resolved: ResolvedStep,
  records: PlanRecords,
  awaited: ReadonlySet<Fact>,
): PlanStepStateName {
  const state = baseStepState(resolved, records);
  if (state === "done" && resolved.outcome.kind === "done") {
    const stepFacts = records.stepApprovals.get(resolved.step.id);
    if (
      stepFacts !== undefined &&
      stepFacts.some((fact) => awaited.has(fact))
    ) {
      return "needs_you";
    }
  }
  return state;
}

function buildStepView(
  catalog: Catalog,
  makers: (fact: Fact) => string[],
  records: PlanRecords,
  resolved: ResolvedStep,
  awaited: ReadonlySet<Fact>,
  standing: StepStanding,
): PlanViewChild {
  const {
    step,
    action,
    missing,
    makes,
    outcome,
    record,
    own,
    goAhead,
    waitsFor,
  } = resolved;
  const state = deriveStepState(resolved, records, awaited);
  let summary: string | undefined;
  let endedAt: string | undefined;
  if (outcome.kind !== "none") {
    const { run } = outcome;
    if (run.endedAt) endedAt = run.endedAt;
    if (run.lastActivity) summary = run.lastActivity;
    if (run.error) summary = run.error;
    if (run.blocked) summary = run.blocked.reason;
  }
  if (record) {
    summary = record.summary;
    endedAt = record.createdAt;
  }
  if (isDeclined(step)) summary = DECLINED_SUMMARY;
  if (
    state === "failed" &&
    outcome.kind === "failed" &&
    outcome.run.status === "completed"
  ) {
    summary = unfinishedText(missing, catalog.factText);
  }
  const view: PlanViewChild = {
    id: step.id,
    title: step.title,
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    askFirst: step.askFirst,
    state,
    finished: isFinished(state),
    kind: action.kind,
  };
  if (step.goAhead) view.goAhead = step.goAhead;
  if (step.cancelled) view.cancelled = step.cancelled;
  if (step.optional) view.optional = step.optional;
  if (step.approval) view.approval = step.approval;
  if (step.requires) view.requires = step.requires;
  if (step.after && standing.has(step.after)) view.after = step.after;
  if (step.declined) view.declined = step.declined;
  if (step.answered) view.answered = step.answered;
  if (makes.length > 0) view.makes = [...makes];
  if (outcome.kind !== "none") {
    view.runId = outcome.run.runId;
    view.startedAt = outcome.run.startedAt;
  }
  if (endedAt !== undefined) view.endedAt = endedAt;
  if (summary !== undefined) view.summary = summary;
  if (record) {
    view.checkId = record.checkId;
    view.evidence = [...record.evidence];
  }
  if (state === "waiting") {
    view.needs = [
      ...missingTexts(own, makers, catalog.factText),
      ...missingTexts([goAhead], makers, catalog.factText),
      ...waitsFor.map((title) => `waits for: ${title}`),
    ];
  }
  return view;
}

function buildGroupView(
  group: StoredPlanGroup,
  children: PlanViewChild[],
): PlanViewGroup {
  const firstLeft = children.find(isLeftToDo);
  let state: PlanStepStateName = "not_started";
  let needs: string[] | undefined;
  const has = (target: PlanStepStateName) =>
    children.some((child) => child.state === target);
  if (has("failed")) state = "failed";
  else if (has("needs_you")) state = "needs_you";
  else if (has("running")) state = "running";
  else if (firstLeft === undefined) state = groupEndState(children);
  else {
    state = firstLeft.state;
    needs = firstLeft.needs;
  }
  const view: PlanViewGroup = {
    id: group.id,
    title: group.title,
    state,
    finished: firstLeft === undefined,
    steps: children,
  };
  if (group.plan) view.plan = group.plan;
  if (needs !== undefined) view.needs = needs;
  return view;
}

/** Whether a stored step's action is no longer installed in the catalog. */
export function isMissingStep(
  catalog: Catalog,
  step: StoredPlanChild,
): boolean {
  return catalog.action(step.plugin, step.action) === undefined;
}

/**
 * Drops action steps matching `shouldDrop`, removes groups that become empty, and bridges
 * downstream `after` links across dropped steps without mutating the input array.
 */
export function prunePlanSteps(
  steps: readonly StoredPlanStep[],
  shouldDrop: (step: StoredPlanChild) => boolean,
): { steps: StoredPlanStep[]; removedCount: number } {
  const previousAfter = new Map<string, string | undefined>();
  const droppedIds = new Set<string>();
  for (const step of actionSteps(steps)) {
    previousAfter.set(step.id, step.after);
    if (shouldDrop(step)) droppedIds.add(step.id);
  }
  if (droppedIds.size === 0) return { steps: [...steps], removedCount: 0 };

  const pruned: StoredPlanStep[] = [];
  for (const entry of steps) {
    if ("steps" in entry) {
      const children: StoredPlanChild[] = [];
      for (const child of entry.steps) {
        if (!droppedIds.has(child.id)) children.push({ ...child });
      }
      if (entry.steps.length === 0 || children.length > 0)
        pruned.push({ ...entry, steps: children });
      continue;
    }
    if (!droppedIds.has(entry.id)) pruned.push({ ...entry });
  }
  bridgeAfter(actionSteps(pruned), previousAfter, droppedIds);
  return { steps: pruned, removedCount: droppedIds.size };
}

/**
 * Where each step of a plan stands, worked out from the project's records each time, so the plan
 * never says a step is done when the records say otherwise. A step's run is the one started for it
 * since the person's latest go-ahead to it; a step is done once that run finished with what the step
 * returns true, so a step added, or given the go-ahead again, while an older result exists waits for
 * its own run. One start may give a step several runs side by side: while any of them is at work so
 * is the step, and once none is, one that completed stands for the step, however the others ended.
 */
export function planState(
  catalog: Catalog,
  steps: readonly StoredPlanStep[],
  records: PlanRecords,
): PlanViewStep[] {
  const { steps: activeSteps } = prunePlanSteps(steps, (step) =>
    isMissingStep(catalog, step),
  );
  const makers = makersIn(catalog);
  // Filled in plan order, so a step that waits on an earlier one sees whether it is finished.
  const standing = new Map<
    string,
    {
      title: string;
      finished: boolean;
      skipped: boolean;
      after?: string | undefined;
    }
  >();
  // Each group collects what its unfinished steps make in its own set. Steps in no group share one
  // set.
  const resolveIn = (making: Set<string>) => (step: StoredPlanChild) => {
    const resolved = resolveStep(catalog, records, step, standing, making);
    const state = baseStepState(resolved, records);
    const finished = isFinished(state);
    standing.set(step.id, {
      title: step.title,
      finished,
      skipped: isSkipped(state),
      after: step.after,
    });
    if (!finished) for (const kind of resolved.makes) making.add(kind);
    return resolved;
  };
  const resolveUngrouped = resolveIn(new Set());
  const resolvedEntries: ResolvedEntry[] = activeSteps.map((step) => {
    if ("steps" in step) {
      const children = step.steps.map(resolveIn(new Set()));
      return { kind: "group", group: step, children };
    }
    return { kind: "step", step: resolveUngrouped(step) };
  });
  const allResolved = resolvedEntries.flatMap((entry) => {
    if (entry.kind === "group") return entry.children;
    return [entry.step];
  });
  const awaited = awaitedApprovalFacts(allResolved, records);
  return resolvedEntries.map((entry) => {
    if (entry.kind === "group") {
      const children = entry.children.map((resolved) =>
        buildStepView(catalog, makers, records, resolved, awaited, standing),
      );
      return buildGroupView(entry.group, children);
    }
    return buildStepView(
      catalog,
      makers,
      records,
      entry.step,
      awaited,
      standing,
    );
  });
}

/** A step whose run has started and is still going, or is waiting on the person. */
export function runStarted(
  step: Pick<PlanViewChild, "state" | "runId">,
): boolean {
  return (
    step.state === "running" ||
    (step.state === "needs_you" && step.runId !== undefined)
  );
}

/**
 * The steps of a plan, as planState worked them out, that only the person may take out of it: one
 * waiting for their approval, one running or done, and a required unfinished step of a plan under
 * way. Each group is one plan, and the steps in no group are another. A step the person cancelled is
 * theirs to drop already.
 */
export function protectedSteps(
  steps: readonly PlanViewStep[],
  records: Pick<PlanRecords, "facts" | "personFacts" | "asksApprovals">,
): ProtectedStep[] {
  const plans = [
    steps.flatMap((step) => ("steps" in step ? [] : [step])),
    ...steps.flatMap((step) => ("steps" in step ? [step.steps] : [])),
  ];
  return plans.flatMap((plan) => {
    // A check's record names no step, so a new step can match an older plan's: only a run started
    // for the step or the person's answer to it says the plan has begun.
    const underway = plan.some(
      (step) => step.runId !== undefined || step.answered !== undefined,
    );
    const reasonOf = (step: PlanViewChild): ProtectedStep["reason"] | null => {
      if (
        step.approval &&
        !step.finished &&
        gateOf(step, records).goAhead.length > 0
      )
        return "approval";
      if (step.state === "done") return "done";
      if (runStarted(step)) return "started";
      if (underway && !step.optional && !step.finished) return "underway";
      return null;
    };
    return plan.flatMap((step) => {
      const reason = reasonOf(step);
      return reason === null ? [] : [{ step, reason }];
    });
  });
}
