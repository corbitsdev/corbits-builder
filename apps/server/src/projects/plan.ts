import { actionSteps, isFinished } from "@corbits-builder/plan";
import {
  isActionStep,
  type Fact,
  type ReadyPlanStepBuilder,
} from "@corbits-builder/plugin";
import { isApproved, isDocumentKind } from "@corbits-builder/schemas/artifact";
import {
  FORM_FACTOR,
  formFactorKey,
  NamedFormFactor,
  namedFormFactors,
  savedFormFactors,
} from "@corbits-builder/schemas/form-factor";
import type { PendingDocumentApproval } from "@corbits-builder/schemas/conversation";
import {
  PlanStepApproval,
  type ApprovalGates,
  type PlanStepStateName,
  type PlanViewChild,
  type PlanViewStep,
} from "@corbits-builder/schemas/plan";
import { type } from "arktype";
import { isReadyPlan, type Catalog } from "../plugins/catalog.ts";
import { documentApprovalSteering } from "../plugins/execute.ts";
import {
  approvalFacts,
  covers,
  gateOf,
  holds,
  personFacts,
  projectFacts,
  readiness,
  resolveFacts,
  skippedPlanFacts,
  standingOf,
  type ReadinessState,
} from "../plugins/facts.ts";
import type { BuilderPreferences } from "../settings/settings-records.ts";
import {
  formFactorsOf,
  isDesign,
  PlanStep,
  type ActionStep,
  type OutcomeStep,
  type ProjectData,
  type ProjectEvent,
  type RunRecord,
  type Stamped,
} from "./project-types.ts";
import { FILE_KIND } from "./project.ts";

/** The screens a step's card was opened or answered on, by plugin and action. */
export type Cards = { open: readonly Screen[]; answered: readonly Screen[] };
type Screen = { plugin: string; action: string; at?: string };

// The interface and plugins read every step as an action. A step the coordinator does itself reads
// as builder save of its kind, since saving that file is what finishes it.
const OWN = { plugin: "builder", action: "save" } as const;

/** Derives open and settled plugin screen cards from the project event log. */
export function cardsFromLog(
  catalog: Catalog,
  log: readonly Stamped<ProjectEvent>[],
  active = true,
): Cards {
  const answers = new Map<
    string,
    Extract<ProjectEvent, { type: "answer" }>["answer"]
  >();
  const withdrawn = new Set<string>();
  for (const event of log) {
    if (event.type === "answer") answers.set(event.id, event.answer);
    else if (event.type === "question-withdrawn") withdrawn.add(event.id);
  }
  const open: Screen[] = [];
  const latestByScreen = new Map<
    string,
    { plugin: string; action: string; settled: boolean; at: string }
  >();
  for (const event of log) {
    if (event.type !== "question") continue;
    const { id, asked } = event.question;
    if (!("plugin" in asked)) continue;
    const answer = answers.get(id);
    if (answer === undefined) {
      if (active && !withdrawn.has(id)) {
        open.push({ plugin: asked.plugin, action: asked.action });
      }
      continue;
    }
    let settled = false;
    if ("output" in answer) {
      const screen = catalog.surfaces.find(
        (each) => each.plugin === asked.plugin && each.action === asked.action,
      );
      if (screen) {
        const checked = screen.answer(answer.output);
        settled = checked.ok && checked.settles;
      } else {
        settled = true;
      }
    }
    latestByScreen.set(`${asked.plugin}\0${asked.action}`, {
      plugin: asked.plugin,
      action: asked.action,
      settled,
      at: event.at,
    });
  }
  const answered = [...latestByScreen.values()]
    .filter((entry) => entry.settled)
    .map(({ plugin, action, at }) => ({ plugin, action, at }));
  return { open, answered };
}

