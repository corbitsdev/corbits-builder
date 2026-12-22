import type { FiledArtifact } from "@corbits-builder/plugin";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import {
  formFactorKey,
  formFactorOf,
  formFactorsText,
  formFactorText,
  savedFormFactors,
} from "@corbits-builder/schemas/form-factor";
import { fieldsText, pickFormFactor } from "../pick-form-factor.ts";
import {
  approvedIn,
  type Input,
  type Output,
  type ReviewDesign,
} from "./schema.ts";

const isFor = (item: FiledArtifact, keys: readonly string[] = []) =>
  (item.formFactors ?? []).some((key) => keys.includes(key));

/** Whether the person approved a design for the same form factor since this option was filed. */
const isSettled = (option: FiledArtifact, designs: readonly FiledArtifact[]) =>
  designs.some(
    (design) =>
      design.approvedVersion === design.version &&
      isFor(design, option.formFactors) &&
      Date.parse(design.filedAt) >= Date.parse(option.filedAt),
  );

/**
 * The design options a review opens on: every one still waiting for approval, for the form factor
 * the call names or for all of the project's. With none waiting it shows those already approved
 * again, unless a form factor has no design yet.
 */
export function designsToReview(
  named: typeof Input.infer,
  formFactors: unknown,
  artifacts: readonly FiledArtifact[],
): { designs?: ReviewDesign[] } | { problem: string } {
  const saved = savedFormFactors(formFactors);
  // A project that never saved a form factor has one design to review, the newest, as it always had.
  if (
    saved.length === 0 &&
    named.formFactor === undefined &&
    named.platform === undefined
  )
    return {};
  let choices = saved;
  if (named.formFactor !== undefined || named.platform !== undefined) {
    const picked = pickFormFactor(saved, named);
    if ("problem" in picked) return picked;
    choices = [picked.choice];
  }
  const wanted = choices.map(formFactorKey);
  const made = artifacts.filter(
    (item) =>
      (item.kind === "design" || item.kind === "design_option") &&
      isFor(item, wanted),
  );
  const options = made.filter(({ kind }) => kind === "design_option");
  const designs = made.filter(({ kind }) => kind === "design");
  const waiting = options.filter((option) => !isSettled(option, designs));
  const missing = choices.filter(
    (choice) => !made.some((item) => isFor(item, [formFactorKey(choice)])),
  );
  if (waiting.length === 0 && missing.length > 0)
    return {
      problem: `there is no design for ${formFactorsText(missing)} yet. Run builder execute designer mockup for it first, with ${fieldsText(missing, saved)} in the input.`,
    };
  const shown = waiting.length > 0 ? waiting : options;
  if (shown.length === 0)
    return {
      problem: `the design for ${formFactorsText(choices)} is already approved, and no other is waiting. To change it, run builder execute designer mockup first.`,
    };
  return {
    designs: shown.map(({ artifactId, version, title, formFactors: keys }) => ({
      option: artifactId,
      version,
      title,
      formFactors: (keys ?? []).map(formFactorOf),
    })),
  };
}

/** What the host gives a review: the project's design to review, and one for each form factor. */
export type ReviewResources = {
  design: ReviewedDesign | null;
  designs: readonly ReviewedDesign[];
};

/** A design a review covers, with its files as the host serves them. */
export type ShownDesign = ReviewDesign & { design: ReviewedDesign };

/**
 * The designs a review draws, in the order it lists them. Of several made for one form factor the
 * host serves the one to look at, so a design it does not serve is not drawn.
 */
export const shownDesigns = (
  { designs = [] }: typeof Input.infer,
  served: readonly ReviewedDesign[],
): ShownDesign[] =>
  designs.flatMap((covered) => {
    const design = served.find(
      ({ approval }) =>
        "option" in approval && approval.option === covered.option,
    );
    return design === undefined
      ? []
      : [{ ...covered, version: design.version, design }];
  });

/**
 * The one design a review of a single design draws. A project that saved no form factor has no list,
 * so the host says which.
 */
export const oneDesign = (
  input: typeof Input.infer,
  { design, designs }: ReviewResources,
): ReviewedDesign | null =>
  input.designs === undefined
    ? design
    : (shownDesigns(input, designs)[0]?.design ?? null);

const listed = (designs: readonly ReviewDesign[]) =>
  designs
    .map(
      ({ option, version, title, formFactors }) =>
        `${JSON.stringify(title)} for ${formFactorsText(formFactors)} (${option} v${String(version)})`,
    )
    .join(", ");

/** Why an answer does not fit the designs its review opened on, or undefined when it does. */
export function outsideReview(
  output: Output,
  { designs }: typeof Input.infer,
): string | undefined {
  // A project with no form factor saved, or a review opened before one was, has no list to check.
  if (designs === undefined) return undefined;
  const { decision, option, version, changes = [] } = output;
  const approved = approvedIn(output);
  const changed = [
    ...(decision === "changes" && option !== undefined && version !== undefined
      ? [{ option, version }]
      : []),
    ...changes,
  ];
  const coveredBy = (named: { option: string; version: number }) =>
    designs.find(
      (each) => each.option === named.option && named.version >= each.version,
    );
  for (const named of [...approved, ...changed])
    if (coveredBy(named) === undefined)
      return `${named.option} v${String(named.version)} is not a design this review is for. It is for ${listed(designs)}. Answer with one of those, or run builder execute designer review for the other one's formFactor.`;
  const both = approved.find((one) =>
    changed.some((other) => other.option === one.option),
  );
  if (both !== undefined)
    return `${both.option} is both approved and to be changed. Do one or the other.`;
  const keys = approved.flatMap((each) =>
    (coveredBy(each)?.formFactors ?? []).map(formFactorKey),
  );
  const twice = keys.find((key, index) => keys.indexOf(key) !== index);
  if (twice !== undefined)
    return `two designs are approved for ${formFactorText(twice)}, and each form factor has one. Approve one of them.`;
  const covered = new Set(
    designs.flatMap(({ formFactors }) => formFactors.map(formFactorKey)),
  );
  if (
    decision === "changes" &&
    output.message !== undefined &&
    option === undefined &&
    covered.size > 1
  )
    return `the message does not say which design to change. The review is for ${listed(designs)}. Answer with changes: [{ option, version, message }] for each one to change.`;
  return undefined;
}
