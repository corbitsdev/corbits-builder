import type { Fact } from "@corbits-builder/plugin";
import { approvalFact } from "@corbits-builder/plugin-host/facts";
import {
  isApproved,
  isDocumentKind,
  type ArtifactListItem,
} from "@corbits-builder/schemas/artifact";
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

type Filed = Pick<
  ArtifactListItem,
  | "kind"
  | "version"
  | "filedAt"
  | "approvedVersion"
  | "approvedAt"
  | "writtenFor"
>;

const approvedDesign = (artifacts: readonly Filed[]) =>
  artifacts.find(
    ({ kind, approvedVersion }) =>
      kind === "design" && approvedVersion !== undefined,
  );

const optionAfterDesign = (
  writtenFor: NonNullable<Filed["writtenFor"]>,
  design: Filed | undefined,
) =>
  design === undefined ||
  Date.parse(writtenFor.at) > Date.parse(design.approvedAt ?? design.filedAt);

// The person approves a design by choosing among the options, so an option a plan step's run wrote
// after the choice puts the choice to them again, as a later version of a document does.
const designChosen = (artifacts: readonly Filed[]) => {
  const design = approvedDesign(artifacts);
  return (
    design !== undefined &&
    design.approvedVersion === design.version &&
    !artifacts.some(
      ({ kind, writtenFor }) =>
        kind === "design_option" &&
        writtenFor !== undefined &&
        optionAfterDesign(writtenFor, design),
    )
  );
};

/** The approval each unapproved document or design option waits on, with the plan step whose run last wrote it. */
export const stepApprovals = (artifacts: readonly Filed[]) => {
  const design = approvedDesign(artifacts);
  return artifacts.flatMap((filed) => {
    const { kind, writtenFor } = filed;
    if (writtenFor === undefined) return [];
    if (kind === "design_option")
      return optionAfterDesign(writtenFor, design)
        ? [{ step: writtenFor.step, fact: approvalFact("design") }]
        : [];
    if (isDocumentKind(kind) && !isApproved(filed))
      return [{ step: writtenFor.step, fact: approvalFact(kind) }];
    return [];
  });
};

// The latest record of a check, with the facts it returns for its input.
type Checked = {
  result: "pass" | "fail" | "skipped";
  current: boolean;
  returns: readonly Fact[];
};

/**
 * What is true of a project, from its filed artifacts, how the person chose to work and its checks.
 * A document stays approved until a plan step's run writes a later version of it. A design is
 * chosen only at its current version. A fact a check returns holds while that check's latest record
 * is a pass or the person's skip and everything it read is still what the project has saved.
 */
export function projectFacts(project: {
  artifacts: readonly Filed[];
  preferences: Preferences;
  checks: readonly Checked[];
}): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  const agentDecides = agentDecidesApprovals(project.preferences);
  if (designChosen(project.artifacts)) facts.add("design_chosen");
  for (const filed of project.artifacts) {
    const { kind } = filed;
    if (kind === "app") facts.add("app_exists");
    if (FILED_BUNDLES.some((bundle) => bundle === kind))
      facts.add(`filed:${kind}`);
    if (!isDocumentKind(kind)) continue;
    facts.add(`filed:${kind}`);
    if (isApproved(filed) || agentDecides) facts.add(`approved:${kind}`);
  }
  for (const { result, current, returns } of project.checks)
    if (current && result !== "fail")
      for (const fact of returns) facts.add(fact);
  return facts;
}

/**
 * The go-ahead facts the person's own answers made true: each document they approved a version of
 * and the design chosen at its current version. An approval left to Builder is not among them, so a ready-made plan's
 * step whose approval is required still waits for the person. A design Builder chose for a single
 * concept is recorded as chosen, so it counts.
 */
export function personFacts(artifacts: readonly Filed[]): ReadonlySet<Fact> {
  const facts = new Set<Fact>();
  if (designChosen(artifacts)) facts.add("design_chosen");
  for (const filed of artifacts)
    if (isDocumentKind(filed.kind) && isApproved(filed))
      facts.add(`approved:${filed.kind}`);
  return facts;
}
