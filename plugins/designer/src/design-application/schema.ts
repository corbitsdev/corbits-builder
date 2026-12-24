import { type } from "arktype";
import {
  CardOverrides,
  DesignOverrides,
  DesignSliders,
  InspirationInputCards,
} from "../aesthetic/schema.ts";
import { SLIDER_CARD_KEYS } from "../aesthetic/traits.ts";
import { MAX_WORDS_LENGTH, Words } from "../decide-layout/schema.ts";
import { MADE, MadePalettes } from "./made-palettes.ts";
import { pairings } from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

// These names match the project values the manifest declares.
export const VALUE = {
  overrides: "design.overrides",
  palettes: "design.palettes",
  sliders: "design.sliders",
  theme: "design.theme",
  tokens: "design.tokens",
} as const;

// An answer carries exactly these fields, any details and the palettes it chose from. The draft's step and notes never reach
// an answer.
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
  "guided-feedback": { before: ["sliders", "overrides"], steps: [] },
} as const;
export type Path = keyof typeof PATHS;
export type StepFill = (typeof PATHS)[Path]["steps"][number];
export type Step = StepFill[0];

// The host keeps a draft only when its faults are patterns or lengths. So a cleared field holds
// this value and does not go missing. No answer may carry it.
export const CLEARED = "";

const PairingId = oneOf(pairings.map(({ id }) => id));
// Every quick design has a palette under its own id.
const DesignId = oneOf([...quickDesigns.map(({ id }) => id), `${MADE}.+`]);
const StepName = oneOf(PATHS.guided.steps.map(([step]) => step));
export { MAX_WORDS_LENGTH };

// Saved screens can hold the four stops without the values field. The wrap comes before the check,
// so a wrong stop gives one error. A union gives an error for each shape.
const SlidersInput = type("object")
  .pipe((sliders) => ("values" in sliders ? sliders : { values: sliders }))
  .to(DesignSliders);

// The screen draws its own sample of each look; the coordinator may pass inspiration cards from
// what the person already shared, said or objected to in the conversation.
export const Input = type({
  "+": "reject",
  "inspiration?": InspirationInputCards,
  "palettes?": MadePalettes,
  "step?": "'scorecard'",
  "sliders?": SlidersInput,
  "cardOverrides?": CardOverrides.narrow(
    (cards, ctx) =>
      Object.keys(cards).every((key) => SLIDER_CARD_KEYS.includes(key)) ||
      ctx.reject({ expected: `keyed by ${SLIDER_CARD_KEYS.join(", ")}` }),
  ),
});

// Flat, so the host reads a draft back field by field. A union's draft would not read back.
export const Output = type({
  "+": "reject",
  path: "'quick' | 'inspiration' | 'guided' | 'guided-feedback'",
  "design?": DesignId,
  "details?": Words,
  "ideas?": Words,
  "step?": StepName,
  "notes?": { "color?": Words, "typography?": Words },
  "sliders?": DesignSliders,
  "overrides?": DesignOverrides,
  "palettes?": MadePalettes,
  "palette?": DesignId,
  "pairing?": PairingId,
}).narrow((output, ctx) => {
  const all = fieldsOf(output.path);
  const required =
    output.path === "inspiration" ? PATHS.inspiration.before : all;
  const admitted = new Set<string>(["path", "details", "palettes", ...all]);
  const fits =
    required.every((field) => output[field] !== undefined) &&
    Object.entries(output).every(
      ([field, value]) => value === undefined || admitted.has(field),
    );
  return (
    fits ||
    ctx.reject({
      path: ["path"],
      expected: `a ${output.path} answer of ${required.join(", ")}`,
    })
  );
});

function oneOf(ids: readonly string[]) {
  return type("string").matching(new RegExp(`^(${ids.join("|")})$`));
}

export function fieldsOf(path: Path) {
  const { before, steps } = PATHS[path];
  return [...before, ...steps.map(([, field]) => field)];
}

export const isPicked = (value: string | undefined): value is string =>
  value !== undefined && value !== CLEARED;
