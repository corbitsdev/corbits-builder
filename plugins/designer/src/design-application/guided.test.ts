import { type } from "arktype";
import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import { readTokenSet } from "@corbits-builder/schemas/theme-tokens";
import {
  MAX_NOTES_LENGTH,
  STOPS,
  type SliderValues,
} from "../aesthetic/schema.ts";
import { lookOf, scorecard } from "../aesthetic/traits.ts";
import { lookAnswers } from "../look-answers.ts";
import definition, { text } from "./definition.ts";
import {
  backFrom,
  changesLost,
  GUIDED_START,
  movedSliders,
  NO_OVERRIDES,
  overridesOf,
  pathChange,
  sendOn,
  type Draft,
} from "./guided.ts";
import { composeSet, pairings, palettes } from "./palettes-and-pairings.ts";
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
const TYPEFACE = "young-mature/typeface";
const CORNERS = "friendly-authority/corners";
const TONE = "friendly-authority/tone";
const STATUS = "friendly-authority/status";
const ACCENT = "playful-serious/accent";
const SIX_PX = { kind: "corners", radius: 6 } as const;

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

test("a moved slider drops the coordinator's changes to its own cards only", () => {
  const seriousMotion = "playful-serious/motion";
  const draft: Draft = {
    ...GUIDED_START,
    sliders: { values: MOVED, notes: WORDS },
    overrides: {
      ...COMMENTED,
      cardOverrides: {
        [CORNERS]: { look: SIX_PX, title: "Knife-edge corners" },
        [seriousMotion]: { title: "Still" },
      },
    },
  };
  const softer: SliderValues = { ...MOVED, "friendly-authority": 1 };
  expect(changesLost(draft, softer)).toEqual([CORNERS]);
  expect(changesLost(draft, MOVED)).toEqual([]);
  expect(changesLost(draft, { ...MOVED, "mass-elite": 1 })).toEqual([]);
  const moved = { ...draft, ...movedSliders(draft, softer) };
  expect(moved.sliders).toEqual({ values: softer, notes: WORDS });
  expect(moved.overrides).toEqual({
    ...COMMENTED,
    cardOverrides: { [seriousMotion]: { title: "Still" } },
  });
  const both = movedSliders(moved, { ...softer, "playful-serious": 1 });
  expect(both.overrides).toEqual(COMMENTED);
});

test("scorecard feedback carries the open comment and typed words, and saves the sliders with it", () => {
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
  expect(writes?.[VALUE.sliders]?.(answer)).toEqual(answer.sliders);
  expect(writes?.[VALUE.overrides]?.(answer)).toEqual(answer.overrides);
});

