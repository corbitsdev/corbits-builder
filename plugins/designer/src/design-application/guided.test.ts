import { type } from "arktype";
import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import { MAX_NOTES_LENGTH, type SliderValues } from "../aesthetic/schema.ts";
import { scorecard } from "../aesthetic/traits.ts";
import { lookAnswers } from "../look-answers.ts";
import definition from "./definition.ts";
import {
  backFrom,
  GUIDED_START,
  NO_OVERRIDES,
  openingOn,
  overridesOf,
  pathChange,
  sendOn,
  type Draft,
} from "./guided.ts";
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
  const s = "s".repeat(MAX_NOTES_LENGTH + 500);
  const onColor = { ...advance(onSliders, s), step: "color" as const };
  const onTypography = advance(onColor, "a".repeat(3000));
  const capped = sendOn(onTypography, "b".repeat(3000));
  if (capped === undefined || !("answer" in capped))
    throw new Error("No answer");
  expect(Output(capped.answer)).not.toBeInstanceOf(type.errors);
  expect(capped.answer.sliders?.notes?.length).toBe(MAX_NOTES_LENGTH);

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

test("scorecard feedback round-trip, prepare reopen, and Looks right", () => {
  const c = "friendly-authority/corners";
  const t = "friendly-authority/tone";
  const blank: Draft = { ...ON_TYPOGRAPHY, step: "scorecard" };
  expect(sendOn({ ...blank, overrides: NO_OVERRIDES }, "")).toBeUndefined();
  expect(openingOn(blank, "color").step).toBe("color");

  const pin = { id: "2", target: c, label: "C", at: { x: 0, y: 1 } };
  const writing = { kind: "new" as const, pin, words: "  Soft  " };
  const overrides = { ...NO_OVERRIDES, comments: { comments: [], writing } };
  const draft = { ...blank, overrides };
  expect(stepBoxOf("scorecard", draft).chip).toBe("1 comment");
  const sent = sendOn(draft, WORDS);
  if (sent === undefined || !("answer" in sent)) throw new Error("No answer");
  const { answer } = sent;
  expect([answer.path, answer.details]).toEqual(["guided-feedback", WORDS]);
  expect(answer.sliders).toEqual({ values: MOVED });
  const { comments, writing: open } = answer.overrides?.comments ?? {};
  expect([comments?.[0]?.text, open]).toEqual(["Soft", null]);
  const { writes, settles, prepare } = definition;
  expect(settles?.(answer)).toBe(false);
  for (const key of [VALUE.theme, VALUE.tokens, VALUE.sliders])
    expect(writes?.[key]?.(answer)).toBeUndefined();
  expect(writes?.[VALUE.overrides]?.(answer)).toEqual(answer.overrides);

  const clean = prepare?.(Input.assert({ step: "scorecard" }), {});
  expect("cardOverrides" in (clean?.saved?.overrides ?? {})).toBe(false);
  const insp = [{ id: "1", source: "said" as const, title: "C", quote: "Q" }];
  const prevCards = { [t]: { title: "Dry" } };
  const prev = { ...COMMENTED, inspiration: insp, cardOverrides: prevCards };
  const patch = { [c]: { not: "No sharp" }, [t]: { not: "No jokes" } };
  const input = Input.assert({ cardOverrides: patch });
  const proj = { [VALUE.theme]: "quiet", [VALUE.sliders]: null };
  const saved = prepare?.(input, { ...proj, [VALUE.overrides]: prev })?.saved;
  expect(saved?.step).toBe("scorecard");
  expect(saved?.overrides?.inspiration).toEqual(insp);
  expect(saved?.overrides?.comments).toEqual(NO_OVERRIDES.comments);
  const withS = prepare?.(Input.assert({ sliders: MOVED }), {});
  expect(withS?.saved?.sliders).toEqual({ values: MOVED });
  const cards = scorecard(MOVED, saved?.overrides?.cardOverrides)[0]?.cards;
  const card = cards?.find((item) => item.key === c);
  expect([card?.title, card?.not]).toEqual(["Sharp corners", "No sharp"]);
  expect(card?.look).toEqual({ kind: "corners", radius: 0 });
  const tCard = cards?.find((item) => item.key === t);
  expect([tCard?.title, tCard?.not]).toEqual(["Dry", "No jokes"]);
  const prose = lookAnswers({ values: MOVED }, saved?.overrides);
  expect(prose).toContain("Sharp corners (No sharp)");
  const bad = (raw: unknown) => Input({ cardOverrides: raw });
  expect(bad({ corners: { title: "x" } })).toBeInstanceOf(type.errors);
  expect(bad({ [c]: { stop: 2 } })).toBeInstanceOf(type.errors);
});

test("guided-feedback sliders reopen the scorecard unchanged", () => {
  const sliders = { values: MOVED, notes: WORDS };
  const sent = sendOn({ ...ON_TYPOGRAPHY, step: "scorecard", sliders }, WORDS);
  if (sent === undefined || !("answer" in sent)) throw new Error("No answer");
  const input = Input.assert({
    step: "scorecard",
    sliders: sent.answer.sliders,
  });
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
