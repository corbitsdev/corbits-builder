import { actionSteps, isSkipped, stepsForAction } from "@corbits-builder/plan";
import type { Fact } from "@corbits-builder/plugin";
import { isApproved, isDocumentKind } from "@corbits-builder/schemas/artifact";
import type {
  ApprovalGates,
  PlanStepApproval,
  PlanViewChild,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import { type } from "arktype";
import { formFactorsOf } from "../projects/project-types.ts";

const PlainRecord = type("Record<string, unknown>");
// A fact that names one of a plugin's input fields, such as "filed:{kind}".
const TEMPLATE = /^([\w-]+):\{([\w-]+)\}$/;

export const DOCUMENT_KINDS = [
  "problem_brief",
  "constraints",
  "approaches",
  "product_requirements",
  "build_plan",
  "user_manual",
] as const;

const FILED_BUNDLES = ["design_option", "approval_package"] as const;

// Every fact a plugin may name plainly.
export const FACTS: ReadonlySet<Fact> = new Set([
  ...[...DOCUMENT_KINDS, ...FILED_BUNDLES].map((kind) => `filed:${kind}`),
  ...DOCUMENT_KINDS.map((kind) => `approved:${kind}`),
  "design_chosen",
  "app_exists",
]);

type ParsedFact = {
  prefix: string;
  value?: string;
  field?: string;
  not?: Fact;
};

type Filed = {
  kind: string;
  formFactors?: string[];
  version: number;
  filedAt?: string;
  approvedVersion?: number;
  writtenFor?: { step: string; version: number; at: string };
};

export type BlockingStep = {
  id: string;
  title: string;
  plugin: string;
  action: string;
};

export type StepGate = {
  step: string;
  goAhead: Fact[];
  waitsFor: string[];
  waitsForSteps?: BlockingStep[];
  advice: Fact[];
  approval?: PlanStepApproval;
};

export type Readiness = {
  own: Fact[][];
  steps: StepGate[];
};

export type ReadinessState = {
  facts: ReadonlySet<Fact>;
  personFacts: ReadonlySet<Fact>;
  approvalGates: ApprovalGates;
  skippedFacts?: ReadonlySet<Fact>;
};

type Gate = {
  state?: PlanViewChild["state"];
  finished?: boolean;
  requires?: readonly Fact[];
  approval?: PlanStepApproval;
  after?: string;
};

type StepStanding = ReadonlyMap<string, PlanViewChild>;

type ActionLookup = {
  action(
    plugin: string,
    name: string | undefined,
  ): { builder: { returns?: readonly Fact[] } } | undefined;
};

export const isReady = ({ own, steps }: Readiness) =>
  own.length === 0 &&
  steps.every(
    ({ goAhead, waitsFor }) => goAhead.length === 0 && waitsFor.length === 0,
  );

/** What an action requires, in plain words; each alternative is enough on its own. */
export const requiresText = (
  requires: readonly (readonly Fact[])[],
  factText: (fact: Fact) => string,
) =>
  requires.length === 0
    ? "nothing"
    : requires
        .map((alternative) => alternative.map(factText).join(" and "))
        .join("; or ");

/** The fact a negated one, such as "!app_exists", says must not hold; undefined for any other. */
export const negated = (fact: Fact) =>
  fact.startsWith("!") ? fact.slice(1) : undefined;

/** The input field a templated fact names, or undefined for a plain fact. */
export const templateField = (fact: Fact) => TEMPLATE.exec(fact)?.[2];

/** Split only the first colon: a resolved value may itself contain colons, such as a URL. */
export function parseFact(fact: Fact): ParsedFact {
  const not = negated(fact);
  const plain = not ?? fact;
  const colon = plain.indexOf(":");
  const parsed: ParsedFact = { prefix: plain };
  if (colon !== -1) {
    parsed.prefix = plain.slice(0, colon);
    parsed.value = plain.slice(colon + 1);
  }
  const field = templateField(fact);
  if (field !== undefined) parsed.field = field;
  if (not !== undefined) parsed.not = not;
  return parsed;
}

/** The state and document kind of a fact about one kind of document, or undefined for any other fact. */
export function patternFact(fact: Fact) {
  const { prefix, value, not } = parseFact(fact);
  if (not !== undefined || (prefix !== "filed" && prefix !== "approved"))
    return undefined;
  const kind = value?.match(/^[\w-]+$/)?.[0];
  return kind !== undefined ? { state: prefix, kind } : undefined;
}

/** Each fact with its input field replaced by the value passed there; unfilled templates stay as-is. */
export function resolveFacts(facts: readonly Fact[], input: unknown): Fact[] {
  const fields = new Map<string, unknown>();
  if (PlainRecord.allows(input)) {
    for (const [name, value] of Object.entries(input)) fields.set(name, value);
  }
  return facts.flatMap((fact) => {
    const { prefix, field } = parseFact(fact);
    if (field === undefined) return [fact];
    const value = fields.get(field);
    if (value === undefined) return [fact];
    const values = Array.isArray(value) ? value : [value];
    return values.map((item) => {
      const text =
        typeof item === "string" ||
        typeof item === "number" ||
        typeof item === "boolean"
          ? String(item)
          : JSON.stringify(item);
      return `${prefix}:${text}`;
    });
  });
}

/** Whether an action's finished work makes a fact true; "filed:{kind}" makes any document filed. */
export function makes(made: Fact, fact: Fact) {
  if (made === fact) return true;
  const parsed = parseFact(made);
  const target = parseFact(fact);
  return (
    target.not === undefined &&
    parsed.field !== undefined &&
    parsed.prefix === target.prefix
  );
}

export function holds(fact: Fact, facts: ReadonlySet<Fact>) {
  const not = negated(fact);
  if (not !== undefined) return !facts.has(not);
  if (templateField(fact) !== undefined)
    return [...facts].some((known) => makes(fact, known));
  return facts.has(fact);
}

/** For each alternative, the facts it still lacks. Empty means nothing is required or one holds. */
export function unmet(
  requires: readonly (readonly Fact[])[],
  facts: ReadonlySet<Fact>,
): Fact[][] {
  const missing = requires.map((alternative) =>
    alternative.filter((fact) => !holds(fact, facts)),
  );
  return missing.some((lacking) => lacking.length === 0) ? [] : missing;
}

/** The facts a ready-made plan step's approval asks for, one for each unique document it names. */
export const approvalFacts = (
  approval: { of: readonly string[] } | undefined,
) => [
  ...new Set(
    (approval?.of ?? []).map((what) =>
      what === "design" ? "design_chosen" : `approved:${what}`,
    ),
  ),
];

/** Whether each of these form factors has one of these designs; true when none are listed. */
export function covers(
  designs: readonly Filed[],
  wanted: readonly string[],
): boolean {
  const made = new Set(designs.flatMap((design) => formFactorsOf(design)));
  return wanted.every((key) => made.has(key));
}

// Every listed form factor has a design, every design is approved, and no option is newer than the
// design it would replace. When form factors are listed, designs for others do not count: nobody will
// approve one for a form factor the person dropped. Uses design.filedAt from @corbits/artifacts so
// comparisons with design_option writtenFor.at share one clock.
function designChosen(
  filed: readonly Filed[],
  wanted: readonly string[] = [],
): boolean {
  const artifacts =
    wanted.length === 0
      ? filed
      : filed.filter((item) =>
          formFactorsOf(item).some((key) => wanted.includes(key)),
        );
  const designs = artifacts.filter((item) => item.kind === "design");
  if (designs.length === 0 || !covers(designs, wanted)) return false;
  if (designs.some((item) => item.approvedVersion !== item.version))
    return false;
  return !artifacts.some((item) => {
    if (item.kind !== "design_option" || item.writtenFor === undefined)
      return false;
    const { at } = item.writtenFor;
    return !designs.some(
      (design) =>
        formFactorsOf(design).some((key) =>
          formFactorsOf(item).includes(key),
        ) &&
        (design.filedAt === undefined || at <= design.filedAt),
    );
  });
}

/** What is true of a project, from its filed artifacts. */
export function projectFacts(project: {
  artifacts: readonly Filed[];
  formFactors?: readonly string[];
}): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(project.artifacts, project.formFactors))
    facts.add("design_chosen");
  for (const item of project.artifacts) {
    if (item.kind === "app") facts.add("app_exists");
    if (FILED_BUNDLES.some((bundle) => bundle === item.kind))
      facts.add(`filed:${item.kind}`);
    if (!isDocumentKind(item.kind)) continue;
    facts.add(`filed:${item.kind}`);
    if (isApproved(item)) facts.add(`approved:${item.kind}`);
  }
  return facts;
}

