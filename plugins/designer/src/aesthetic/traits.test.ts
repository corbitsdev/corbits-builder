import { describe, expect, test } from "bun:test";
import { STOPS, type Position, type SliderValues } from "./schema.ts";
import { SLIDERS, scorecard } from "./traits.ts";

const at = (position: Position): SliderValues => ({
  "friendly-authority": position,
  "playful-serious": position,
  "young-mature": position,
  "mass-elite": position,
});

describe("scorecard", () => {
  test("has a section per slider, in the sliders' order", () => {
    expect(scorecard(at(2)).map((section) => section.id)).toEqual(
      SLIDERS.map((slider) => slider.id),
    );
  });

  test("shows twelve cards, three per slider: eight set tokens and four are rules", () => {
    const sections = scorecard(at(1));
    expect(sections.map((section) => section.cards.length)).toEqual([
      3, 3, 3, 3,
    ]);
    const cards = sections.flatMap((section) => section.cards);
    expect(new Set(cards.map((card) => card.look.kind)).size).toBe(12);
    expect(cards.filter((card) => card.use === "token")).toHaveLength(8);
    expect(cards.filter((card) => card.use === "rule")).toHaveLength(4);
  });

  test("the left side leads at the first two stops and the right at the last two", () => {
    const friendly = STOPS.map((position) => scorecard(at(position))[0]!);
    expect(
      friendly.map(({ lead, other, strength }) => ({ lead, other, strength })),
    ).toEqual([
      { lead: "Friendly", other: "Authority", strength: "strongly" },
      { lead: "Friendly", other: "Authority", strength: "somewhat" },
      { lead: "Authority", other: "Friendly", strength: "somewhat" },
      { lead: "Authority", other: "Friendly", strength: "strongly" },
    ]);
  });

  test("a card keeps its key at every stop, so a comment on it outlasts a moved slider", () => {
    const keys = STOPS.map((position) =>
      scorecard(at(position)).flatMap((section) =>
        section.cards.map((card) => card.key),
      ),
    );
    expect(new Set(keys.map((list) => list.join())).size).toBe(1);
    expect(new Set(keys[0]).size).toBe(keys[0]!.length);
  });
});
