import type { ProjectArtifact } from "@corbits-builder/client";
import type { ReviewedDesign } from "@corbits-builder/plugin-ui/screen";
import { wording } from "../../../config.ts";

/** The kind of the document each concept's designer files, titled by its concept. */
export const DESIGN_OPTION = "design_option";

/** A design concept the person compares, and the document pane tab that shows it. */
export type DesignConcept = {
  readonly label: string;
  readonly direction?: string;
  /** The filed option's design bundle. */
  readonly content: string;
  /** The filed option at the version the person sees, which they choose by. */
  readonly option: { readonly artifactId: string; readonly version: number };
  /** The person chose this concept, and its option is the approved design. */
  readonly chosen?: boolean;
};

const CONCEPT_TAB = "concept:";

/** The pane tab, and the document id the conversation opens, for one concept. */
export const conceptTab = (label: string) => CONCEPT_TAB + label;
export const conceptOfTab = (id: string) =>
  id.startsWith(CONCEPT_TAB) ? id.slice(CONCEPT_TAB.length) : undefined;

/**
 * The design a review screen shows: the option filed last, so a person who changed the look sees the
 * new one, else the filed design. The hub lists artifacts by last change, not by filing.
 */
export function reviewedArtifact(
  artifacts: readonly ProjectArtifact[],
): ProjectArtifact | undefined {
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
 * How a design on a review screen can be approved. Only an option is approved there: the hub
 * records the choice from the answer.
 */
export function reviewApproval(
  item: ProjectArtifact,
): ReviewedDesign["approval"] {
  if (item.kind === DESIGN_OPTION) return { option: item.artifactId };
  return {
    unavailable:
      item.approvedVersion === item.version
        ? wording.designReview.approved
        : wording.designReview.noOption,
  };
}
