import { expect, test } from "bun:test";
import { validateInput, validateOutput } from "@corbits-builder/plugin";
import type {
  InspirationInputCard,
  SliderValues,
} from "../aesthetic/schema.ts";
import screen from "./definition.ts";
import { NO_OVERRIDES } from "./guided.ts";
import { VALUE } from "./schema.ts";

const NAME = "designer design-application";
const SLIDER_VALUES: SliderValues = {
  "friendly-authority": 3,
  "playful-serious": 2,
  "young-mature": 2,
  "mass-elite": 2,
};
const GUIDED = {
  path: "guided",
  sliders: { values: SLIDER_VALUES, notes: "Calm" },
  overrides: NO_OVERRIDES,
  palette: "console",
  pairing: "editorial",
};
const INSPIRED = {
  path: "inspiration",
  ideas: "Warm, see a.com",
  palette: "pastel",
  pairing: "console",
};
const QUICK = { path: "quick", design: "quiet" };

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

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (typeof value !== "object" || value === null) return value;
  const reversed: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value).reverse())
    reversed[key] = reverseKeys(child);
  return reversed;
}

test("refuses invalid outputs across quick, inspiration, and guided paths", () => {
  for (const bad of [
    { path: "quick", design: "no-such-design" },
    { ...INSPIRED, ideas: "" },
    { ...GUIDED, palette: "no-such-palette" },
    { ...GUIDED, step: "typography" },
  ])
    expect(validateOutput(NAME, screen, bad).ok).toBe(false);
});

test("reopened screen restores saved quick, inspiration, and guided choices", () => {
  const cases: readonly [unknown, object][] = [
    [QUICK, QUICK],
    [INSPIRED, { path: "inspiration", palette: "pastel", pairing: "console" }],
    [GUIDED, GUIDED],
  ];
  for (const [answer, saved] of cases) {
    const opened = open(writesOf(answer));
    if (!opened.ok) throw new Error("The screen did not open");
    expect(opened.prepared).toMatchObject({ saved });
  }
});

test("reopened custom choice restores palette and pairing after JSONB key reordering", () => {
  const saved = writesOf(GUIDED);
  const opened = open({
    ...saved,
    [VALUE.tokens]: reverseKeys(saved[VALUE.tokens]),
  });
  if (!opened.ok) throw new Error("The screen did not open");
  expect(opened.prepared).toMatchObject({ saved: GUIDED });
});

test("prepare forwards optional coordinator inspiration cards with material names", () => {
  const inspiration: InspirationInputCard[] = [
    {
      id: "mood",
      source: "inspiration",
      title: "Warm paper tones",
      from: "From your moodboard",
      materialNames: ["moodboard.png"],
    },
    {
      id: "handmade",
      source: "said",
      title: "Hand-drawn touches",
      from: "You said",
      quote: "It should feel handmade.",
    },
  ];
  const opened = validateInput(NAME, screen, { inspiration }, undefined, {});
  if (!opened.ok) throw new Error("The screen did not open");
  expect(opened.prepared).toEqual({ saved: null, inspiration });
});
