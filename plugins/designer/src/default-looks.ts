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
    `${CONCEPTS} Once the person has chosen a design on designer design-application, the concept is named for that design and takes its look from it, whatever label the call sends, so another look is the next design they choose there. While they have chosen none, its label is the exact label of one of these themes, chosen for who uses the product and the work they do there. Its direction says in one sentence why that theme suits them; the person reads it beside the design. The theme carries the whole look, so write no colors, type or layout. A label that is none of these themes has no theme yet. Use one only when the person asked for a look of their own or gave their brand, and set createTheme; its direction is then that brand or idea in their words:`,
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
    "These are the ready themes a concept can name, each with what it is for. When your concept is one of them, its stylesheet is already in designs/styles.css and its full foundations are in your task: follow them. A look that is none of them has no ready theme: create one with the Create a theme skill before you draw.",
    ...themes,
  ].join("\n\n");
}