/** Each artifact at its latest version, as the plugin host lists filed work. */
export function listedArtifacts(data: ProjectData) {
  return data.artifacts.flatMap((artifact) => {
    const latest = artifact.versions.at(-1);
    if (!latest) return [];
    return [
      {
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        title: artifact.title,
        version: latest.version,
        sha256: latest.sha256,
        filedAt: latest.filedAt,
        ...(artifact.approvedVersion
          ? {
              approvedVersion: artifact.approvedVersion,
              approvedAt: artifact.approvedAt,
            }
          : {}),
        ...(latest.writtenFor ? { writtenFor: latest.writtenFor } : {}),
        ...(latest.formFactors ? { formFactors: latest.formFactors } : {}),
        ...(latest.idea ? { idea: latest.idea } : {}),
      },
    ];
  });
}

export function pendingDocumentApproval(
  data: ProjectData,
  steps: readonly PlanViewStep[],
  gates: ApprovalGates,
): PendingDocumentApproval | null {
  const standing = standingOf(steps);
  const state = readinessState(data, gates);
  const waiting = new Set<Fact>();
  for (const step of standing.values()) {
    const { goAhead } = gateOf(step, state, standing);
    for (const fact of goAhead) waiting.add(fact);
  }
  let pending: PendingDocumentApproval | null = null;
  let latestSeq: number | undefined;
  for (const artifact of data.artifacts) {
    const { kind, artifactId, title, filedSeq } = artifact;
    if (
      !waiting.has(`approved:${kind}`) ||
      !isDocumentKind(kind) ||
      kind === FILE_KIND
    )
      continue;
    const version = artifact.versions.at(-1)?.version;
    if (version === undefined || isApproved({ ...artifact, version })) continue;
    if (
      latestSeq !== undefined &&
      (filedSeq === undefined || filedSeq < latestSeq)
    )
      continue;
    latestSeq = filedSeq;
    pending = { artifactId, kind, title, version, gated: true };
  }
  return pending;
}

export function effectiveApprovalGates(
  data: ProjectData,
  prefs?: Readonly<BuilderPreferences>,
) {
  // The person's choice when the project was made, on the hand-over screen, or in preferences; asked until they opt out.
  const asksProject = data.values["approvals.asks"] !== false;
  return {
    design: asksProject && prefs?.askBeforeDesign !== false,
    build: asksProject && prefs?.askBeforeBuild !== false,
  };
}

export function factsOf(
  data: ProjectData,
  prefs?: Readonly<BuilderPreferences>,
) {
  return readinessState(data, effectiveApprovalGates(data, prefs));
}

/** The form factors the project is for, by key, or none for a project that never said. */
const wantedFormFactors = (data: ProjectData): string[] =>
  savedFormFactors(data.values[FORM_FACTOR]).map(formFactorKey);

/** The form factors a step is for, by key: the ones its input names, else all the project lists. */
function stepFormFactors(data: ProjectData, input: ActionStep["input"]) {
  const saved = savedFormFactors(data.values[FORM_FACTOR]);
  const named = NamedFormFactor(input);
  return (
    named instanceof type.errors ? saved : namedFormFactors(saved, named)
  ).map(formFactorKey);
}

// What finishes a step of a project that lists form factors: the project's facts, or for a step added
// later, those of the work filed since. A design step is done once each has its design, or the one its
// input names does, whenever that was filed: such a step says what the project still lacks, so
// rewriting the plan does not put approved designs back to do.
function stepFacts(
  data: ProjectData,
  { input, added }: ActionStep,
): ReadonlySet<Fact> {
  const formFactors = stepFormFactors(data, input);
  const artifacts = listedArtifacts(data).filter((item) =>
    isDesign(item) && formFactors.length > 0
      ? formFactorsOf(item).some((key) => formFactors.includes(key))
      : added === undefined || item.filedAt >= added,
  );
  const facts = new Set(projectFacts({ artifacts, formFactors }));
  if (!covers(artifacts.filter(isDesign), formFactors))
    facts.delete("filed:design_option");
  return facts;
}

