import type { ProjectArtifact } from "../../../api/types.ts";
import type {
  ChoosableConcept,
  ReviewedDesign,
} from "@corbits-builder/plugin-ui/screen";
import { isApproved } from "@corbits-builder/schemas/artifact";
import { formFactorKey } from "@corbits-builder/schemas/form-factor";
import { wording } from "../../../config.ts";

const DESIGN_OPTION = "design_option";

/** The form factor a filed design is for, by key; every design made before form factors was a web design. */
const formFactorOf = ({ files }: ProjectArtifact) => {
  const own = files?.formFactors?.[0];
  return own === undefined ? "web-app" : formFactorKey(own);
};

/** Whether a design approved for the same form factor was filed at or after this option. */
export const isSettledOption = (
  option: ProjectArtifact,
  artifacts: readonly ProjectArtifact[],
) =>
  artifacts.some(
    (item) =>
      item.kind === "design" &&
      isApproved(item) &&
      formFactorOf(item) === formFactorOf(option) &&
      Date.parse(item.filedAt) >= Date.parse(option.filedAt),
  );

/**
 * A review screen shows the option the person picked last, at its newest version, so a review
 * opened right after a pick shows that pick. With no pick, it shows the option filed last, else the
 * filed design. The server lists artifacts by last change, not by filing.
 */
function reviewedArtifact(
  artifacts: readonly ProjectArtifact[],
  picked: string | undefined,
): ProjectArtifact | undefined {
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

/** `picked` is the design option the person's last answer named, if one did. */
export function reviewedDesign(
  artifacts: readonly ProjectArtifact[],
  picked: string | undefined,
): ReviewedDesign | null {
  const reviewed = reviewedArtifact(artifacts, picked);
  if (reviewed?.files === undefined) return null;
  return {
    files: reviewed.files,
    version: reviewed.version,
    approval: reviewApproval(reviewed),
  };
}

/** The design a review of several shows for each form factor, chosen as `reviewedDesign` does. */
export const reviewedDesigns = (
  options: readonly ProjectArtifact[],
  picked: string | undefined,
): ReviewedDesign[] =>
  [...Map.groupBy(options, formFactorOf).values()].flatMap(
    (same) => reviewedDesign(same, picked) ?? [],
  );

/** The filed concepts served as a folder, until the chosen one is filed as its form factor's design. */
export function choosableConcepts(
  artifacts: readonly ProjectArtifact[],
): ChoosableConcept[] {
  const designed = new Set(
    artifacts.filter(({ kind }) => kind === "design").map(formFactorOf),
  );
  return artifacts.flatMap((option) =>
    option.kind !== DESIGN_OPTION ||
    option.files === undefined ||
    designed.has(formFactorOf(option))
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