/** The go-ahead facts the person's own answers made true. */
export function personFacts(
  artifacts: readonly Filed[],
  formFactors?: readonly string[],
): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(artifacts, formFactors)) facts.add("design_chosen");
  for (const item of artifacts) {
    if (isDocumentKind(item.kind) && isApproved(item))
      facts.add(`approved:${item.kind}`);
  }
  return facts;
}

export const standingOf = (steps: readonly PlanViewStep[]): StepStanding =>
  new Map(actionSteps(steps).map((step) => [step.id, step]));

function approvalWaived(
  kind: string,
  filed: boolean,
  when: PlanStepApproval["when"],
  standing: StepStanding,
): boolean {
  let waived = false;
  for (const step of standing.values()) {
    if (!step.makes?.includes(kind)) continue;
    if (isSkipped(step.state) && (step.optional || when === "optional")) {
      waived = true;
      continue;
    }
    if (!step.optional || filed) return false;
    waived = true;
  }
  return waived;
}

/**
 * Facts whose producing steps on the plan are all skipped.
 * Covers both action returns (such as design_chosen) and document kinds made by skipped steps.
 */
export function skippedPlanFacts(
  catalog: ActionLookup,
  steps: readonly PlanViewStep[],
): ReadonlySet<Fact> {
  const active = new Set<Fact>();
  const skipped = new Set<Fact>();
  const record = (target: Set<Fact>, fact: Fact) => {
    target.add(fact);
    if (fact.startsWith("filed:"))
      target.add(`approved:${fact.slice("filed:".length)}`);
  };
  for (const step of actionSteps(steps)) {
    const target = isSkipped(step.state) ? skipped : active;
    const returns =
      catalog.action(step.plugin, step.action)?.builder.returns ?? [];
    for (const fact of resolveFacts(returns, step.input)) record(target, fact);
    for (const kind of step.makes ?? []) {
      record(target, kind === "app" ? "app_exists" : `filed:${kind}`);
    }
  }
  for (const fact of active) skipped.delete(fact);
  return skipped;
}

