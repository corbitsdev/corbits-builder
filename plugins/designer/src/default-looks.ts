import type { DesignBuilder } from "@corbits-builder/plugin";

type Look = DesignBuilder["looks"][number];

const CONCEPTS =
  "The designs to make, each a short concept label and a one-sentence focus: one for a single design, or up to five distinct directions when exploring. When approvals are handed over to Builder, give exactly one. Pass the product focus and user intent only — do not invent color palettes, surface treatments, or sidebar and panel layouts unless the user explicitly asked for them. A concept designed before gets a fresh designer that refines its latest draft.";

/**
 * What the coordinator reads of the mockup's concepts: free-form bespoke concepts tailored to the
 * product rather than rigid canned themes.
 */
export function conceptsAbout(_looks: readonly Look[]) {
  return CONCEPTS;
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
    "These are the themes Builder offers a person by name, each with what it is for. When your concept is one of them, its stylesheet is already in designs/styles.css and its full foundations are in your task: follow them. A look that is none of them has no ready theme: create one with the Create a theme skill before you draw.",
    ...themes,
  ].join("\n\n");
}
