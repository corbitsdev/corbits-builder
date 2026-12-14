import type { Fact } from "@corbits-builder/plugin";
import { isApproved, isDocumentKind } from "@corbits-builder/schemas/artifact";
import type { Preferences } from "@corbits-builder/schemas/preferences";
import { agentDecidesApprovals } from "../config/preferences.ts";

// The documents a plugin may name in a plain fact. Any other document's kind is named through a
// template on a field the plugin takes, such as "filed:{kind}", and holds once it is filed.
export const DOCUMENT_KINDS = [
  "problem_brief",
  "constraints",
  "approaches",
  "product_requirements",
  "build_plan",
  "user_manual",
] as const;

// What is filed whole, never written as text, that a plugin may still name as filed.
const FILED_BUNDLES = ["design_option", "approval_package"] as const;

// Every fact a plugin may name plainly. A design option is filed but never approved: the person
// approves a design by choosing one; an approval package is what the person shows others.
export const FACTS: ReadonlySet<Fact> = new Set([
  ...[...DOCUMENT_KINDS, ...FILED_BUNDLES].map((kind) => `filed:${kind}`),
  ...DOCUMENT_KINDS.map((kind) => `approved:${kind}`),
  "design_chosen",
  "app_exists",
]);

type Filed = {
  kind: string;
  version: number;
  filedAt?: string;
  approvedVersion?: number;
  writtenFor?: { step: string; version: number; at: string };
};

// The latest record of a check, with the facts it returns for its input.
type Checked = {
  result: "pass" | "fail" | "skipped";
  current: boolean;
  returns: readonly Fact[];
};

// Uses the design's filedAt, the document store's clock, so comparisons with design_option
// writtenFor.at share one clock.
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

// A design is chosen at its current version unless a plan step filed a newer design option.
function designChosen(artifacts: readonly Filed[]): boolean {
  const chosenAt = chosenDesignAt(artifacts);
  if (chosenAt === undefined) return false;
  return !artifacts.some((item) => isNewerDesignOption(item, chosenAt));
}

/**
 * What is true of a project, from its filed artifacts, how the person chose to work and its checks.
 * A document stays approved across small unplanned rewrites, and re-gates when a plan step rewrites
 * it. A design is chosen at its current version while no plan step has filed a newer option. A fact
 * a check returns holds while that check's latest record is a pass or the person's skip and
 * everything it read is still what the project has saved.
 */
export function projectFacts(project: {
  artifacts: readonly Filed[];
  preferences: Preferences;
  checks: readonly Checked[];
}): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  const agentDecides = agentDecidesApprovals(project.preferences);
  if (designChosen(project.artifacts)) facts.add("design_chosen");
  for (const item of project.artifacts) {
    if (item.kind === "app") facts.add("app_exists");
    if (FILED_BUNDLES.some((bundle) => bundle === item.kind))
      facts.add(`filed:${item.kind}`);
    if (!isDocumentKind(item.kind)) continue;
    facts.add(`filed:${item.kind}`);
    if (isApproved(item) || agentDecides) facts.add(`approved:${item.kind}`);
  }
  for (const { result, current, returns } of project.checks)
    if (current && result !== "fail")
      for (const fact of returns) facts.add(fact);
  return facts;
}

/**
 * The go-ahead facts the person's own answers made true: each document whose latest plan-step
 * version they approved and the design chosen at its current version. An approval left to Builder
 * is not among them, so a ready-made plan's step whose approval is required still waits for the
 * person. A design Builder chose for a single concept is recorded as chosen, so it counts.
 */
export function personFacts(artifacts: readonly Filed[]): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(artifacts)) facts.add("design_chosen");
  for (const item of artifacts) {
    if (isDocumentKind(item.kind) && isApproved(item))
      facts.add(`approved:${item.kind}`);
  }
  return facts;
}

/**
 * The unapproved approval facts each plan step's filed work awaits, keyed by step id.
 */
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
      if (isNewerDesignOption(item, chosenAt)) {
        record(item.writtenFor.step, "design_chosen");
      }
      continue;
    }
    if (isDocumentKind(item.kind) && !isApproved(item)) {
      record(item.writtenFor.step, `approved:${item.kind}`);
    }
  }
  const result = new Map<string, readonly Fact[]>();
  for (const [step, facts] of byStep) result.set(step, [...facts]);
  return result;
}