test("card overrides reopen the scorecard merged with the saved ones, without the sent comments", () => {
  const inspiration = [{ id: "1", source: "said", title: "C", quote: "Q" }];
  const input = Input.assert({
    cardOverrides: {
      [CORNERS]: { look: SIX_PX, title: "Soft edges", not: "Not sharp" },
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
    look: SIX_PX,
    title: "Soft edges",
    not: "Not sharp",
  });
  expect(cards.get(TONE)).toMatchObject({ title: "Dry" });
  expect(lookAnswers({ values: MOVED }, saved?.overrides)).toContain(
    "Soft edges (Not sharp)",
  );
});

test("a card's own look sets its picture and tokens to a value no preset has, and leaves its slider's other cards", () => {
  const own = {
    look: SIX_PX,
    title: "Slightly rounded corners",
    not: "Not pill shapes",
  };
  const input = Input.assert({
    step: "scorecard",
    sliders: { values: MOVED },
    cardOverrides: { [CORNERS]: own },
  });
  const saved = definition.prepare?.(input, {}).saved;
  const [before] = scorecard(MOVED);
  const [after] = scorecard(MOVED, saved?.overrides?.cardOverrides);
  expect(after?.position).toBe(4);
  expect(after?.cards[0]).toEqual({ key: CORNERS, ...own });
  expect(after?.cards.slice(1)).toEqual(before?.cards.slice(1) ?? []);

  const answer = answered({ ...ON_TYPOGRAPHY, overrides: saved?.overrides });
  const project = {
    [VALUE.theme]: definition.writes?.[VALUE.theme]?.(answer),
    [VALUE.tokens]: definition.writes?.[VALUE.tokens]?.(answer),
    [VALUE.sliders]: answer.sliders,
    [VALUE.overrides]: answer.overrides,
  };
  expect(project[VALUE.tokens]).toMatchObject({
    custom: { radius: { md: { $value: { value: 6, unit: "px" } } } },
  });
  // Reopening finds the saved pick again from the same looks.
  expect(definition.prepare?.({}, project).saved).toMatchObject({
    palette: answer.palette,
    pairing: answer.pairing,
  });
});

test("a comment on a finished look keeps every picked palette and pairing", () => {
  for (const { id: palette } of palettes)
    for (const { id: pairing } of pairings) {
      const answer = answered({ ...ON_TYPOGRAPHY, palette, pairing });
      // Sending the comment saves the moved sliders and the open comments, but no new set.
      const project = {
        [VALUE.theme]: definition.writes?.[VALUE.theme]?.(answer),
        [VALUE.tokens]: definition.writes?.[VALUE.tokens]?.(answer),
        [VALUE.sliders]: { values: { ...MOVED, "playful-serious": 1 } },
        [VALUE.overrides]: COMMENTED,
      };
      const reopened = definition.prepare?.(
        {
          step: "scorecard",
          cardOverrides: {
            [CORNERS]: { look: SIX_PX, title: "Soft", not: "Not sharp" },
          },
        },
        project,
      ).saved;
      expect(reopened).toMatchObject({ palette, pairing });
      const onColor = advance({
        ...reopened,
        step: "color",
      });
      expect(onColor).toMatchObject({ step: "typography", palette, pairing });
      expect(definition.prepare?.({}, project).saved).toMatchObject({
        palette,
        pairing,
      });
    }
});

test("the design gets the corner every card draws, at each stop and at the roundest a comment can ask for", () => {
  const [palette] = palettes;
  const [pairing] = pairings;
  if (palette === undefined || pairing === undefined)
    throw new Error("Expected a palette and a pairing");
  const roundest = { kind: "corners", radius: 20 } as const;
  for (const position of STOPS)
    for (const cards of [undefined, { [CORNERS]: { look: roundest } }]) {
      const values = { ...MOVED, "friendly-authority": position };
      const { radius } = lookOf("corners", values, cards);
      expect(composeSet(palette, pairing, values, cards)).toMatchObject({
        radius: { md: { $value: { value: radius, unit: "px" } } },
      });
    }
});

test("every tenth of a pixel a comment can ask for makes a set that saves", () => {
  for (let tenths = 0; tenths <= 200; tenths += 1) {
    const look = { kind: "corners" as const, radius: tenths / 10 };
    const answer = answered({
      ...ON_TYPOGRAPHY,
      overrides: { ...NO_OVERRIDES, cardOverrides: { [CORNERS]: { look } } },
    });
    const file = definition.writes?.[VALUE.tokens]?.(answer);
    expect(readTokenSet({ sets: file, use: "custom" })).toHaveProperty("look");
  }
});

test("the designer reads the values of a look no token carries", () => {
  const overrides = {
    ...NO_OVERRIDES,
    cardOverrides: {
      "mass-elite/vocabulary": {
        look: {
          kind: "vocabulary",
          sample: "Add your first task",
        },
        title: "Words that guide",
        not: "Not terse labels",
      },
      [ACCENT]: {
        look: { kind: "accent", tint: 12, bar: 90 },
        title: "Accent on most lines",
        not: "Not gray lists",
      },
    },
  };
  expect(lookAnswers({ values: MOVED }, overrides)).toContain(
    'Words that guide (Not terse labels) {"kind":"vocabulary","sample":"Add your first task"}',
  );
  expect(lookAnswers({ values: MOVED }, overrides)).toContain(
    'Accent on most lines (Not gray lists) {"kind":"accent","tint":12,"bar":90}',
  );
});

test("card overrides refuse unknown cards and values out of range", () => {
  for (const cardOverrides of [
    { corners: { look: SIX_PX } },
    { [CORNERS]: { look: { ...SIX_PX, radius: 21 } } },
    { [CORNERS]: { radius: 16 } },
    // Status text would fade into its own hue, or stand pale on pale.
    { [STATUS]: { look: { kind: "status", tint: 90, solid: false } } },
    { [STATUS]: { look: { kind: "status", tint: 28, solid: true } } },
    { [ACCENT]: { look: { kind: "accent", tint: 90, bar: 50 } } },
  ])
    expect(Input({ cardOverrides })).toBeInstanceOf(type.errors);
});

test("a changed card takes its own look, a title and a Not line together", () => {
  const ask = (card: object) =>
    validateInput(
      "look",
      definition,
      { cardOverrides: { [CORNERS]: card } },
      {},
    );
  const whole = {
    look: SIX_PX,
    title: "Slightly rounded",
    not: "Not pills",
  };
  expect(ask(whole).ok).toBe(true);
  const { look: _look, ...words } = whole;
  for (const card of [
    words,
    { look: SIX_PX },
    { ...whole, not: "Very rounded corners" },
    { ...whole, look: { kind: "tone", voice: "warm", heading: true } },
  ]) {
    const refused = ask(card);
    if (refused.ok) throw new Error("A card was taken in part");
    expect(refused.text).toContain(`${CORNERS} must have a corners look`);
    expect(refused.text).toContain("radius: 0 to 20");
    expect(refused.text).toContain(`${CORNERS} radius 20, 16, 10, 0`);
  }
  const several = validateInput(
    "look",
    definition,
    { cardOverrides: { [CORNERS]: words, [STATUS]: words } },
    {},
  );
  if (several.ok) throw new Error("Cards were taken in part");
  expect(several.text).toContain(`${STATUS} must have a status look`);
  expect(several.text.split("Allowed looks")).toHaveLength(2);
});

test("a color ask cannot reword a card whose picture stays the same", () => {
  const buttons = "mass-elite/buttons";
  const own = {
    look: { kind: "buttons", height: 56, label: 18, style: "filled" },
    title: "Extra large buttons",
    not: "Not small targets",
  };
  const project = {
    [VALUE.sliders]: { values: MOVED },
    [VALUE.overrides]: { ...NO_OVERRIDES, cardOverrides: { [buttons]: own } },
  };
  const ask = (card: object) =>
    validateInput(
      "look",
      definition,
      { step: "scorecard", cardOverrides: { [buttons]: card } },
      project,
    );
  const purple = ask({ ...own, title: "Purple buttons" });
  if (purple.ok) throw new Error("Words changed over the same picture");
  expect(purple.text).toContain("tell the person what did not change");
  expect(purple.text).toContain("color step");
  expect(ask(own).ok).toBe(true);
  const smaller = { ...own.look, height: 40 };
  expect(ask({ ...own, title: "Smaller", look: smaller }).ok).toBe(true);
});

test("asking for serif body text cannot reword the lettering card", () => {
  const card = {
    look: { kind: "typeface", heading: "serif" },
    title: "All serif text",
    not: "Not sans-serif body text",
  };
  const asked = (look: object) =>
    validateInput(
      "look",
      definition,
      { cardOverrides: { [TYPEFACE]: { ...card, look } } },
      {},
    );
  const same = asked(card.look);
  if (same.ok) throw new Error("Words changed over the same picture");
  expect(same.text).toContain("No pair has serif body text");
  expect(asked({ ...card.look, body: "serif" }).ok).toBe(false);
});

test("a scorecard main reworded opens with its words", () => {
  const { validate: _asks, ...page } = definition;
  const card = { title: "Soft edges", not: "Not sharp" };
  const opened = validateInput(
    "look",
    definition.validatesCallOnly === true ? page : definition,
    { step: "scorecard", cardOverrides: { [CORNERS]: card } },
    {},
  );
  if (!opened.ok) throw new Error(opened.text);
  expect(opened.prepared?.saved?.overrides?.cardOverrides).toEqual({
    [CORNERS]: card,
  });
});

test("a reopened scorecard keeps the sliders sent with the comments, and a slider the coordinator moves takes back its cards", () => {
  const card = { look: SIX_PX, title: "Slightly rounded", not: "Not pills" };
  const project = {
    [VALUE.sliders]: { values: MOVED, notes: WORDS },
    [VALUE.overrides]: { ...NO_OVERRIDES, cardOverrides: { [CORNERS]: card } },
  };
  const reopen = (input: typeof Input.infer) =>
    definition.prepare?.(input, project).saved;
  expect(reopen({ step: "scorecard" })).toMatchObject({
    sliders: { values: MOVED, notes: WORDS },
    overrides: { cardOverrides: { [CORNERS]: card } },
  });
  const values: SliderValues = { ...MOVED, "friendly-authority": 1 };
  expect(reopen({ sliders: { values } })?.overrides).toEqual(NO_OVERRIDES);
  expect(
    reopen({ sliders: { values }, cardOverrides: { [CORNERS]: card } })
      ?.overrides?.cardOverrides,
  ).toEqual({ [CORNERS]: card });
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
