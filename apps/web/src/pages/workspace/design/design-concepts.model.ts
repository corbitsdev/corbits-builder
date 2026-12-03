/**
 * Design concepts the person compares before choosing one: each concept's designer files a
 * design_option titled by the concept, and the concept is there to open once its option is filed.
 */
import type { ProjectArtifact } from "@corbits-builder/client";
import type { DesignConcept } from "./design-concept.ts";

function isChosenDesign(
  option: ProjectArtifact,
  design: ProjectArtifact | undefined,
): boolean {
  if (design === undefined) return false;
  if (design.approvedVersion !== design.version) return false;
  if (design.title !== option.title) return false;
  return design.sha256 === option.sha256;
}

/**
 * The concepts with a filed option whose design is read, in the order the person was asked about
 * them. Directions come only from the hand-offs this room has seen.
 */
export function designConcepts(
  options: readonly ProjectArtifact[],
  asked: readonly { readonly label: string; readonly direction: string }[],
  content: (option: ProjectArtifact) => string | undefined,
  design?: ProjectArtifact,
): DesignConcept[] {
  const labels = new Set([
    ...asked.map((concept) => concept.label),
    ...options.map((option) => option.title),
  ]);
  const concepts: DesignConcept[] = [];
  for (const label of labels) {
    const option = options.find((item) => item.title === label);
    if (option === undefined) continue;
    const body = content(option);
    if (body === undefined) continue;
    const direction = asked.find(
      (concept) => concept.label === label,
    )?.direction;
    let concept: DesignConcept = {
      label,
      content: body,
      option: { artifactId: option.artifactId, version: option.version },
    };
    if (direction !== undefined) concept = { ...concept, direction };
    if (isChosenDesign(option, design)) concept = { ...concept, chosen: true };
    concepts.push(concept);
  }
  return concepts;
}