function readinessState(data: ProjectData, approvalGates: ApprovalGates) {
  const artifacts = listedArtifacts(data);
  const formFactors = wantedFormFactors(data);
  return {
    facts: projectFacts({ artifacts, formFactors }),
    personFacts: personFacts(artifacts, formFactors),
    approvalGates,
  };
}

// The plugin host knows no paused agent. A paused agent's work is still Builder's until the
// coordinator stops it, so its step reads as running.
export const hostStatus = (status: RunRecord["status"]) =>
  status === "paused" ? "running" : status;

const same = (a: Screen, b: Screen) =>
  a.plugin === b.plugin && a.action === b.action;

/** What a step drives toward: its action's returns, for its input. */
function outcomeOf(
  catalog: Catalog,
  step: Screen & { input: Record<string, unknown> },
) {
  const action = catalog.action(step.plugin, step.action);
  return action ? resolveFacts(action.builder.returns ?? [], step.input) : [];
}

function stepState(
  step: ActionStep,
  outcome: readonly Fact[],
  facts: ReadonlySet<Fact>,
  run: RunRecord | undefined,
  cards: Cards,
) {
  if (step.skipped) return "skipped";
  if (run?.status === "running") return "running";
  if (run?.status === "paused") {
    if (outcome.length > 0 && outcome.every((fact) => holds(fact, facts)))
      return "done";
    return "running";
  }
  if (cards.open.some((open) => same(open, step))) return "needs_you";
  if (outcome.length > 0) {
    if (outcome.every((fact) => holds(fact, facts))) return "done";
    return run?.status === "failed" ? "failed" : "not_started";
  }
  if (
    cards.answered.some(
      (answered) =>
        same(answered, step) &&
        (step.added === undefined || (answered.at ?? "") >= step.added),
    ) ||
    run?.status === "completed"
  )
    return "done";
  return run?.status === "failed" ? "failed" : "not_started";
}

const PlanMark = type({ by: "string > 0", at: "string > 0" });
const StepMeta = type({
  "+": "delete",
  "askFirst?": "boolean",
  "goAhead?": PlanMark,
  "cancelled?": PlanMark,
  "optional?": "boolean",
  "approval?": PlanStepApproval,
  "requires?": "string[]",
  "after?": "string > 0",
  "answered?": PlanMark,
  "added?": "string",
});
type StepMeta = typeof StepMeta.infer;

const actionKey = ({ plugin, action }: Screen) => `${plugin}\0${action}`;

function storedMeta(step: PlanStep): StepMeta {
  const parsed = StepMeta(step);
  return parsed instanceof type.errors ? {} : parsed;
}

/** Extracts approval and scheduling metadata from a stored step so plan replacements preserve it. */
export function preservedStepMeta(step: PlanStep | undefined): StepMeta {
  return step ? storedMeta(step) : {};
}

/** The approval facts a plan's own steps can settle: each document it files and each choice it asks for. */
function settledByPlan(
  catalog: Catalog,
  steps: readonly PlanStep[],
): ReadonlySet<Fact> {
  const outcomes = steps.flatMap((step) =>
    "kind" in step ? [`filed:${step.kind}`] : outcomeOf(catalog, step),
  );
  return new Set(
    outcomes.map((fact) =>
      fact.startsWith("filed:")
        ? `approved:${fact.slice("filed:".length)}`
        : fact,
    ),
  );
}

// A step the coordinator wrote itself waits on what a ready-made plan's step for the same work waits
// on, so the person's approval settings hold on any plan. It keeps only the documents its own plan
// makes, so a plan without a build plan, say, is never held for one.
function readyPlanApproval(
  catalog: Catalog,
  matches: (declared: ReadyPlanStepBuilder) => boolean,
  settled: ReadonlySet<Fact>,
): StepMeta {
  for (const plugin of catalog.plugins) {
    if (!isReadyPlan(plugin)) continue;
    const approval = plugin.builder.steps.find(matches)?.approval;
    if (!approval) continue;
    const of = approval.of.filter((what) =>
      approvalFacts({ of: [what] }).every((fact) => settled.has(fact)),
    );
    return of.length > 0 ? { approval: { ...approval, of } } : {};
  }
  return {};
}