// Walk backward past skipped steps so skipping an intermediate step keeps waiting on its earlier prerequisite.
export function effectiveAfter(
  after: string | undefined,
  standing: StepStanding,
): string | undefined {
  const seen = new Set<string>();
  let current = after;
  while (current !== undefined) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    const entry = standing.get(current);
    if (entry === undefined) return undefined;
    if (!isSkipped(entry.state)) return current;
    current = entry.after;
  }
  return undefined;
}

export const makersIn =
  (catalog: { makers(fact: Fact): readonly { name: string }[] }) =>
  (fact: Fact) =>
    catalog.makers(fact).map(({ name }) => name);

/** Whether a step's approval gate currently holds work back under the active approval gates. */
export function approvalWaits(
  approval: PlanStepApproval,
  gates: ApprovalGates,
): boolean {
  if (approval.when === "required") return true;
  if (approval.before === "design") return gates.design;
  if (approval.before === "build") return gates.build;
  return gates.design || gates.build;
}

function unapprovedFacts(
  step: Gate,
  { facts, personFacts, skippedFacts }: ReadinessState,
  standing: StepStanding,
) {
  const { approval } = step;
  if (
    !approval ||
    step.finished ||
    step.state === "running" ||
    (step.state !== undefined && isSkipped(step.state))
  )
    return [];
  const { when } = approval;
  const approvedBy = when === "required" ? personFacts : facts;
  return approvalFacts(approval).filter((fact) => {
    if (holds(fact, approvedBy)) return false;
    if (when === "optional" && skippedFacts?.has(fact)) return false;
    if (!fact.startsWith("approved:")) return true;
    const kind = fact.slice("approved:".length);
    return !approvalWaived(kind, facts.has(`filed:${kind}`), when, standing);
  });
}

