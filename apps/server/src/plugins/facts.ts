import { actionSteps, isSkipped, stepsForAction } from "@corbits-builder/plan";
import type { Fact } from "@corbits-builder/plugin";
import { isApproved, isDocumentKind } from "@corbits-builder/schemas/artifact";
import type {
  ApprovalGates,
  PlanStepApproval,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import { type } from "arktype";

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
  requires?: readonly Fact[];
  approval?: PlanStepApproval;
  after?: string;
};

type StepStanding = ReadonlyMap<
  string,
  {
    id: string;
    title: string;
    plugin: string;
    action: string;
    finished: boolean;
    skipped: boolean;
    after?: string | undefined;
  }
>;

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

// Uses design.filedAt from @corbits/artifacts so comparisons with design_option writtenFor.at share one clock.
function chosenDesignAt(artifacts: readonly Filed[]): string | undefined {
  const design = artifacts.find((item) => item.kind === "design");
  if (design === undefined || design.approvedVersion !== design.version)
    return undefined;
  return design.filedAt ?? "";
}

function isNewerDesignOption(
  item: Filed,
  chosenAt: string | undefined,
): boolean {
  if (item.kind !== "design_option" || item.writtenFor === undefined)
    return false;
  if (chosenAt === undefined) return true;
  if (chosenAt === "") return false;
  return item.writtenFor.at > chosenAt;
}

function designChosen(artifacts: readonly Filed[]): boolean {
  const chosenAt = chosenDesignAt(artifacts);
  if (chosenAt === undefined) return false;
  return !artifacts.some((item) => isNewerDesignOption(item, chosenAt));
}

/** What is true of a project, from its filed artifacts. */
export function projectFacts(project: {
  artifacts: readonly Filed[];
}): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(project.artifacts)) facts.add("design_chosen");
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
export function personFacts(artifacts: readonly Filed[]): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(artifacts)) facts.add("design_chosen");
  for (const item of artifacts) {
    if (isDocumentKind(item.kind) && isApproved(item))
      facts.add(`approved:${item.kind}`);
  }
  return facts;
}

/** The unapproved approval facts each plan step's filed work awaits, keyed by step id. */
export function stepApprovals(
  artifacts: readonly Filed[],
): ReadonlyMap<string, readonly Fact[]> {
  const byStep = new Map<string, Set<Fact>>();
  const chosenAt = chosenDesignAt(artifacts);
  const record = (step: string, fact: Fact) => {
    let facts = byStep.get(step);
    if (facts === undefined) {
      facts = new Set<Fact>();
      byStep.set(step, facts);
    }
    facts.add(fact);
  };
  for (const item of artifacts) {
    if (item.writtenFor === undefined) continue;
    if (item.kind === "design_option") {
      if (isNewerDesignOption(item, chosenAt))
        record(item.writtenFor.step, "design_chosen");
      continue;
    }
    if (isDocumentKind(item.kind) && !isApproved(item))
      record(item.writtenFor.step, `approved:${item.kind}`);
  }
  return new Map([...byStep].map(([step, facts]) => [step, [...facts]]));
}

/** Each action step of a plan by id, with its title, whether it is finished or skipped, and its wait target. */
export const standingOf = (steps: readonly PlanViewStep[]): StepStanding =>
  new Map(
    actionSteps(steps).map(
      ({ id, title, plugin, action, finished, state, after }) => [
        id,
        {
          id,
          title,
          plugin,
          action,
          finished,
          skipped: isSkipped(state),
          after,
        },
      ],
    ),
  );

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
    if (!entry.skipped) return current;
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

function gateOf(
  { requires = [], approval }: Gate,
  { facts, personFacts: own, approvalGates, skippedFacts }: ReadinessState,
) {
  const when = approval?.when;
  const approvedBy = when === "required" ? own : facts;
  const unapproved = approvalFacts(approval).filter(
    (fact) =>
      !holds(fact, approvedBy) &&
      !(when === "optional" && skippedFacts?.has(fact)),
  );
  const waits =
    approval !== undefined && approvalWaits(approval, approvalGates);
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
      const { goAhead, advice } = gateOf(step, state);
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
