import { lookOf, StartRefusal, taskMessage } from "@corbits-builder/plugin";
import type { DesignNotes } from "@corbits-builder/schemas/theme-tokens";
import manifest from "../package.json";
import { designThemeDocs } from "./skills.ts" with { type: "macro" };

/** What a mockup call gives each of its designers besides its concept. */
export type DesignTask = {
  instruction: string;
  lookIdeas: string;
  audience?: string | undefined;
  screens?: readonly string[] | undefined;
};

export type ChosenDesign = {
  notes?: DesignNotes | undefined;
  answers?: string | undefined;
};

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
  if (foundations === undefined) return undefined;
  return { label: look.label, foundations };
}

// It names the look, not what the workspace starts from, since a later pass continues the draft an
// earlier one left. A concept with no theme behind it is told so, since its workspace starts on the
// starter's kit tokens, which hold the person's chosen design when they chose one.
function look(concept: { label: string; direction: string }, chosen: boolean) {
  if (chosen)
    return `No theme is ready for this look: designs/styles.css starts with the starter's kit in the person's chosen design. Create its theme first with the Create a theme skill, from this direction and the person's ideas below, keeping the colors, corners and fonts its :root and .dark variables already hold: ${concept.direction}`;
  const theme = fullTheme(concept.label);
  if (theme)
    return `Its look is the ${theme.label} theme. The theme's foundations, which you follow:\n\n${theme.foundations}`;
  return `No theme is ready for this look: designs/styles.css starts with the starter's plain kit tokens. Create its theme first with the Create a theme skill, from this direction, the person's ideas below and any brand values the project has: ${concept.direction}`;
}

// A quick design's tokens alone would make six recolors of one page, so its layout goes with it.
const layoutOf = ({ home, layout }: DesignNotes) =>
  `The design has a layout of its own, which this mockup follows: navigation: ${layout.navigation}; where color lives: ${layout.color}; surfaces: ${layout.surfaces}; density: ${layout.density}. It is made to be seen first in its ${home} scheme.`;

// The hub already seeds the stylesheet with the chosen design. The designer only builds on it.
function chosenDesign(chosen: ChosenDesign | undefined) {
  if (chosen === undefined) return [];
  const seeded =
    "The person chose a design for their app: designs/styles.css already holds their colors, corners, fonts, spacing and motion in its :root and .dark variables, so build on those variables and use its spacing and motion variables in new rules.";
  const said = [seeded];
  if (chosen.notes !== undefined) said.push(layoutOf(chosen.notes));
  if (chosen.answers !== undefined) said.push(chosen.answers);
  return said;
}

/**
 * What a designer's assignment says after its documents: the concept it designs, the design the
 * person chose when they chose one and its layout, the person's own ideas for the look in their
 * words, who it is for and its screens when the call names them, and what to design or change.
 */
export function conceptAssignment(
  concept: { label: string; direction: string },
  { instruction, lookIdeas, audience, screens }: DesignTask,
  chosen: ChosenDesign | undefined,
) {
  return [
    `Design concept: ${concept.label}. ${look(concept, chosen !== undefined)}\ncheck_design validates and saves it as this concept's design option, which the person tries and chooses.`,
    ...chosenDesign(chosen),
    `The person's ideas for the look, in their words: ${lookIdeas.trim()}`,
    ...(audience === undefined ? [] : [`Who it is for: ${audience.trim()}`]),
    ...(screens === undefined
      ? []
      : [
          `The screens to design:\n${screens.map((screen) => `- ${screen.trim()}`).join("\n")}`,
        ]),
    taskMessage(instruction),
  ].join("\n\n");
}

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