export function gateOf(
  step: Gate,
  state: ReadinessState,
  standing: StepStanding,
) {
  const { requires = [], approval } = step;
  const { facts, skippedFacts } = state;
  const unapproved = unapprovedFacts(step, state, standing);
  const waits =
    approval !== undefined && approvalWaits(approval, state.approvalGates);
  const goAhead = waits ? unapproved : [];
  const advice = [
    ...requires.filter(
      (fact) => !holds(fact, facts) && !skippedFacts?.has(fact),
    ),
    ...unapproved.filter((fact) => !goAhead.includes(fact)),
  ];
  return { goAhead, advice };
}

export function readiness(
  action: { builder: { requires?: readonly (readonly Fact[])[] } },
  state: ReadinessState,
  steps: readonly ({ title: string } & Gate)[],
  standing: StepStanding,
  input?: unknown,
): Readiness {
  const requires = (action.builder.requires ?? []).map((alternative) =>
    resolveFacts(alternative, input),
  );
  return {
    own: unmet(requires, state.facts),
    steps: steps.flatMap((step) => {
      const { goAhead, advice } = gateOf(step, state, standing);
      const waitedId = effectiveAfter(step.after, standing);
      const waited =
        waitedId !== undefined ? standing.get(waitedId) : undefined;
      const waitsFor =
        waited !== undefined && !waited.finished ? [waited.title] : [];
      const waitsForSteps =
        waited !== undefined && !waited.finished
          ? [
              {
                id: waited.id,
                title: waited.title,
                plugin: waited.plugin,
                action: waited.action,
              },
            ]
          : [];
      return goAhead.length + advice.length + waitsFor.length === 0
        ? []
        : [
            {
              step: step.title,
              goAhead,
              waitsFor,
              ...(waitsForSteps.length > 0 ? { waitsForSteps } : {}),
              advice,
              ...(step.approval ? { approval: step.approval } : {}),
            },
          ];
    }),
  };
}

export const gatingSteps = (
  action: { plugin: string; action: string },
  steps: readonly PlanViewStep[],
) => stepsForAction(steps, action).filter((step) => !step.finished);

function approvalSettingHint(approval: PlanStepApproval | undefined): string {
  if (approval?.when !== "optional") return "";
  if (approval.before === "design")
    return '; or turn off "Ask before starting design work" in Settings';
  if (approval.before === "build")
    return '; or turn off "Ask before starting a build" in Settings';
  return "";
}

/** Actionable recovery commands for unmet requirements or plan gates. */
export function recoveryActions(
  makers: (fact: Fact) => string[],
  ready: Readiness,
  facts: ReadonlySet<Fact>,
): string[] {
  const steps: string[] = [];
  const add = (text: string) => {
    if (!steps.includes(text)) steps.push(text);
  };
  for (const fact of ready.own.flat()) {
    const madeBy = makers(fact);
    if (madeBy[0] !== undefined) add(`run builder execute ${madeBy[0]}`);
    else if (fact.startsWith("filed:"))
      add(
        `save it with builder files save <path> --kind ${fact.slice("filed:".length)}`,
      );
  }
  for (const { goAhead, waitsForSteps = [], approval } of ready.steps) {
    for (const fact of goAhead) {
      if (fact.startsWith("approved:")) {
        const kind = fact.slice("approved:".length);
        if (!facts.has(`filed:${kind}`)) {
          add(`save it with builder files save <path> --kind ${kind}`);
          continue;
        }
      }
      const madeBy = makers(fact);
      if (madeBy[0] !== undefined) {
        add(
          `run builder execute ${madeBy[0]} (or skip the unneeded plan steps with builder set_plan by setting skipped: { why: "..." })`,
        );
      } else if (fact.startsWith("approved:")) {
        add(
          `wait for the person to approve the ${fact.slice("approved:".length)} document using its approval button or card (verbal chat approval does not unlock it${approvalSettingHint(approval)})`,
        );
      }
    }
    for (const blocker of waitsForSteps) {
      add(
        `run builder execute ${blocker.plugin} ${blocker.action} --step ${blocker.id} (or skip it with builder set_plan by setting skipped: { why: "..." } on step "${blocker.id}")`,
      );
    }
  }
  return steps;
}
