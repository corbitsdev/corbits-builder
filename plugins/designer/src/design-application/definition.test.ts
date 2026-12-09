import { expect, test } from "bun:test";
import { validateInput, validateOutput } from "@corbits-builder/plugin";
import screen from "./definition.ts";
import { VALUE } from "./schema.ts";

const NAME = "designer design-application";
const SAMPLE = VALUE.sample;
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

test.each([
  ["unsaved", undefined],
  ["cleared", null],
])("a %s sample page refuses the screen on the sample", (_case, saved) => {
  const opened = open({ [SAMPLE]: saved });
  if (opened.ok) throw new Error("The screen opened");
  expect(opened.refusal.wrong.map(({ field }) => field)).toEqual([SAMPLE]);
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

function writesOf(output: unknown) {
  const answered = validateOutput(NAME, screen, output);
  if (!answered.ok) throw new Error(answered.text);
  const saved: Record<string, unknown> = {};
  for (const [name, write] of Object.entries(screen.writes ?? {}))
    saved[name] = write(answered.output);
  return saved;
}

const QUICK = { path: "quick", design: "corner-bakery" } as const;
const { path, palette, pairing } = INSPIRED;

// Ideas are not saved, so a reopened inspiration choice holds only its picks.
test.each([
  ["quick", QUICK, QUICK],
  ["inspiration", INSPIRED, { path, palette, pairing }],
  ["guided", GUIDED, GUIDED],
] as const)(
  "a reopened screen starts on the saved %s choice",
  (_case, answer, saved) => {
    const opened = open({ [SAMPLE]: "<h1>Walks</h1>", ...writesOf(answer) });
    if (!opened.ok) throw new Error("The screen did not open");
    expect(opened.prepared).toMatchObject({ saved });
  },
);
