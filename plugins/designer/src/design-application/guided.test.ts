import { type } from "arktype";
import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import { MAX_NOTES_LENGTH, type SliderValues } from "../aesthetic/schema.ts";
import { scorecard } from "../aesthetic/traits.ts";
import { lookAnswers } from "../look-answers.ts";
import definition, { text } from "./definition.ts";
import {
  backFrom,
  GUIDED_START,
  NO_OVERRIDES,
  overridesOf,
  pathChange,
  sendOn,
  type Draft,
} from "./guided.ts";
import { scorecardLook } from "./looks.ts";
import { Input, Output, VALUE } from "./schema.ts";
import { stepBoxOf } from "./step-box.ts";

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
const CORNERS = "friendly-authority/corners";
const TONE = "friendly-authority/tone";
const BUTTONS = "mass-elite/buttons";
function advance(draft: Draft, words = ""): Draft {
  const sent = sendOn(draft, words);
  if (sent === undefined || !("draft" in sent)) throw new Error("Not sent");
  return { ...draft, ...sent.draft };
}

function answered(draft: Draft, words = "") {
  const sent = sendOn(draft, words);
  if (sent === undefined || !("answer" in sent)) throw new Error("No answer");
  return sent.answer;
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
  const onColor: Draft = {
    ...GUIDED_START,
    step: "color",
    sliders: { values: MOVED, notes: "s".repeat(MAX_NOTES_LENGTH) },
    overrides: COMMENTED,
    palette: "glass",
    pairing: "console",
  };
  const onTypography = advance(onColor, "a".repeat(3000));
  const capped = answered(onTypography, "b".repeat(3000));
  expect(Output(capped)).not.toBeInstanceOf(type.errors);
  expect(capped.sliders?.notes?.length).toBe(MAX_NOTES_LENGTH);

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

test("scorecard feedback carries the open comment and typed words, and saves the sliders as unfinished", () => {
  const blank: Draft = {
    ...ON_TYPOGRAPHY,
    step: "scorecard",
    overrides: NO_OVERRIDES,
  };
  expect(sendOn(blank, "")).toBeUndefined();
  expect(stepBoxOf("scorecard", blank).label).toBeNull();

  const pin = { id: "2", target: CORNERS, label: "C", at: { x: 0, y: 1 } };
  const draft: Draft = {
    ...blank,
    overrides: {
      ...NO_OVERRIDES,
      comments: {
        comments: [],
        writing: { kind: "new", pin, words: "  Soft  " },
      },
    },
  };
  expect(stepBoxOf("scorecard", draft).label).toBe(text.steps.scorecard.send);

  const answer = answered(draft, WORDS);
  expect(answer).toMatchObject({
    path: "guided-feedback",
    details: WORDS,
    sliders: { values: MOVED },
    overrides: { comments: { comments: [{ text: "Soft" }], writing: null } },
  });
  const { writes, settles } = definition;
  expect(settles?.(answer)).toBe(false);
  for (const key of [VALUE.theme, VALUE.tokens])
    expect(writes?.[key]?.(answer)).toBeUndefined();
  expect(writes?.[VALUE.overrides]?.(answer)).toEqual(answer.overrides);

  // The set in use is not the one these sliders shape, so its designer never reads them.
  const sliders = writes?.[VALUE.sliders]?.(answer);
  expect(sliders).toEqual({ values: MOVED, unfinished: true });
  expect(lookAnswers(sliders, answer.overrides)).toBeUndefined();
  const { saved } = definition.prepare?.(Input.assert({ step: "scorecard" }), {
    [VALUE.sliders]: sliders,
  }) ?? { saved: null };
  expect(saved?.sliders?.values).toEqual(MOVED);
  const finished = answered({ ...ON_TYPOGRAPHY, sliders: saved?.sliders });
  expect(writes?.[VALUE.sliders]?.(finished)).toEqual({ values: MOVED });
});

test("card overrides reopen the scorecard merged with the saved ones, without the sent comments", () => {
  const inspiration = [{ id: "1", source: "said", title: "C", quote: "Q" }];
  const input = Input.assert({
    cardOverrides: {
      [CORNERS]: { not: "No sharp" },
      [TONE]: { not: "No jokes" },
    },
  });
  const saved = definition.prepare?.(input, {
    [VALUE.theme]: "quiet",
    [VALUE.sliders]: null,
    [VALUE.overrides]: {
      ...COMMENTED,
      inspiration,
      cardOverrides: { [TONE]: { title: "Dry" } },
    },
  }).saved;
  expect(saved).toMatchObject({
    step: "scorecard",
    overrides: { inspiration, comments: NO_OVERRIDES.comments },
  });

  const [group] = scorecard(MOVED, saved?.overrides?.cardOverrides);
  const cards = new Map(group?.cards.map((card) => [card.key, card]));
  expect(cards.get(CORNERS)).toMatchObject({
    title: "Sharp corners",
    not: "No sharp",
  });
  expect(cards.get(TONE)).toMatchObject({ title: "Dry", not: "No jokes" });
  expect(lookAnswers({ values: MOVED }, saved?.overrides)).toContain(
    "Sharp corners (No sharp)",
  );
});

test("a card's tokens draw the pictures, outlast a moved slider, reach the saved set and reset alone", () => {
  const input = Input.assert({
    cardOverrides: {
      [CORNERS]: {
        title: "Nearly square corners",
        values: { "radius.md": "2px" },
      },
      [BUTTONS]: {
        title: "Pill buttons",
        values: { "radius.control": "20px" },
      },
    },
  });
  const saved = definition.prepare?.(input, {}).saved;
  if (saved === null || saved === undefined) throw new Error("Not prepared");
  const moved: Draft = { ...saved, sliders: { values: MOVED } };
  const asked = { radius: "2px", "radius-control": "20px" };
  expect(scorecardLook(saved)?.light).toMatchObject(asked);
  expect(scorecardLook(moved)?.light).toMatchObject(asked);

  const answer = answered({
    ...moved,
    step: "typography",
    palette: "glass",
    pairing: "console",
  });
  const project = {
    [VALUE.theme]: definition.writes?.[VALUE.theme]?.(answer),
    [VALUE.tokens]: definition.writes?.[VALUE.tokens]?.(answer),
    [VALUE.sliders]: definition.writes?.[VALUE.sliders]?.(answer),
    [VALUE.overrides]: definition.writes?.[VALUE.overrides]?.(answer),
  };
  const read = readTokenSet({
    sets: project[VALUE.tokens],
    use: project[VALUE.theme],
  });
  expect("look" in read && read.look.light).toMatchObject(asked);
  expect(definition.prepare?.(Input.assert({}), project).saved).toMatchObject({
    palette: "glass",
    pairing: "console",
  });

  const { [BUTTONS]: _reset, ...cardOverrides } =
    saved.overrides?.cardOverrides ?? {};
  const reset = { ...moved, overrides: { ...NO_OVERRIDES, cardOverrides } };
  expect(scorecardLook(reset)?.light).toMatchObject({
    radius: "2px",
    "radius-control": "2px",
  });
});

test("any size CSS can hold is taken, and a token it cannot hold is named", () => {
  const cards = (values: unknown) =>
    Input({ cardOverrides: { [CORNERS]: { values } } });
  for (const size of ["6.4px", "0.4rem", "28px"])
    expect(cards({ "radius.md": size })).not.toBeInstanceOf(type.errors);
  for (const [name, css] of [
    ["radius.md", "8pt"],
    ["font.body", "Lora, serif"],
  ] as const) {
    const refused = cards({ [name]: css });
    if (!(refused instanceof type.errors)) throw new Error("Not refused");
    expect(refused.summary).toContain(name);
  }
});

test("card overrides refuse unknown cards and fields", () => {
  for (const cardOverrides of [
    { corners: { title: "x" } },
    { [CORNERS]: { stop: 2 } },
  ])
    expect(Input({ cardOverrides })).toBeInstanceOf(type.errors);
});

test("guided-feedback sliders reopen the scorecard unchanged", () => {
  const sliders = { values: MOVED, notes: WORDS };
  const answer = answered(
    { ...ON_TYPOGRAPHY, step: "scorecard", sliders },
    WORDS,
  );
  const input = Input.assert({ step: "scorecard", sliders: answer.sliders });
  expect(definition.prepare?.(input, {}).saved?.sliders).toEqual(sliders);
});

test("flat and wrapped sliders read the same and name the one wrong field", () => {
  const read = (sliders: unknown) => {
    const checked = validateInput("look", definition, { sliders }, {});
    if (checked.ok) return checked.input.sliders;
    return checked.refusal.wrong.map(({ problem }) => problem);
  };
  const { "mass-elite": _omitted, ...missing } = MOVED;
  const stops = "must be 1, 2, 3 or 4";
  const cases = [
    [MOVED, { values: MOVED }],
    [{ ...MOVED, "mass-elite": 5 }, [`values.mass-elite ${stops} (was 5)`]],
    [{ ...MOVED, "mass-elite": "4" }, [`values.mass-elite ${stops} (was "4")`]],
    [missing, [`values.mass-elite ${stops} (was missing)`]],
  ];
  for (const [values, expected] of cases) {
    expect(read(values)).toEqual(expected);
    expect(read({ values })).toEqual(expected);
  }
  expect(read("warm")).toEqual(["must be an object (was a string)"]);
  expect(read({ values: MOVED, extra: 1 })).toEqual(["extra must be removed"]);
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
  const { overrides } = answered({
    ...ON_TYPOGRAPHY,
    overrides: { ...NO_OVERRIDES, inspiration: [card] },
  });
  expect(overrides?.inspiration).toEqual(seeded.inspiration);
});

test("Builder is told what the person sees, what its call changed, and when nothing did", () => {
  const opened = (cardOverrides: unknown, project = {}) =>
    definition.sees?.opened(Input.assert({ cardOverrides }), project) ?? "";
  const pill = {
    title: "Pill buttons",
    not: "Not square",
    values: { "radius.control": "20px" },
  };
  const [group] = scorecard({ ...MOVED, "friendly-authority": 4 });
  expect(group?.position).toBe(4);
  const square = {
    [VALUE.sliders]: { values: { ...MOVED, "friendly-authority": 4 } },
  };
  const changed = opened({ [BUTTONS]: pill }, square);
  expect(changed).toContain(
    `radius.control from 0px to 20px, drawn on playful-serious/empty-states, ${BUTTONS}\n`,
  );
  expect(changed).toContain(`${BUTTONS}: Pill buttons. Not square.`);

  const same = opened(
    { [BUTTONS]: pill },
    {
      ...square,
      [VALUE.overrides]: {
        ...NO_OVERRIDES,
        cardOverrides: { [BUTTONS]: pill },
      },
    },
  );
  expect(same).toContain("changed no design value");
  expect(opened({ [BUTTONS]: { title: "Green buttons" } })).toContain(
    `${BUTTONS} shows only the words "Green buttons"`,
  );
});