function declaredStepMeta(
  catalog: Catalog,
  step: ActionStep,
  priorByAction: ReadonlyMap<string, string>,
  settled: ReadonlySet<Fact>,
): StepMeta {
  if (step.plan === undefined)
    return readyPlanApproval(
      catalog,
      (each) => isActionStep(each) && same(each, step),
      settled,
    );
  const plugin = catalog.installed(step.plan);
  if (!plugin || !isReadyPlan(plugin)) return {};
  const declared = plugin.builder.steps.find(
    (each) => isActionStep(each) && same(each, step),
  );
  if (!declared || !isActionStep(declared)) return {};
  const after = declared.after
    ? priorByAction.get(actionKey(declared.after))
    : undefined;
  return {
    ...(declared.optional ? { optional: true } : {}),
    ...(declared.approval ? { approval: { ...declared.approval } } : {}),
    ...(declared.requires.length > 0
      ? { requires: [...declared.requires] }
      : {}),
    ...(after !== undefined ? { after } : {}),
  };
}

function declaredOutcomeMeta(
  catalog: Catalog,
  step: OutcomeStep,
  settled: ReadonlySet<Fact>,
): StepMeta {
  if (step.plan === undefined)
    return readyPlanApproval(
      catalog,
      (each) => !isActionStep(each) && each.kind === step.kind,
      settled,
    );
  const plugin = catalog.installed(step.plan);
  if (!plugin || !isReadyPlan(plugin)) return {};
  const declared = plugin.builder.steps.find(
    (each) => !isActionStep(each) && each.kind === step.kind,
  );
  if (!declared || isActionStep(declared)) return {};
  return {
    ...(declared.optional ? { optional: true } : {}),
    ...(declared.approval ? { approval: { ...declared.approval } } : {}),
    ...(declared.requires.length > 0
      ? { requires: [...declared.requires] }
      : {}),
  };
}

