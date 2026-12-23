import { type } from "arktype";
import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import {
  readTokenSet,
  SPACE_STEPS,
  tokenValues,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import {
  MAX_NOTES_LENGTH,
  type CardOverrides,
  type Position,
  type SliderValues,
} from "../aesthetic/schema.ts";
import {
  samePicture,
  scorecard,
  SLIDER_CARD_KEYS,
  SLIDERS,
  wordsOn,
} from "../aesthetic/traits.ts";
import { lookAnswers } from "../look-answers.ts";
import definition, { chosenOf, text } from "./definition.ts";
import {
  backFrom,
  CUSTOM_SET,
  GUIDED_START,
  NO_OVERRIDES,
  overridesOf,
  pathChange,
  pickOver,
  sendOn,
  type Draft,
} from "./guided.ts";
import { lookOf, scorecardLook, scorecardTokens } from "./looks.ts";
import {
  composeSet,
  pairingById,
  paletteById,
  palettes,
} from "./palettes-and-pairings.ts";
import { Input, Output, VALUE, valueFault } from "./schema.ts";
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
const LAYOUT = "young-mature/layout";
const TYPEFACE = "young-mature/typeface";
const ACCENT = "playful-serious/accent";
const PANELS = "young-mature/decoration";

const ROUNDER = {
  title: "Rounder corners",
  not: "Not sharp edges",
  values: { "radius.md": "24px" },
};

/** What refuses the card changes, or undefined when the scorecard takes them. */
function refusalOf(cardOverrides: unknown, project = {}, sliders = {}) {
  const input = { cardOverrides, ...sliders };
  const checked = validateInput("look", definition, input, project);
  return checked.ok ? undefined : checked.refusal.wrong;
}
// What is wrong with a value itself, whatever its card draws.
function valueRefusal(name: string, css: string) {
  const change = { title: "New", not: "Not old", values: { [name]: css } };
  return valueFault({ [TONE]: change });
}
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
      [CORNERS]: { title: "Nearly sharp corners", not: "Not pills" },
      [TONE]: { title: "Dry", not: "Not jokes" },
    },
  });
  const saved = definition.prepare?.(input, {
    [VALUE.theme]: "quiet",
    [VALUE.sliders]: null,
    [VALUE.overrides]: {
      ...COMMENTED,
      inspiration,
      cardOverrides: { [TONE]: { title: "Warm", not: "Not stiff" } },
    },
  }).saved;
  expect(saved).toMatchObject({
    step: "scorecard",
    overrides: { inspiration, comments: NO_OVERRIDES.comments },
  });

  const [group] = scorecard(MOVED, saved?.overrides?.cardOverrides);
  const cards = new Map(group?.cards.map((card) => [card.key, card]));
  expect(cards.get(CORNERS)).toMatchObject({
    title: "Nearly sharp corners",
    not: "Not pills",
  });
  expect(cards.get(TONE)).toMatchObject({ title: "Dry", not: "Not jokes" });
  expect(lookAnswers({ values: MOVED }, saved?.overrides)).toContain(
    "Nearly sharp corners (Not pills)",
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

test("a look saved before buttons had a height reopens with its colors and fonts", () => {
  const answer = answered(ON_TYPOGRAPHY);
  const { size: _later, ...tokens } = composeSet(
    paletteById("glass"),
    pairingById("console"),
    MOVED,
  );
  const project = {
    [VALUE.theme]: CUSTOM_SET,
    [VALUE.tokens]: { [CUSTOM_SET]: tokens },
    [VALUE.sliders]: answer.sliders,
    [VALUE.overrides]: answer.overrides,
  };
  expect(definition.prepare?.(Input.assert({}), project).saved).toMatchObject({
    palette: "glass",
    pairing: "console",
  });
});

test("any size CSS can hold is taken, and a token it cannot hold is named", () => {
  for (const size of ["6.4px", "0.4rem", "28px"])
    expect(valueRefusal("radius.md", size)).toBeUndefined();
  for (const [name, css] of [
    ["radius.md", "8pt"],
    ["font.body", "Lora, serif"],
  ] as const)
    expect(valueRefusal(name, css)).toContain(name);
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

test("a card change is refused when its words and its picture would not change together", () => {
  const fits = { title: "Rounder corners", not: "Not sharp edges" };
  const cases: [string, Record<string, unknown>][] = [
    ["a title with no value", { [CORNERS]: fits }],
    [
      "a value the picture already has",
      { [CORNERS]: { ...fits, values: { "radius.md": "20px" } } },
    ],
    [
      "a value another card draws",
      {
        [TYPEFACE]: {
          title: "Roomier lettering",
          not: "Not cramped",
          values: { "space.3": "20px" },
        },
      },
    ],
    ["a value with no words", { [CORNERS]: { values: ROUNDER.values } }],
    [
      "a value with no Not line",
      { [CORNERS]: { title: ROUNDER.title, values: ROUNDER.values } },
    ],
    [
      "a Not line that says what the card is",
      { [CORNERS]: { ...ROUNDER, not: "Round corners" } },
    ],
    [
      "bigger buttons with no size",
      { [BUTTONS]: { title: "Bigger buttons", not: "Not small targets" } },
    ],
    [
      "words in place of a picture that values draw",
      { [CORNERS]: { ...fits, sample: "Round" } },
    ],
    [
      "a color only the dark app has",
      {
        [BUTTONS]: {
          title: "Purple buttons",
          not: "Not black buttons",
          values: { "color.dark.primary": "#7c3aed" },
        },
      },
    ],
  ];
  for (const [why, cards] of cases)
    expect([why, refusalOf(cards)?.length]).toEqual([why, 1]);
});

test("a slider moved in the same call does not stand in for a card's own change", () => {
  const sliders = { sliders: { values: { ...MOVED } } };
  const title = { title: "Rounder corners", not: "Not sharp edges" };
  expect(refusalOf({ [CORNERS]: title }, {}, sliders)).toHaveLength(1);
  expect(refusalOf({ [CORNERS]: ROUNDER }, {}, sliders)).toBeUndefined();
});

test("two wrong cards are named in one message, and the scorecard keeps its cards", () => {
  const refused = refusalOf({
    [CORNERS]: { title: "Rounder corners", not: "Not sharp edges" },
    [BUTTONS]: { title: "Bigger buttons", not: "Not small targets" },
    [TONE]: { title: "Dry", not: "Not jokes" },
  });
  expect(refused).toHaveLength(1);
  expect(refused?.[0]?.problem).toContain(CORNERS);
  expect(refused?.[0]?.problem).toContain(BUTTONS);
  expect(refused?.[0]?.problem).not.toContain(TONE);
});

test("a card change that shows is taken, at any size, and words alone on a card about words", () => {
  for (const cards of [
    { [CORNERS]: ROUNDER },
    {
      [BUTTONS]: {
        title: "Pill buttons",
        not: "Not square buttons",
        values: { "radius.control": "999px" },
      },
    },
    {
      [BUTTONS]: {
        title: "Purple buttons",
        not: "Not black buttons",
        values: { "color.light.primary": "#7c3aed" },
      },
    },
    {
      [BUTTONS]: {
        title: "Buttons that say what they do",
        not: "Not vague labels",
        sample: "Add a loaf",
      },
    },
    { [TONE]: { title: "Dry", not: "Not jokes" } },
  ])
    expect(refusalOf(cards)).toBeUndefined();
});

test("an accepted change is accepted again by the open page, before and after the next answer is saved", () => {
  const cards = {
    [CORNERS]: ROUNDER,
    [TONE]: { title: "Dry", not: "Not jokes" },
  };
  expect(refusalOf(cards)).toBeUndefined();
  expect(refusalOf(cards)).toBeUndefined();

  const opened = definition.prepare?.(
    Input.assert({ cardOverrides: cards }),
    {},
  ).saved;
  if (opened === null || opened === undefined) throw new Error("Not prepared");
  const answer = answered({ ...opened, sliders: { values: MOVED } }, WORDS);
  // The project hands saved values back with their keys in another order.
  const saved = {
    [VALUE.sliders]: definition.writes?.[VALUE.sliders]?.(answer),
    [VALUE.overrides]: {
      ...answer.overrides,
      cardOverrides: {
        [TONE]: { not: "Not jokes", title: "Dry" },
        [CORNERS]: {
          values: ROUNDER.values,
          not: ROUNDER.not,
          title: ROUNDER.title,
        },
      },
    },
  };
  expect(refusalOf(cards, saved)).toBeUndefined();
  expect(
    refusalOf({ [CORNERS]: { ...ROUNDER, title: "Rounder still" } }, saved),
  ).toHaveLength(1);
});

test("a saved card cannot keep its title while its picture goes back", () => {
  const saved = {
    [VALUE.overrides]: {
      ...NO_OVERRIDES,
      cardOverrides: { [CORNERS]: ROUNDER },
    },
  };
  const { values: _values, ...words } = ROUNDER;
  const resent = (values: object) =>
    refusalOf({ [CORNERS]: { ...words, values } }, saved);

  // values replace the ones the card had, so these put its corners back to 20px.
  expect(resent({ "space.3": "14px" })).toHaveLength(1);
  expect(resent({ "color.light.card": "#fafafa" })).toHaveLength(1);
  expect(refusalOf({ [CORNERS]: words }, saved)).toBeUndefined();
  expect(resent(ROUNDER.values)).toBeUndefined();
  expect(resent({ "radius.md": "28px" })).toBeUndefined();
  expect(resent({ "radius.md": "24px", "space.3": "14px" })).toBeUndefined();
});

test("new words for the example button show even beside a value", () => {
  const vocabulary = "mass-elite/vocabulary";
  const cards = {
    [vocabulary]: {
      title: "Baker's words",
      not: "Not office words",
      sample: "Add a loaf",
      values: { "radius.md": "24px" },
    },
  };
  const section = scorecard(GUIDED_START.sliders?.values ?? MOVED, cards)[3];
  const card = section?.cards.find(({ key }) => key === vocabulary);
  if (card === undefined) throw new Error("No vocabulary card");
  expect(wordsOn(card)).toBe("Add a loaf");
});

test("a refused card change says to leave out what no value can show", () => {
  const motion = "playful-serious/motion";
  const effect = { title: "Falling stars", not: "Not on page load" };
  const [wrong] = refusalOf({ [motion]: effect }) ?? [];
  expect(wrong?.problem).toContain(`If none can show it, leave out ${motion}`);
});

test("a see-through color is taken as the scorecard lists it, and saved with its transparency", () => {
  const status = "friendly-authority/status";
  const cards = {
    [status]: {
      title: "Stronger status colors",
      not: "Not faint hints",
      values: {
        "color.light.success": "#14141440",
        "color.dark.success": "#f2f2f240",
      },
    },
  };
  // At the last stop the marks are white on a solid fill, which a see-through one is not.
  for (const stop of [1, 4] as const) {
    const project = {
      [VALUE.sliders]: { values: { ...MOVED, "friendly-authority": stop } },
    };
    expect(refusalOf(cards, project)).toBeUndefined();
    const saved = definition.prepare?.(
      Input.assert({ cardOverrides: cards }),
      project,
    ).saved;
    const look = scorecardLook(saved ?? {});
    expect(look.light["success"]).toBe("#14141440");
    expect(look.dark["success"]).toBe("#f2f2f240");
    expect(look.light["success-foreground"]).not.toBe(look.light["card"]);
    const answer = answered({
      ...saved,
      step: "typography",
      palette: "glass",
      pairing: "console",
    });
    const read = readTokenSet({
      sets: definition.writes?.[VALUE.tokens]?.(answer),
      use: definition.writes?.[VALUE.theme]?.(answer),
    });
    expect("look" in read && read.look.light["success"]).toBe("#14141440");
  }
});

test("a spacing change grows every step in order, and keeps a step set beside it", () => {
  const spacing = "mass-elite/spacing";
  const spaceOf = (values: Record<string, string>) => {
    const cards = {
      [spacing]: { title: "Roomy spacing", not: "Not tight", values },
    };
    expect(refusalOf(cards)).toBeUndefined();
    const { saved } = definition.prepare?.(
      Input.assert({ cardOverrides: cards }),
      {},
    ) ?? { saved: null };
    const { light } = scorecardLook(saved ?? {});
    return SPACE_STEPS.map((step) =>
      Number.parseFloat(light[`space-${String(step)}`] ?? ""),
    );
  };
  const before = SPACE_STEPS.map((step) => step * 4);
  const grown = spaceOf({ "space.3": "20px" });
  expect(grown[SPACE_STEPS.indexOf(3)]).toBe(20);
  for (const [at, size] of grown.entries()) {
    expect(size).toBeGreaterThan(before[at] ?? 0);
    expect(size).toBeGreaterThan(grown[at - 1] ?? 0);
  }
  expect(spaceOf({ "space.3": "1.25rem" })[0]).toBe(grown[0]);

  const kept = spaceOf({ "space.3": "20px", "space.4": "22px" });
  expect(kept[SPACE_STEPS.indexOf(4)]).toBe(22);
});

test("every design value the scorecard lists is taken as it is listed", () => {
  const listed = tokenValues(scorecardTokens(GUIDED_START));
  for (const [name, { css }] of listed)
    expect([name, valueRefusal(name, css)]).toEqual([name, undefined]);
  const flat = "0px 0px 0px 0px #00000000";
  for (const css of ["none", flat, `${flat}, inset 0px 1px 0px 0px #ffffff80`])
    expect([css, valueRefusal("shadow.light.card", css)]).toEqual([
      css,
      undefined,
    ]);
  for (const css of ["soft", "1px 1px", "0px 0px 0px 0px red", `${flat},`])
    expect(valueRefusal("shadow.light.card", css)).toBeDefined();
});

test("a comment that asks for another of a card's pictures gets it, with its slider left alone", () => {
  const PANELS = "young-mature/decoration";
  const EMPTY = "playful-serious/empty-states";
  const values = { ...MOVED, "playful-serious": 2, "young-mature": 1 } as const;
  const project = { [VALUE.sliders]: { values } };
  const cases = [
    [LAYOUT, 2, { title: "Even card grid", not: "Not uneven blocks" }],
    [PANELS, 4, { title: "Flat panels", not: "Not shaded panels" }],
    [EMPTY, 4, { title: "Plain empty screens", not: "Not illustrations" }],
  ] as const;
  for (const [key, picture, words] of cases) {
    const cards = { [key]: { ...words, picture } };
    expect([key, refusalOf(cards, project)]).toEqual([key, undefined]);
    const input = Input.assert({ cardOverrides: cards });
    const { saved } = definition.prepare?.(input, project) ?? { saved: null };
    expect(saved?.sliders?.values).toEqual(values);
    const shown = scorecard(values, saved?.overrides?.cardOverrides)
      .flatMap((section) => section.cards)
      .find((card) => card.key === key);
    const own = SLIDERS.flatMap(({ cards: all }) => all).find(
      ({ stops }) => stops[0].look.kind === shown?.look.kind,
    );
    expect(shown?.look).toEqual(own?.stops[picture - 1]?.look);
    expect(shown).toMatchObject(words);
    expect(shown && wordsOn(shown)).toBeUndefined();

    const told = definition.sees?.opened(input, project) ?? "";
    expect(told).toContain(`The picture on ${key} is now picture`);
    expect(told).not.toContain("changed no design value");
    expect(told).not.toContain("looks the same as before");
    // The open page checks its input again once the answer is saved.
    const answered = { ...project, [VALUE.overrides]: saved?.overrides };
    expect(refusalOf(cards, answered)).toBeUndefined();
  }
});

test("a picture the card already shows is no change, and other cards have none to pick", () => {
  const project = {
    [VALUE.sliders]: { values: { ...MOVED, "young-mature": 1 } },
  };
  const even = { title: "Even card grid", not: "Not uneven blocks" };
  const same = refusalOf({ [LAYOUT]: { ...even, picture: 1 } }, project);
  expect(same?.[0]?.problem).toContain(
    "2 Card grid (even grid of equal cells)",
  );
  expect(
    refusalOf({ [CORNERS]: { ...ROUNDER, picture: 1 } }, project),
  ).toHaveLength(1);
  // A slider moved in the same call would redraw the card, so its picture now holds it still.
  const sliders = { sliders: { values: { ...MOVED, "young-mature": 4 } } };
  const kept = { title: "Bold, uneven layout", not: "Not even grids" };
  expect(
    refusalOf({ [LAYOUT]: { ...kept, picture: 1 } }, project, sliders),
  ).toBeUndefined();
});

test("a refused card change names the pictures its card has", () => {
  const values = { "color.light.nav": "#eeeeee" };
  const panels = { title: "Flat panels", not: "Not shaded panels", values };
  const [wrong] = refusalOf({ "young-mature/decoration": panels }) ?? [];
  expect(wrong?.problem).toContain("4 No decoration (none)");
});

test("a changed card keeps its picture when its slider moves, and an unchanged one follows it", () => {
  const change = {
    title: "As asked",
    not: "Not as it was",
    values: { "color.light.primary": "#a13e0b" },
  };
  const at = (stop: Position) => ({
    values: {
      "friendly-authority": stop,
      "playful-serious": stop,
      "young-mature": stop,
      "mass-elite": stop,
    },
  });
  const cardAt = (stop: Position, cards: CardOverrides, key: string) => {
    const shown = scorecard(at(stop).values, cards).flatMap(
      (section) => section.cards,
    );
    const card = shown.find((one) => one.key === key);
    if (card === undefined) throw new Error(`No card ${key}`);
    return card;
  };
  const stops = [1, 2, 3, 4] as const;
  for (const key of SLIDER_CARD_KEYS)
    for (const from of stops) {
      const input = Input.assert({ cardOverrides: { [key]: change } });
      // A card saved before its picture was, and one changed by this call.
      const saved = { ...NO_OVERRIDES, cardOverrides: { [key]: change } };
      for (const [asked, overrides] of [
        [input, NO_OVERRIDES],
        [Input.assert({ step: "scorecard" }), saved],
      ] as const) {
        const draft = definition.prepare?.(asked, {
          [VALUE.sliders]: at(from),
          [VALUE.overrides]: overrides,
        }).saved;
        const cards = draft?.overrides?.cardOverrides ?? {};
        const shown = cardAt(from, { [key]: change }, key);
        const moved = stops.map((to) => cardAt(to, cards, key));
        expect([
          key,
          from,
          moved.map((card) => samePicture(shown, card)),
        ]).toEqual([key, from, [true, true, true, true]]);
      }
    }
  const accent = (stop: Position) =>
    cardAt(stop, {}, "playful-serious/accent").look;
  expect(accent(1)).not.toEqual(accent(4));
});

test("a changed card keeps its size and tint when its slider moves, and Undo lets them go", () => {
  const purple = { "color.light.primary": "#6b21a8" };
  const big = { title: "Big purple buttons", not: "Not small" };
  const calm = { title: "Gentle teal alerts", not: "Not loud" };
  const teal = { "color.light.success-foreground": "#0f766e" };
  const STATUS = "friendly-authority/status";
  const from = { ...MOVED, "mass-elite": 1, "friendly-authority": 1 } as const;
  const to = { ...from, "mass-elite": 4, "friendly-authority": 4 } as const;
  const input = Input.assert({
    cardOverrides: {
      [BUTTONS]: { ...big, values: purple },
      [STATUS]: { ...calm, values: teal },
    },
  });
  const project = { [VALUE.sliders]: { values: from } };
  const { saved } = definition.prepare?.(input, project) ?? { saved: null };
  const look = (
    values: typeof from | typeof to,
    overrides = saved?.overrides,
  ) =>
    scorecardLook({
      ...saved,
      palette: "quiet",
      sliders: { values },
      overrides,
    }).light;
  for (const name of ["control-height", "success"] as const) {
    expect(look(to)[name]).toBe(look(from)[name]);
    expect(look(to, NO_OVERRIDES)[name]).not.toBe(look(from)[name]);
  }
  // Another comment on the card later, after its slider moved, leaves the size it had.
  const again = definition.prepare?.(
    Input.assert({
      cardOverrides: {
        [BUTTONS]: {
          title: "Big green buttons",
          not: "Not small",
          values: { "color.light.primary": "#166534" },
        },
      },
    }),
    {
      [VALUE.sliders]: { values: to },
      [VALUE.overrides]: saved?.overrides,
    },
  ).saved;
  expect(look(to, again?.overrides)["control-height"]).toBe(
    look(from)["control-height"],
  );
});

test("another picture is refused under the title the card already had", () => {
  const even = { title: "Even card grid", not: "Not uneven blocks" };
  const column = { title: "Single column", not: "Not a grid", picture: 4 };
  const values = { ...MOVED, "young-mature": 1 };
  const project = {
    [VALUE.sliders]: { values },
    [VALUE.overrides]: {
      ...NO_OVERRIDES,
      cardOverrides: { [LAYOUT]: { ...even, picture: 2 } },
    },
  };
  const [wrong] =
    refusalOf({ [LAYOUT]: { ...even, picture: 4 } }, project) ?? [];
  expect(wrong?.problem).toContain("under the title it already has");
  expect(refusalOf({ [LAYOUT]: column }, project)).toBeUndefined();
  expect(
    refusalOf({ [LAYOUT]: { ...even, picture: 2 } }, project),
  ).toBeUndefined();
});

test("a new title on its own takes the place of a picture an earlier comment picked", () => {
  const grid = { title: "Even grid", not: "Not a list", picture: 2 };
  const bento = { title: "Bento-style tiles", not: "Not equal cells" };
  const after = (saved: object, change: object) => {
    const project = {
      [VALUE.overrides]: {
        ...NO_OVERRIDES,
        cardOverrides: { [LAYOUT]: saved },
      },
    };
    expect(refusalOf({ [LAYOUT]: change }, project)).toBeUndefined();
    const input = Input.assert({ cardOverrides: { [LAYOUT]: change } });
    const draft = definition.prepare?.(input, project).saved;
    return draft?.overrides?.cardOverrides?.[LAYOUT];
  };
  expect(after(grid, bento)).toEqual(bento);
  // The open page checks its input again, by then against the change itself.
  expect(after(bento, bento)).toEqual(bento);
  expect(after(grid, { title: grid.title, not: grid.not })?.picture).toBe(2);
});

test("a comment on a card leaves no project rule behind", () => {
  const seen = (path: "guided" | "guided-feedback") =>
    definition.sees?.answered?.(
      Output.assert({
        path,
        sliders: { values: MOVED },
        overrides: COMMENTED,
        ...(path === "guided" && { palette: "glass", pairing: "console" }),
      }),
    );
  expect(seen("guided-feedback")).toContain("save no project rule");
  expect(seen("guided")).toContain("builder rules remove");
  // The agent can only tell which rule was undone by comparing it with the cards.
  expect(seen("guided")).toContain(TONE);
});

test("a font the person picks wins over one a comment set, for headings too", () => {
  const values = { "font.family.heading": "Fraunces, serif" };
  const fraunces = { title: "Fraunces headings", not: "Not sans", values };
  const commented: Draft = {
    ...ON_TYPOGRAPHY,
    overrides: { ...NO_OVERRIDES, cardOverrides: { [TYPEFACE]: fraunces } },
  };
  const heard = (draft: Draft) =>
    definition.sees?.answered(answered(draft)) ?? "";
  expect(heard(commented)).toContain("font.family.heading Fraunces");
  const pick = pickOver(commented, { pairing: "pastel" }, "font.family.");
  const picked = heard({ ...commented, ...pick });
  expect(picked).toContain('font.family.heading "Plus Jakarta Sans"');
  expect(picked).not.toMatch(/Fraunces|Serif headings/);
});

test("a picked palette and a moved slider take back what they cover, and no more", () => {
  const size = { "size.control": "64px" };
  const values = { "color.light.primary": "#7c3aed", ...size };
  const purple = {
    title: "Big purple",
    not: "Not black",
    picture: 2 as const,
    values,
  };
  const cardOverrides = { [BUTTONS]: purple, [CORNERS]: ROUNDER };
  const commented = {
    ...ON_TYPOGRAPHY,
    overrides: { ...NO_OVERRIDES, cardOverrides },
  };
  const left = (pick: Draft, over: string) =>
    pickOver(commented, pick, over).overrides?.cardOverrides;
  expect(left({ palette: "quiet" }, "color.")).toEqual({
    [BUTTONS]: { picture: 2, values: size },
    [CORNERS]: ROUNDER,
  });
  const moved = { sliders: { values: MOVED } };
  expect(left(moved, "friendly-authority/")).toEqual({ [BUTTONS]: purple });
});

test("two cards cannot set one design value differently, whichever comes first", () => {
  const primary = (title: string, light: string, dark: string) => ({
    title,
    not: "Not gray",
    values: { "color.light.primary": light, "color.dark.primary": dark },
  });
  const blue = primary("Blue accent", "#1d4ed8", "#93c5fd");
  const red = primary("Red buttons", "#b91c1c", "#fca5a5");
  for (const [first, second, saved, sent] of [
    [ACCENT, BUTTONS, blue, red],
    [BUTTONS, ACCENT, red, blue],
  ] as const) {
    const project = {
      [VALUE.sliders]: {
        values: { ...MOVED, "playful-serious": 1, "mass-elite": 1 },
      },
      [VALUE.overrides]: { ...NO_OVERRIDES, cardOverrides: { [first]: saved } },
    };
    const refusal = JSON.stringify(refusalOf({ [second]: sent }, project));
    expect(refusal).toContain(`send ${first} in the same call`);
    expect(refusal).toContain(saved.values["color.light.primary"]);
    const both = {
      [second]: sent,
      [first]: { ...sent, title: `${sent.title} too` },
    };
    expect(refusalOf(both, project)).toBeUndefined();
    // Another card can hold the same value, however it is written.
    const values = Object.fromEntries(
      Object.entries(saved.values).map(([name, css]) => [
        name,
        css.toUpperCase(),
      ]),
    );
    const same = refusalOf({ [second]: { ...sent, values } }, project);
    expect(JSON.stringify(same ?? "")).not.toContain("in the same call");
  }
});

test("a comment can put a shadow on the panels, and the design keeps it", () => {
  const shadow = "0px 12px 32px 0px #00000059";
  const raised = {
    title: "Big drop shadows",
    not: "Not flat panels",
    values: { "shadow.light.card": shadow, "shadow.dark.card": shadow },
  };
  for (const stop of [1, 2, 3, 4] as const) {
    const project = {
      [VALUE.sliders]: { values: { ...MOVED, "young-mature": stop } },
    };
    expect(refusalOf({ [PANELS]: raised }, project)).toBeUndefined();
    const saved = definition.prepare?.(
      Input.assert({ cardOverrides: { [PANELS]: raised } }),
      project,
    ).saved;
    const look = scorecardLook({ ...saved, palette: "editorial" });
    expect(look.light["shadow-card"]).toContain("32px");
    expect(look.dark["shadow-card"]).toContain("32px");
  }
});

test("text on a solid accent a comment asked for stays readable", () => {
  const accented = (values: Record<string, string>) =>
    scorecardLook({
      ...GUIDED_START,
      overrides: {
        ...NO_OVERRIDES,
        cardOverrides: {
          [ACCENT]: { title: "Teal panels", not: "Not gray", values },
        },
      },
    });
  const solid = accented({
    "color.light.accent": "#0f766e",
    "color.dark.accent": "#5eead4",
  });
  for (const scheme of [solid.light, solid.dark])
    expect(scheme["accent-foreground"]).toBe(scheme["card"]);
  const pale = accented({ "color.light.accent": "#ccfbf1" });
  expect(pale.light["accent-foreground"]).toBeUndefined();
  const own = accented({
    "color.light.accent": "#0f766e",
    "color.light.accent-foreground": "#fef08a",
  });
  expect(own.light["accent-foreground"]).toBe("#fef08a");
});

test("the words on a button a comment colored stay readable", () => {
  const look = (values?: Record<string, string>) =>
    scorecardLook({
      ...GUIDED_START,
      overrides: {
        ...NO_OVERRIDES,
        cardOverrides: values && {
          [BUTTONS]: { title: "New buttons", not: "Not the old", values },
        },
      },
    });
  const preset = look();
  const text = "primary-foreground";
  const yellow = look({
    "color.light.primary": "#fde047",
    "color.dark.primary": "#1e3a8a",
  });
  for (const scheme of ["light", "dark"] as const)
    expect(yellow[scheme][text]).toBe(preset[scheme]["foreground"]);
  const purple = look({ "color.light.primary": "#6b21a8" });
  expect(purple.light[text]).toBe(preset.light[text]);
  expect(purple.dark[text]).toBe(preset.dark[text]);
  const own = look({
    "color.light.primary": "#fde047",
    "color.light.primary-foreground": "#713f12",
  });
  expect(own.light[text]).toBe("#713f12");
});

test("a button color a comment asked for shows in every palette's preview", () => {
  const blue = "#2563eb";
  const values = { "color.light.primary": blue, "color.dark.primary": blue };
  const cards = { [BUTTONS]: { title: "Blue", not: "Not black", values } };
  // The preview draws its button in the first of these a palette has.
  const drawn = (scheme: Scheme = {}) =>
    scheme["field-action"] ?? scheme["primary"];
  for (const { id: palette } of palettes) {
    const overrides = { ...NO_OVERRIDES, cardOverrides: cards };
    const look = lookOf({ ...GUIDED_START, palette, overrides });
    const buttons = [drawn(look?.light), drawn(look?.dark)];
    expect([palette, ...buttons]).toEqual([palette, blue, blue]);
  }
});

test("the answer names the fonts the design uses, not a pairing the scorecard outranks", () => {
  const named = (values: Record<string, string>) => {
    const own = { title: "Own fonts", not: "Not the pairing", values };
    const answer = answered({
      ...ON_TYPOGRAPHY,
      overrides: { ...NO_OVERRIDES, cardOverrides: { [TYPEFACE]: own } },
    });
    const sets = definition.writes?.[VALUE.tokens]?.(answer);
    return [chosenOf(answer), JSON.stringify(sets)] as const;
  };
  const body = { "font.family.body": "Lora, serif" };
  const both = { "font.family.heading": '"Inter", sans-serif', ...body };
  for (const [values, fonts] of [
    [both, "Inter and Lora"],
    [body, "Console and Lora"],
    [{ "font.weight.heading": "700" }, "Console"],
  ] as const) {
    const [says, saved] = named(values);
    expect(says).toBe(text.custom("Glass", fonts));
    expect(saved).toContain(`Glass colors with ${fonts} fonts.`);
  }
});
