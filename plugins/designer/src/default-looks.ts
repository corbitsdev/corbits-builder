import type { DesignBuilder } from "@corbits-builder/plugin";

type Look = DesignBuilder["looks"][number];

const CONCEPTS =
  "The one concept this run makes: a label and a direction. A concept designed before gets a fresh designer that changes its latest draft, so another look is another concept.";

/**
 * What the coordinator reads of the mockup's concepts: with the looks the plugin declares, each a
 * theme by the exact label that starts its designer from it.
 */
export function conceptsAbout(looks: readonly Look[]) {
  if (looks.length === 0) return CONCEPTS;
  return [
    `${CONCEPTS} To change a design that exists, use its name; a new name starts another design to compare. Once the person has chosen a look on designer design-application, the concept takes that look, so its label names the design for the person's app, and another look is the next one they choose there. While they have chosen none, its label is the exact label of one of these themes, chosen for who uses the product and the work they do there. Its direction says in one sentence why that theme suits them; the person reads it beside the design. The theme carries the whole look, so write no colors, type or layout. A label that is none of these themes has no theme yet. Use one only when the person asked for a look of their own or gave their brand, and set createTheme; its direction is then that brand or idea in their words:`,
    ...looks.map(({ label, direction }) => `- ${label}: ${direction}`),
  ].join("\n");
}

// A theme's DESIGN.md says what its look is for under Direction.
const directionOf = (designDoc: string) =>
  designDoc
    .split(/^## Direction\n/m)[1]
    ?.split(/^## /m)[0]
    ?.trim();

/**
 * The designer's looks skill: each theme it offers, with what it is for as the theme's own DESIGN.md
 * says it.
 */
export function looksSkill(
  design: DesignBuilder,
  themeDocs: Readonly<Record<string, string>>,
) {
  const themes = design.looks.flatMap(({ label, theme }) => {
    const doc = theme && themeDocs[theme];
    const direction = doc && directionOf(doc);
    return direction ? [`### ${label} theme\n\n${direction}`] : [];
  });
  return [
    "## Skill: Looks",
    "These are the built-in themes a concept can use when your task explicitly names one as its theme and includes its foundations: follow those foundations and the theme stylesheet already in designs/styles.css. When your task says the person chose a design or no theme is ready — even if the concept shares a name such as Editorial or Console — ignore the built-in themes below and build on the seeded tokens and layout notes in your task with the Create a theme skill.",
    ...themes,
  ].join("\n\n");
}
