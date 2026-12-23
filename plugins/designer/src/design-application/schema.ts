import { type } from "arktype";
import { ThemeTokenFile } from "@corbits-builder/schemas/theme-tokens";
import {
  CardOverrides,
  DesignOverrides,
  DesignSliders,
  InspirationInputCards,
} from "../aesthetic/schema.ts";
import { SLIDER_CARD_KEYS } from "../aesthetic/traits.ts";
import { MAX_WORDS_LENGTH, Words } from "../decide-layout/schema.ts";
import { valuesOn } from "./card-values.ts";
import { composeTree, pairings, palettes } from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

// These names match the project values the manifest declares.
export const VALUE = {
  overrides: "design.overrides",
  sliders: "design.sliders",
  theme: "design.theme",
  tokens: "design.tokens",
} as const;

// An answer carries exactly these fields and any details. The draft's step and notes never reach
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
    before: ["sliders"],
    steps: [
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
const PaletteId = oneOf(palettes.map(({ id }) => id));
const QuickDesignId = oneOf(quickDesigns.map(({ id }) => id));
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
  "step?": "'scorecard'",
  "sliders?": SlidersInput,
  "cardOverrides?": CardOverrides.narrow(
    (cards, ctx) =>
      Object.keys(cards).every((key) => SLIDER_CARD_KEYS.includes(key)) ||
      ctx.reject({ expected: `keyed by ${SLIDER_CARD_KEYS.join(", ")}` }),
  ).narrow((cards, ctx) => {
    if (Object.values(cards).some(({ stop }) => stop !== undefined))
      return ctx.reject({
        problem: "stop is Builder's to keep, so leave it out",
      });
    return true;
  }),
});

// Flat, so the host reads a draft back field by field. A union's draft would not read back.
export const Output = type({
  "+": "reject",
  path: "'quick' | 'inspiration' | 'guided' | 'guided-feedback'",
  "design?": QuickDesignId,
  "details?": Words,
  "ideas?": Words,
  "step?": StepName,
  "notes?": { "color?": Words, "typography?": Words },
  "sliders?": DesignSliders,
  "overrides?": DesignOverrides,
  "palette?": PaletteId,
  "pairing?": PairingId,
}).narrow((output, ctx) => {
  const all = fieldsOf(output.path);
  const required =
    output.path === "inspiration" ? PATHS.inspiration.before : all;
  const admitted = new Set<string>(["path", "details", ...all]);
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

/**
 * What a design value cannot hold. The palette and pairing come later, so the tokens have to read
 * with every one, which is too slow for Input: the open page reads that again at each key press.
 */
export function valueFault(cards: CardOverrides): string | undefined {
  const names = Object.keys(valuesOn(cards));
  const unknown = new Set(names);
  for (const palette of palettes)
    for (const pairing of pairings) {
      const placed = composeTree(palette, pairing, undefined, cards);
      if (placed.wrong.length > 0)
        return `${placed.wrong.join(", ")} cannot hold that value. Write it as the scorecard's list of design values does`;
      const file = ThemeTokenFile(placed.tree);
      // Without the value at fault, which for a bad token is the whole file.
      if (file instanceof type.errors)
        return file
          .map(({ path, expected }) =>
            `${path.join(".")} must be ${expected}`.trim(),
          )
          .join("; ");
      for (const name of names)
        if (!placed.missing.includes(name)) unknown.delete(name);
    }
  if (unknown.size === 0) return undefined;
  return `no design value is named ${[...unknown].join(", ")}. The scorecard's list of design values has the names`;
}

function oneOf(ids: readonly string[]) {
  return type("string").matching(new RegExp(`^(${ids.join("|")})$`));
}

export function fieldsOf(path: Path) {
  const { before, steps } = PATHS[path];
  return [...before, ...steps.map(([, field]) => field)];
}

export const isPicked = (value: string | undefined): value is string =>
  value !== undefined && value !== CLEARED;