function mergedStepMeta(declared: StepMeta, stored: StepMeta) {
  const optional = stored.optional ?? declared.optional;
  const approval =
    stored.approval !== undefined &&
    stored.approval.before === undefined &&
    declared.approval?.before !== undefined
      ? { ...stored.approval, before: declared.approval.before }
      : (stored.approval ?? declared.approval);
  const requires = stored.requires ?? declared.requires;
  const after = stored.after ?? declared.after;
  return {
    askFirst: stored.askFirst ?? false,
    ...(stored.goAhead ? { goAhead: stored.goAhead } : {}),
    ...(stored.cancelled ? { cancelled: stored.cancelled } : {}),
    ...(optional ? { optional } : {}),
    ...(approval ? { approval } : {}),
    ...(requires && requires.length > 0 ? { requires } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(stored.answered ? { answered: stored.answered } : {}),
  };
}

/**
 * The run a step's state follows: its last, or of those one call started together with it, any still
 * at work, then any that did not finish.
 */
function runOf(runs: readonly RunRecord[], step: string) {
  const last = runs.findLast((each) => each.step === step);
  if (last?.batch === undefined) return last;
  const together = runs.filter((each) => each.batch?.id === last.batch?.id);
  for (const status of ["running", "paused", "failed"]) {
    const run = together.find((each) => each.status === status);
    if (run !== undefined) return run;
  }
  return last;
}

function stepView(
  catalog: Catalog,
  step: ActionStep,
  facts: ReadonlySet<Fact>,
  runs: readonly RunRecord[],
  cards: Cards,
  declared: StepMeta,
): PlanViewChild {
  const outcome = outcomeOf(catalog, step);
  const run = runOf(runs, step.id);
  const state: PlanStepStateName = stepState(step, outcome, facts, run, cards);
  const makes = outcome.flatMap((fact) => {
    if (fact.startsWith("filed:")) return [fact.slice("filed:".length)];
    return fact === "app_exists" ? ["app"] : [];
  });
  let summary: string | undefined;
  if (run?.status === "failed") summary = run.error;
  else if (
    state === "running" &&
    (run?.status === "running" || run?.status === "paused")
  )
    summary =
      run.lastActivity && run.lastActivity.length > 0
        ? run.lastActivity
        : run.pausedReason;
  const meta = mergedStepMeta(declared, storedMeta(step));
  return {
    id: step.id,
    title: step.title,
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    ...meta,
    state,
    finished: isFinished(state),
    kind: catalog.action(step.plugin, step.action)?.kind ?? "director",
    ...(step.skipped
      ? { declined: { by: step.skipped.by, at: step.skipped.at } }
      : {}),
    ...(makes.length > 0 ? { makes } : {}),
    ...(run
      ? {
          runId: run.runId,
          startedAt: run.startedAt,
          ...(run.endedAt ? { endedAt: run.endedAt } : {}),
        }
      : {}),
    ...(summary ? { summary } : {}),
  };
}

function ownState(step: OutcomeStep, data: ProjectData): PlanStepStateName {
  if (step.skipped) return "skipped";
  const addedSeq = data.stepAddedSeq?.[step.id];
  for (const artifact of data.artifacts) {
    if (artifact.kind !== step.kind) continue;
    if (addedSeq !== undefined && artifact.filedSeq !== undefined) {
      if (artifact.filedSeq >= addedSeq) return "done";
      continue;
    }
    if (artifact.versions.some(({ filedAt }) => filedAt >= step.added))
      return "done";
  }
  const working = data.runs.some(
    (run) =>
      run.kind === step.kind &&
      (run.status === "running" || run.status === "paused"),
  );
  return working ? "running" : "not_started";
}

function ownView(
  catalog: Catalog,
  step: OutcomeStep,
  data: ProjectData,
  settled: ReadonlySet<Fact>,
): PlanViewChild {
  const state = ownState(step, data);
  const meta = mergedStepMeta(
    declaredOutcomeMeta(catalog, step, settled),
    storedMeta(step),
  );
  return {
    id: step.id,
    title: step.title,
    ...OWN,
    input: { kind: step.kind },
    ...meta,
    state,
    finished: isFinished(state),
    kind: "director",
    makes: [step.kind],
    ...(step.skipped
      ? { declined: { by: step.skipped.by, at: step.skipped.at } }
      : {}),
  };
}

function groupState(steps: readonly PlanViewChild[]): PlanStepStateName {
  for (const state of ["failed", "needs_you", "running"] as const)
    if (steps.some((step) => step.state === state)) return state;
  return steps.find((step) => !step.finished)?.state ?? "done";
}

/**
 * The plan as the interface and the plugin host read it, from the project's records and its cards.
 * Pure, so the plan as it stood after any recorded change is this over the records folded to it.
 */
export function planFor(
  catalog: Catalog,
  data: ProjectData,
  cards: Cards,
): PlanViewStep[] {
  const priorByPlan = new Map<string, Map<string, string>>();
  const planSteps = data.plan?.steps ?? [];
  const settled = settledByPlan(catalog, planSteps);
  const children = planSteps.map((step) => {
    if ("kind" in step)
      return { step, view: ownView(catalog, step, data, settled) };
    const key = step.plan ?? "";
    let prior = priorByPlan.get(key);
    if (!prior) {
      prior = new Map<string, string>();
      priorByPlan.set(key, prior);
    }
    const view = stepView(
      catalog,
      step,
      stepFacts(data, step),
      data.runs,
      cards,
      declaredStepMeta(catalog, step, prior, settled),
    );
    prior.set(actionKey(step), step.id);
    return { step, view };
  });
  const viewed: PlanViewStep[] = [];
  const planGroups = new Map<string, number>();
  for (const { step, view } of children) {
    const group = viewed.at(-1);
    if (step.plan && group && "steps" in group && group.plan === step.plan)
      group.steps.push(view);
    else if (step.plan) {
      const seen = (planGroups.get(step.plan) ?? 0) + 1;
      planGroups.set(step.plan, seen);
      const id =
        seen === 1 ? `g-${step.plan}` : `g-${step.plan}-${String(seen)}`;
      viewed.push({
        id,
        title: readyPlanTitle(catalog, step.plan),
        plan: step.plan,
        state: "done",
        finished: true,
        steps: [view],
      });
    } else viewed.push(view);
  }
  for (const group of viewed)
    if ("steps" in group) {
      group.state = groupState(group.steps);
      group.finished = group.steps.every((step) => step.finished);
    }
  return viewed;
}

/** The steps of one ready-made plan, as they go on the plan. */
export function readyPlanSteps(
  catalog: Catalog,
  handle: string,
  newId: () => string,
): PlanStep[] | undefined {
  const plugin = catalog.installed(handle);
  if (!plugin || !isReadyPlan(plugin)) return undefined;
  const added = new Date().toISOString();
  const ids = new Map<string, string>();
  return plugin.builder.steps.map((step): PlanStep => {
    if ("kind" in step) {
      const outcomeStep: OutcomeStep & StepMeta = {
        id: newId(),
        title: step.title,
        kind: step.kind,
        added,
        plan: handle,
        ...(step.optional ? { optional: true } : {}),
        ...(step.approval ? { approval: { ...step.approval } } : {}),
        ...(step.requires.length > 0 ? { requires: [...step.requires] } : {}),
      };
      return outcomeStep;
    }
    const id = newId();
    ids.set(actionKey(step), id);
    const after = step.after ? ids.get(actionKey(step.after)) : undefined;
    const actionStep: ActionStep & StepMeta = {
      id,
      title: step.title ?? `${step.plugin} ${step.action}`,
      plugin: step.plugin,
      action: step.action,
      input: structuredClone(step.input ?? {}),
      plan: handle,
      ...(step.optional ? { optional: true } : {}),
      ...(step.approval ? { approval: { ...step.approval } } : {}),
      ...(step.requires.length > 0 ? { requires: [...step.requires] } : {}),
      ...(after !== undefined ? { after } : {}),
    };
    return actionStep;
  });
}

function readyPlanTitle(catalog: Catalog, handle: string) {
  const plugin = catalog.installed(handle);
  return plugin?.description ?? handle;
}

function screenAwaitingPerson(
  catalog: Catalog,
  step: PlanViewChild,
  facts: ReadonlySet<Fact>,
  skippedFacts: ReadonlySet<Fact>,
): { waiting: boolean; outcomes: readonly Fact[] } {
  if (step.kind !== "surface") return { waiting: false, outcomes: [] };
  const declared = outcomeOf(catalog, step);
  const outcomes = declared.filter(
    (fact) => !holds(fact, facts) && !skippedFacts.has(fact),
  );
  if (step.state === "needs_you") return { waiting: true, outcomes };
  const requires = (step.requires ?? []).filter(
    (fact) => !skippedFacts.has(fact),
  );
  const undecided = declared.length === 0 || outcomes.length > 0;
  if (undecided && requires.every((fact) => holds(fact, facts))) {
    return { waiting: true, outcomes };
  }
  return { waiting: false, outcomes: [] };
}

/** Refusal text when starting a raw agent would bypass an active plan prerequisite, decision, or approval gate. */
export function agentStartApprovalRefusal(
  catalog: Catalog,
  steps: readonly PlanViewStep[],
  state: Readonly<
    Pick<ReadinessState, "facts" | "personFacts" | "approvalGates">
  >,
  kind?: string,
): string | undefined {
  const children = actionSteps(steps);
  const byKind =
    kind === undefined
      ? []
      : children.filter((step) => step.makes?.includes(kind));
  const openByKind = byKind.filter((step) => !step.finished);
  const matching = openByKind.length > 0 ? openByKind : byKind;
  const next =
    children.find((step) => !step.finished && !step.optional) ??
    children.find((step) => !step.finished);
  const targets =
    matching.length > 0 ? matching : next === undefined ? [] : [next];
  if (targets.length === 0) return undefined;
  const skippedFacts = skippedPlanFacts(catalog, steps);
  const required =
    matching.length > 0
      ? [
          ...new Set(
            targets.flatMap((step) =>
              (step.requires ?? []).filter((fact) => !skippedFacts.has(fact)),
            ),
          ),
        ]
      : [];
  const ready = readiness(
    { builder: required.length > 0 ? { requires: [required] } : {} },
    { ...state, skippedFacts },
    targets,
    standingOf(steps),
  );
  const blocked = ready.steps.filter(({ goAhead }) => goAhead.length > 0);
  if (ready.own.length > 0 || blocked.length > 0) {
    const lines: string[] = [];
    if (ready.own.length > 0) {
      lines.push(
        `Agent was not started for ${kind ?? "this step"} because prerequisites are not met:`,
        ...ready.own.flat().map((fact) => `  - ${catalog.factText(fact)}`),
      );
    }
    for (const { step, goAhead } of blocked) {
      lines.push(
        `Agent was not started while plan step "${step}" waits for the person's go-ahead:`,
        ...goAhead.map((fact) => `  - ${catalog.factText(fact)}`),
      );
    }
    if (blocked.length > 0) {
      lines.push(
        "Run the plan step with builder execute once its prerequisites are met.",
      );
      const steering = documentApprovalSteering(ready, state.facts);
      lines.push(
        steering ??
          "Do not mention blocked steps, refused actions, or internal approval gates.",
      );
    } else {
      lines.push("Finish the prerequisite step before starting this agent.");
    }
    return lines.join("\n");
  }
  if (matching.length === 0 && next !== undefined) {
    const screen = screenAwaitingPerson(
      catalog,
      next,
      state.facts,
      skippedFacts,
    );
    if (screen.waiting) {
      return [
        `Agent was not started while plan step "${next.title}" awaits the person's decision:`,
        ...screen.outcomes.map((fact) => `  - ${catalog.factText(fact)}`),
        `Next: run builder execute ${next.plugin} ${next.action} --step ${next.id} and wait for the person's choice.`,
        "Do not mention blocked steps, refused actions, or internal approval gates.",
      ].join("\n");
    }
  }
  return undefined;
}

/** The plan as the coordinator reads it: one line a step, and the step to take next. */
export function planText(steps: readonly PlanViewStep[]): string {
  const children = steps.flatMap((step) =>
    "steps" in step ? step.steps : [step],
  );
  if (children.length === 0)
    return "The plan is empty. Adopt a ready-made plan with builder set_plan --plan <handle>, or pass your own steps with builder set_plan --steps '[...]'.";
  const next = children.find(
    (step) =>
      !step.finished && step.state !== "running" && step.state !== "needs_you",
  );
  const own = (step: PlanViewChild) =>
    step.plugin === OWN.plugin && step.action === OWN.action
      ? step.makes?.[0]
      : undefined;
  const lines = children.map((step) => {
    const state = step === next ? "next" : step.state.replace("_", " ");
    const why = step.summary
      ? `: ${step.summary.replace(/\s+/g, " ").slice(0, 120)}`
      : "";
    const kind = own(step);
    const by = kind ? `you save ${kind}` : `${step.plugin} ${step.action}`;
    return `${step.id}  ${state.padEnd(11)} ${step.title} (${by})${why}`;
  });
  const kind = next && own(next);
  const how = kind
    ? `prepare it (following any plan guidance) and save it with builder files save <path> --kind ${kind}`
    : next && `builder execute ${next.plugin} ${next.action} --step ${next.id}`;
  const after = next ? `\n\nNext: ${how}` : "";
  return `${lines.join("\n")}${after}`;
}

export { PlanStep };
