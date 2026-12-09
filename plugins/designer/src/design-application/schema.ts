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

// Each path's fields chosen before its steps, then its steps in order with the field each fills.
// An answer carries exactly these and any details, so the step a draft is on never reaches one.
export const PATHS = {
  quick: { before: ["design"], steps: [] },
  inspiration: {
    before: ["ideas"],
    steps: [
      ["color", "palette"],
      ["typography", "pairing"],
    ],
  },
  guided: {
    before: [],
    steps: [
      ["sliders", "sliders"],
      ["scorecard", "overrides"],
      ["color", "palette"],
      ["typography", "pairing"],
    ],
  },
} as const;
export type Path = keyof typeof PATHS;
export type StepFill = (typeof PATHS)[Path]["steps"][number];
export type Step = StepFill[0];

/** Every field a path's answer must carry. */
export function fieldsOf(path: Path) {
  const { before, steps } = PATHS[path];
  return [...before, ...steps.map(([, field]) => field)];
}

// The host keeps a draft whose only faults are patterns or lengths, so a field cleared or not yet
// picked holds this rather than going missing; no answer may carry it.
export const CLEARED = "";

/** A field the draft holds is picked unless it was cleared. */
export const isPicked = (value: string | undefined): value is string =>
  value !== undefined && value !== CLEARED;

const oneOf = (ids: readonly string[]) =>
  type("string").matching(new RegExp(`^(${ids.join("|")})$`));
const PairingId = oneOf(pairings.map(({ id }) => id));
const PaletteId = oneOf(palettes.map(({ id }) => id));
const QuickDesignId = oneOf(quickDesigns.map(({ id }) => id));
const StepName = oneOf(PATHS.guided.steps.map(([step]) => step));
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
  const needs = fieldsOf(output.path);
  const admitted = new Set<string>(["path", "details", ...needs]);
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
