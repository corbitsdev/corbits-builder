import type { ProjectArtifact } from "../../../api/types.ts";
import type {
  ChoosableConcept,
  ReviewedDesign,
} from "@corbits-builder/plugin-ui/screen";
import { isApproved } from "@corbits-builder/schemas/artifact";
import { wording } from "../../../config.ts";

const DESIGN_OPTION = "design_option";

/** The form factors a filed design is for; every design made before form factors was a web design. */
export const formFactorsOf = ({ files }: ProjectArtifact): string[] =>
  files?.formFactors?.map(({ is }) => is) ?? ["web-app"];

const sharesFormFactor = (one: ProjectArtifact, other: ProjectArtifact) =>
  formFactorsOf(one).some((is) => formFactorsOf(other).includes(is));

/** Whether a design approved for the same form factor was filed at or after this option. */
export const isSettledOption = (
  option: ProjectArtifact,
  artifacts: readonly ProjectArtifact[],
) =>
  artifacts.some(
    (item) =>
      item.kind === "design" &&
      isApproved(item) &&
      sharesFormFactor(item, option) &&
      Date.parse(item.filedAt) >= Date.parse(option.filedAt),
  );

/**
 * A review screen shows a design of the form factor it was opened for, when it names one. Among
 * those, options still waiting for approval come first, so approving one form factor's design leads
 * to the next one's. Then it shows the option the person picked last, at its newest version, so a
 * review opened right after a pick shows that pick. With no pick, it shows the option filed last,
 * else the filed design. The server lists artifacts by last change, not by filing.
 */
function reviewedArtifact(
  all: readonly ProjectArtifact[],
  picked: string | undefined,
  formFactor: string | undefined,
): ProjectArtifact | undefined {
  const named = all.filter(
    (item) =>
      formFactor !== undefined && formFactorsOf(item).includes(formFactor),
  );
  const designs = named.length > 0 ? named : all;
  const waiting = designs.filter(
    (item) => item.kind === DESIGN_OPTION && !isSettledOption(item, all),
  );
  const artifacts = waiting.length > 0 ? waiting : designs;
  const pick = artifacts.find(
    (item) => item.kind === DESIGN_OPTION && item.artifactId === picked,
  );
  if (pick !== undefined) return pick;
  let newest: ProjectArtifact | undefined;
  for (const item of artifacts) {
    if (item.kind !== DESIGN_OPTION) continue;
    if (
      newest !== undefined &&
      Date.parse(item.filedAt) <= Date.parse(newest.filedAt)
    )
      continue;
    newest = item;
  }
  return newest ?? artifacts.find((item) => item.kind === "design");
}

/**
 * How a design on a review screen can be approved. Only an option is approved there: the server
 * records the choice from the answer.
 */
function reviewApproval(item: ProjectArtifact): ReviewedDesign["approval"] {
  if (item.kind === DESIGN_OPTION) return { option: item.artifactId };
  return {
    unavailable:
      item.approvedVersion === item.version
        ? wording.designReview.approved
        : wording.designReview.noOption,
  };
}

/**
 * `picked` is the design option the person's last answer named, if one did, and `formFactor` the one
 * the open review names.
 */
export function reviewedDesign(
  artifacts: readonly ProjectArtifact[],
  picked: string | undefined,
  formFactor?: string,
): ReviewedDesign | null {
  const reviewed = reviewedArtifact(artifacts, picked, formFactor);
  if (reviewed?.files === undefined) return null;
  return {
    files: reviewed.files,
    version: reviewed.version,
    approval: reviewApproval(reviewed),
  };
}

/** The filed concepts served as a folder, until the chosen one is filed as its form factor's design. */
export function choosableConcepts(
  artifacts: readonly ProjectArtifact[],
): ChoosableConcept[] {
  const designs = artifacts.filter((item) => item.kind === "design");
  return artifacts.flatMap((option) =>
    option.kind !== DESIGN_OPTION ||
    option.files === undefined ||
    designs.some((design) => sharesFormFactor(design, option))
      ? []
      : [
          {
            label: option.title,
            direction: undefined,
            files: option.files,
            version: option.version,
            approval: reviewApproval(option),
          },
        ],
  );
}
