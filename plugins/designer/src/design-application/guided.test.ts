import { expect, test } from "bun:test";
import { startingValue } from "../aesthetic/schema.ts";
import { AXES } from "../aesthetic/traits.ts";
import {
  backFrom,
  canContinue,
  finishedAnswer,
  GUIDED_START,
  nextStep,
  pathChange,
  sendOn,
  type Draft,
} from "./guided.ts";

const MOVED = {
  "friendly-authority": 4,
  "playful-serious": 4,
  "young-mature": 1,
  "mass-elite": 4,
} as const;
const COMMENTED = {
  also: [],
  comments: {
    comments: [
      {
        id: "1",
        target: "friendly-authority",
        label: "Rounded corners",
        at: { x: 0.5, y: 0.5 },
        text: "Softer still",
      },
    ],
    writing: null,
  },
};
const ON_TYPOGRAPHY: Draft = {
  ...GUIDED_START,
  step: "typography",
  sliders: { values: MOVED, notes: "" },
  overrides: COMMENTED,
  palette: "sage",
  pairing: "clean",
};
const WORDS = "Warm, never twee";

test.each([
  ["guided", "sliders", "", "scorecard"],
  ["guided", "scorecard", "sliders", "color"],
  ["guided", "color", "scorecard", "typography"],
  ["guided", "typography", "color", undefined],
  ["inspiration", "color", "", "typography"],
  ["inspiration", "typography", "color", undefined],
  ["inspiration", "sliders", "", undefined],
] as const)(
  "%s %s goes back to %p and on to %p",
  (path, step, before, after) => {
    const draft: Draft = { path, step };
    expect(backFrom(draft)).toEqual({ step: before });
    expect(nextStep(draft)).toBe(after);
  },
);

test("an inspiration draft finishes with the person's ideas and both picks", () => {
  const draft: Draft = {
    path: "inspiration",
    design: "",
    ideas: WORDS,
    step: "typography",
    palette: "plum",
    pairing: "rounded",
  };
  expect(sendOn(draft, "")).toEqual({
    answer: {
      path: "inspiration",
      ideas: WORDS,
      palette: "plum",
      pairing: "rounded",
    },
  });
});

test.each<[string, Draft, boolean]>([
  ["the designs", { path: "guided" }, false],
  ["the designs, back from a step", { ...GUIDED_START, step: "" }, false],
  ["sliders", GUIDED_START, true],
  ["scorecard", { ...GUIDED_START, step: "scorecard" }, true],
  ["color, nothing picked", { ...GUIDED_START, step: "color" }, false],
  [
    "color, pick cleared",
    { ...GUIDED_START, step: "color", palette: "" },
    false,
  ],
  ["color, picked", { ...GUIDED_START, step: "color", palette: "sage" }, true],
  [
    "typography, a palette only",
    { ...GUIDED_START, step: "typography", palette: "sage" },
    false,
  ],
  ["typography, picked", ON_TYPOGRAPHY, true],
])("on %s, the draft continues: %p", (_case, draft, expected) => {
  expect(canContinue(draft)).toBe(expected);
});

test.each<[string, Draft, string, ReturnType<typeof sendOn>]>([
  [
    "the sliders, typed",
    GUIDED_START,
    ` ${WORDS} `,
    {
      draft: {
        step: "scorecard",
        sliders: { values: startingValue(AXES), notes: WORDS },
      },
    },
  ],
  ["the sliders", GUIDED_START, "", { draft: { step: "scorecard" } }],
  [
    "the scorecard",
    { ...GUIDED_START, step: "scorecard" },
    "",
    { draft: { step: "color" } },
  ],
  [
    "the scorecard, typed",
    { ...GUIDED_START, step: "scorecard" },
    WORDS,
    undefined,
  ],
  ["color, nothing picked", { ...GUIDED_START, step: "color" }, "", undefined],
  [
    "color, picked and typed",
    { ...GUIDED_START, step: "color", palette: "sage" },
    WORDS,
    { draft: { step: "typography", details: WORDS } },
  ],
  [
    "typography, picked",
    ON_TYPOGRAPHY,
    "",
    {
      answer: {
        path: "guided",
        sliders: { values: MOVED },
        overrides: COMMENTED,
        palette: "sage",
        pairing: "clean",
      },
    },
  ],
  [
    "typography, typed after color's details",
    { ...ON_TYPOGRAPHY, details: WORDS },
    "Serif",
    {
      answer: {
        path: "guided",
        sliders: { values: MOVED },
        overrides: COMMENTED,
        palette: "sage",
        pairing: "clean",
        details: `${WORDS}\nSerif`,
      },
    },
  ],
])("Send on %s does what it should", (_case, draft, words, sent) => {
  expect(sendOn(draft, words)).toEqual(sent);
});

test.each(["palette", "pairing", "sliders", "overrides"] as const)(
  "a guided draft with no %s makes no answer",
  (missing) => {
    const draft: Draft = { ...ON_TYPOGRAPHY };
    delete draft[missing];
    expect(finishedAnswer(draft)).toBeUndefined();
  },
);

test.each<[string, Draft]>([
  ["guided, ideas left from inspiration", { ...ON_TYPOGRAPHY, ideas: WORDS }],
  [
    "inspiration, sliders left from guided",
    { ...ON_TYPOGRAPHY, path: "inspiration", ideas: WORDS },
  ],
])("a %s draft still finishes", (_case, draft) => {
  expect(finishedAnswer(draft)).toBeDefined();
});

test("choosing guided clears inspiration's ideas", () => {
  const draft: Draft = { path: "inspiration", ideas: WORDS, step: "" };
  expect({ ...draft, ...pathChange("guided") }.ideas).toBe("");
});
