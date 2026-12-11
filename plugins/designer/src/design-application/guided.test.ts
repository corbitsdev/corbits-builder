import { type } from "arktype";
import { expect, test } from "bun:test";
import { MAX_NOTES_LENGTH, type SliderValues } from "../aesthetic/schema.ts";
import {
  backFrom,
  GUIDED_START,
  overridesOf,
  pathChange,
  sendOn,
  type Draft,
} from "./guided.ts";
import { Output } from "./schema.ts";

const MOVED: SliderValues = {
  "friendly-authority": 4,
  "playful-serious": 4,
  "young-mature": 1,
  "mass-elite": 4,
};
const COMMENTED = {
  inspiration: [],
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
  palette: "glass",
  pairing: "console",
};
const WORDS = "Warm, never twee";

function advance(draft: Draft, words = ""): Draft {
  const sent = sendOn(draft, words);
  if (sent === undefined || !("draft" in sent)) throw new Error("Not sent");
  return { ...draft, ...sent.draft };
}

test("sendOn refuses empty step or missing palette", () => {
  const { palette: _omitted, ...noPalette } = ON_TYPOGRAPHY;
  expect(sendOn({ ...GUIDED_START, step: "" }, "")).toBeUndefined();
  expect(sendOn({ ...GUIDED_START, step: "color" }, "")).toBeUndefined();
  expect(
    sendOn({ ...GUIDED_START, step: "color", palette: "" }, ""),
  ).toBeUndefined();
  expect(sendOn(noPalette, "")).toBeUndefined();
});

test("Back preserves sliders and replaces retyped notes once before later notes", () => {
  let draft = advance({ ...ON_TYPOGRAPHY, step: "color" }, WORDS);
  draft = { ...draft, ...backFrom(draft) };
  draft = advance(draft, WORDS);
  expect(sendOn(draft, "Serif")).toEqual({
    answer: {
      path: "guided",
      sliders: { values: MOVED },
      overrides: COMMENTED,
      palette: "glass",
      pairing: "console",
      details: `${WORDS}\nSerif`,
    },
  });
});

test("long notes stay valid and path switches clear stale state", () => {
  const onSliders: Draft = {
    ...GUIDED_START,
    sliders: { values: MOVED },
    overrides: COMMENTED,
    palette: "glass",
    pairing: "console",
  };
  const onTypography = advance(
    advance(
      advance(onSliders, "s".repeat(MAX_NOTES_LENGTH + 500)),
      "o".repeat(MAX_NOTES_LENGTH + 500),
    ),
    "a".repeat(3000),
  );
  const capped = sendOn(onTypography, "b".repeat(3000));
  if (capped === undefined || !("answer" in capped))
    throw new Error("No answer");
  expect(Output(capped.answer)).not.toBeInstanceOf(type.errors);
  expect(capped.answer.sliders?.notes?.length).toBe(MAX_NOTES_LENGTH);
  expect(capped.answer.overrides?.notes?.length).toBe(MAX_NOTES_LENGTH);

  const inspired: Draft = {
    ...ON_TYPOGRAPHY,
    notes: { color: WORDS },
    ...pathChange("inspiration"),
    ideas: "Bright",
  };
  expect(sendOn(inspired, "")).toEqual({
    answer: {
      path: "inspiration",
      ideas: "Bright",
      palette: "glass",
      pairing: "console",
    },
  });
  expect(
    { path: "inspiration", ideas: WORDS, step: "", ...pathChange("guided") }
      .ideas,
  ).toBe("");
});

test("open scorecard comment is saved on advance and reaches the finished answer", () => {
  const openPin = {
    id: "2",
    target: "friendly-authority",
    label: "Rounded corners",
    at: { x: 0.25, y: 0.75 },
  };
  const onScorecard: Draft = {
    ...ON_TYPOGRAPHY,
    step: "scorecard",
    overrides: {
      inspiration: [],
      comments: {
        comments: [],
        writing: { kind: "new", pin: openPin, words: "  Softer corners  " },
      },
    },
  };
  const finished = sendOn(advance(advance(onScorecard)), "");
  if (finished === undefined || !("answer" in finished))
    throw new Error("No answer");
  expect(finished.answer.overrides?.comments).toEqual({
    comments: [{ ...openPin, text: "Softer corners" }],
    writing: null,
  });
});

test("base64 inspiration images stay out of overrides and finished answers", () => {
  const card = {
    id: "mood",
    source: "inspiration" as const,
    title: "Warm paper",
    from: "moodboard.png",
    materialNames: ["moodboard.png"],
    images: [`data:image/png;base64,${"A".repeat(1_258_291)}`],
  };
  const seeded = overridesOf([card]);
  expect(seeded.inspiration).toEqual([
    {
      id: "mood",
      source: "inspiration",
      title: "Warm paper",
      from: "moodboard.png",
      materialNames: ["moodboard.png"],
    },
  ]);
  const finished = sendOn(
    {
      ...ON_TYPOGRAPHY,
      overrides: {
        inspiration: [card],
        comments: { comments: [], writing: null },
      },
    },
    "",
  );
  if (finished === undefined || !("answer" in finished))
    throw new Error("No answer");
  expect(finished.answer.overrides?.inspiration).toEqual(seeded.inspiration);
  expect(JSON.stringify(finished.answer.overrides).length).toBeLessThan(1024);
});
