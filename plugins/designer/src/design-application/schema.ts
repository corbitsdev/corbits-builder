import { type } from "arktype";
import { DesignOverrides, DesignSliders } from "../aesthetic/schema.ts";
import { pairings, palettes } from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

/** The project values the screen reads and saves, by the names the manifest declares. */
export const VALUE = {
  overrides: "design.overrides",
  sample: "design.sample-html",
  sliders: "design.sliders",
  theme: "design.theme",
  tokens: "design.tokens",
} as const;

/** The steps of a way to a design of the person's own, each shown on its own over the page. */
export const STEPS = ["sliders", "scorecard", "color", "typography"] as const;
export type Step = (typeof STEPS)[number];

// What each path's answer must carry and may carry besides; it admits nothing else, so the step a
// draft is on never reaches an answer.
const PATH_FIELDS = {
  quick: { needs: ["design"], may: ["details"] },
  inspiration: { needs: ["ideas", "palette", "pairing"], may: ["details"] },
  guided: {
    needs: ["sliders", "overrides", "palette", "pairing"],
    may: ["details"],
  },
} as const;

// Patterns rather than lists of ids: the host keeps a draft whose only faults are patterns, so a
// draft with nothing picked holds an empty id, and one back on the designs an empty step, which
// no answer may carry.
const oneOf = (ids: readonly string[]) =>
  type("string").matching(new RegExp(`^(${ids.join("|")})$`));
const PairingId = oneOf(pairings.map(({ id }) => id));
const PaletteId = oneOf(palettes.map(({ id }) => id));
const QuickDesignId = oneOf(quickDesigns.map(({ id }) => id));
const StepName = oneOf(STEPS);
const Words = type("0 < string <= 4000");

// The screen reads the sample page itself, so the coordinator passes nothing.
export const Input = type({ "+": "reject" });

// Flat, so the host reads a draft back field by field; a union's draft would not read back. Each
// way of coming to a design is one path: quick takes a design whole with any details the person
// adds, inspiration goes from the person's own ideas to a palette and a pairing, and guided goes
// from the sliders and their scorecard to the same two.
export const Output = type({
  "+": "reject",
  path: "'quick' | 'inspiration' | 'guided'",
  "design?": QuickDesignId,
  "details?": Words,
  "ideas?": Words,
  "step?": StepName,
  "sliders?": DesignSliders,
  "overrides?": DesignOverrides,
  "palette?": PaletteId,
  "pairing?": PairingId,
}).narrow((output, ctx) => {
  const { needs, may } = PATH_FIELDS[output.path];
  const admitted = new Set<string>(["path", ...needs, ...may]);
  const fits =
    needs.every((field) => output[field] !== undefined) &&
    Object.entries(output).every(
      ([field, value]) => value === undefined || admitted.has(field),
    );
  return (
    fits ||
    ctx.reject({
      path: ["path"],
      expected: `a ${output.path} answer of ${needs.join(", ")}`,
    })
  );
});
