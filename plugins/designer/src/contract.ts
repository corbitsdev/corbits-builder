import { lookOf, StartRefusal, taskMessage } from "@corbits-builder/plugin";
import manifest from "../package.json";
import { designThemeDocs } from "./skills.ts" with { type: "macro" };

const THEME_DOCS = designThemeDocs();

// The filed documents a designer works from, read-only in its workspace.
export const DESIGNER_INPUTS = [
  "problem_brief",
  "constraints",
  "approaches",
  "product_requirements",
] as const;

/**
 * The full theme a concept's label names: a look that is a theme itself, with the foundations its
 * DESIGN.md lays down. A designer draws only from one of these or from a theme it creates, since a
 * look without concrete layout rules comes out as a wireframe.
 */
export function fullTheme(label: string) {
  const look = lookOf(manifest.builder.design, label);
  if (look === undefined || look.id !== look.theme) return undefined;
  const foundations = THEME_DOCS[look.id];
  return foundations === undefined
    ? undefined
    : { label: look.label, foundations };
}

const look = (concept: { label: string; direction: string }) =>
  `Direction: ${concept.direction.trim()}`;

/** What a mockup call gives each of its designers besides its concept. */
export type DesignTask = {
  instruction: string;
  lookIdeas: string;
  audience?: string | undefined;
  screens?: readonly string[] | undefined;
};

/**
 * What a designer's assignment says after its documents: the concept direction, the person's own
 * ideas for the look in their words, who it is for and its screens when named, and what to design.
 */
export const conceptAssignment = (
  concept: { label: string; direction: string },
  { instruction, lookIdeas, audience, screens }: DesignTask,
) =>
  [
    `Design concept: ${concept.label}\n${look(concept)}`,
    `User look preferences: ${lookIdeas.trim()}`,
    ...(audience === undefined ? [] : [`Audience: ${audience.trim()}`]),
    ...(screens === undefined
      ? []
      : [
          `Key screens:\n${screens.map((screen) => `- ${screen.trim()}`).join("\n")}`,
        ]),
    taskMessage(instruction),
  ].join("\n\n");

// Each pass on a concept is its own designer, one at a time. Without live, the other is still
// starting, from another call in the same turn.
export const designerBusy = (concept: string, live?: { runId: string }) =>
  new StartRefusal(
    live === undefined
      ? "designer_starting: a designer is already starting for this project"
      : "designer_running: the " +
          concept +
          " designer is still working in run " +
          live.runId +
          "; its design arrives as a message, and the next pass on it can start after",
  );
