import { expect, test } from "bun:test";
import { type } from "arktype";
import { validateInput, validateOutput } from "@corbits-builder/plugin";
import {
  fromTokenFile,
  TokenSets,
} from "@corbits-builder/schemas/theme-tokens";
import screen from "./definition.ts";
import {
  composeSet,
  cornersAt,
  pairingById,
  paletteById,
} from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";
import { VALUE } from "./schema.ts";

const NAME = "designer design-application";
const SAMPLE = VALUE.sample;
const PAGE =
  "<!doctype html><html><head></head><body><h1>Walks</h1></body></html>";
const SLIDERS = {
  values: {
    "friendly-authority": 3,
    "playful-serious": 2,
    "young-mature": 2,
    "mass-elite": 2,
  },
  notes: "Calm",
} as const;
const OVERRIDES = { also: [], comments: { comments: [], writing: null } };
const GUIDED = {
  path: "guided",
  sliders: SLIDERS,
  overrides: OVERRIDES,
  palette: "night",
  pairing: "editorial",
} as const;
const INSPIRED = {
  path: "inspiration",
  ideas: "Warm, see a.com",
  palette: "linen",
  pairing: "technical",
} as const;

const open = (project: Record<string, unknown>) =>
  validateInput(NAME, screen, {}, undefined, project);

function writesOf(output: unknown) {
  const answered = validateOutput(NAME, screen, output);
  if (!answered.ok) throw new Error(answered.text);
  const saved: Record<string, unknown> = {};
  for (const [name, write] of Object.entries(screen.writes ?? {}))
    saved[name] = write(answered.output);
  return saved;
}

function setsOf(saved: unknown) {
  const sets = TokenSets(saved);
  if (sets instanceof type.errors) throw new Error(sets.summary);
  return sets;
}

test.each([
  ["unsaved", undefined],
  ["cleared", null],
])("a %s sample page refuses the screen on the sample", (_case, saved) => {
  const opened = open({ [SAMPLE]: saved });
  if (opened.ok) throw new Error("The screen opened");
  expect(opened.refusal.wrong.map(({ field }) => field)).toEqual([SAMPLE]);
});

test("a plan holds the screen before any sample page, drawing none", () => {
  expect(open({})).toEqual({ ok: true, input: {}, prepared: { sample: null } });
});

test("a saved sample page opens the screen on it", () => {
  expect(open({ [SAMPLE]: PAGE })).toEqual({
    ok: true,
    input: {},
    prepared: { sample: PAGE },
  });
});

test.each([
  ["naming no quick design", { path: "quick", design: "no-such-design" }],
  ["with no design picked", { path: "quick", design: "" }],
  ["quick with no design", { path: "quick" }],
  ["quick with ideas", { path: "quick", design: "corner-bakery", ideas: "x" }],
  [
    "quick with a palette",
    { path: "quick", design: "corner-bakery", palette: "sage" },
  ],
  ["with empty ideas", { ...INSPIRED, ideas: "" }],
  ["with no ideas", { ...INSPIRED, ideas: undefined }],
  ["inspiration with no palette", { ...INSPIRED, palette: undefined }],
  ["inspiration with no pairing", { ...INSPIRED, pairing: undefined }],
  ["inspiration with a design", { ...INSPIRED, design: "corner-bakery" }],
  ["inspiration with sliders", { ...INSPIRED, sliders: SLIDERS }],
  ["guided alone", { path: "guided" }],
  ["guided with no pairing", { ...GUIDED, pairing: undefined }],
  ["guided naming no palette", { ...GUIDED, palette: "no-such-palette" }],
  ["guided with a design", { ...GUIDED, design: "corner-bakery" }],
  ["guided with ideas", { ...GUIDED, ideas: "x" }],
  ["guided with its step", { ...GUIDED, step: "typography" }],
])("an answer %s is refused", (_case, output) => {
  expect(validateOutput(NAME, screen, output).ok).toBe(false);
});

test("an inspiration answer saves its own set as custom, its corners at the friendly slider's start", () => {
  const saved = writesOf(INSPIRED);
  expect(saved[VALUE.theme]).toBe("custom");
  const sets = setsOf(saved[VALUE.tokens]);
  expect(Object.keys(sets)).toEqual(["custom"]);
  expect(fromTokenFile(sets["custom"])).toEqual(
    fromTokenFile(
      composeSet(paletteById("linen"), pairingById("technical"), cornersAt(1)),
    ),
  );
  expect(saved[VALUE.sliders]).toBeNull();
  expect(saved[VALUE.overrides]).toBeNull();
});

test.each(quickDesigns)(
  "taking $id saves its id as the theme, its token file as the one set and clears the sliders",
  (design) => {
    const saved = writesOf({ path: "quick", design: design.id });
    expect(saved[VALUE.theme]).toBe(design.id);
    const sets = setsOf(saved[VALUE.tokens]);
    expect(Object.keys(sets)).toEqual([design.id]);
    expect(fromTokenFile(sets[design.id])).toEqual(design.look);
    expect(saved[VALUE.sliders]).toBeNull();
    expect(saved[VALUE.overrides]).toBeNull();
  },
);

test("a guided answer saves its own set as custom, with the sliders and scorecard beside it", () => {
  const saved = writesOf(GUIDED);
  expect(saved[VALUE.theme]).toBe("custom");
  const sets = setsOf(saved[VALUE.tokens]);
  expect(Object.keys(sets)).toEqual(["custom"]);
  expect(fromTokenFile(sets["custom"])).toEqual(
    fromTokenFile(
      composeSet(paletteById("night"), pairingById("editorial"), cornersAt(3)),
    ),
  );
  expect(saved[VALUE.sliders]).toEqual(SLIDERS);
  expect(saved[VALUE.overrides]).toEqual(OVERRIDES);
});
