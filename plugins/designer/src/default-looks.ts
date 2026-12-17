import type { DesignBuilder } from "@corbits-builder/plugin";

type Look = DesignBuilder["looks"][number];

const CONCEPTS =
  "The one design this call makes: a label and a direction. The label names the design: an existing design's label changes its latest draft, and a new label starts another design to compare.";

/**
 * What the coordinator reads of the mockup's concepts: with the looks the plugin declares, each a
 * theme by the exact label that starts its designer from it.
 */
export function conceptsAbout(looks: readonly Look[]) {
  if (looks.length === 0) return CONCEPTS;
  return [
    `${CONCEPTS} On designer design-application, a quick design, guided sliders with a palette and pairing, or inspiration with one chooses the look. Use the chosen design or palette name as the label without picking another theme. Describe the product's direction in one sentence. Use designer design-application again if the person asks for a different look. For inspiration without a palette, or a look of their own or their brand's, use another label with createTheme. Give that look in their words as the direction. Before the person chooses a look, pick one of these themes by exact label for the product's users and work. Say in one sentence why it suits them, because the person reads it beside the design:`,
    ...looks.map(({ label, direction }) => `- ${label}: ${direction}`),
  ].join("\n");
}

// A theme's DESIGN.md says what its look is for under Direction.
function directionOf(designDoc: string) {
  return designDoc
    .split(/^## Direction\n/m)[1]
    ?.split(/^## /m)[0]
    ?.trim();
}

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
    return direction ? [`## ${label} theme\n\n${direction}`] : [];
  });
  return [
    "# Built-in themes",
    "Each theme Builder ships, with the idea behind it. The assignment says whether this design builds on one of them or takes a theme of its own.",
    ...themes,
  ].join("\n\n");
}
