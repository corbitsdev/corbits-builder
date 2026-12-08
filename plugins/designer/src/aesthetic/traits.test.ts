import { describe, expect, test } from "bun:test";
import { STOPS, type Position } from "./schema.ts";
import { SLIDERS, scorecard, type Positions } from "./traits.ts";

const at = (position: Position): Positions => ({
  "friendly-authority": position,
  "playful-serious": position,
  "classic-modern": position,
  "everyday-specialist": position,
});

describe("scorecard", () => {
  test("has a section per slider, in the sliders' order", () => {
    expect(scorecard(at(2)).map((section) => section.id)).toEqual(
      SLIDERS.map((slider) => slider.id),
    );
  });

  test("a section holds three or four cards, 14 kinds in all", () => {
    const counts = scorecard(at(1)).map((section) => section.cards.length);
    expect(counts).toEqual([4, 3, 4, 3]);
    const kinds = scorecard(at(1)).flatMap((section) =>
      section.cards.map((card) => card.kind),
    );
    expect(new Set(kinds).size).toBe(14);
  });

  test("the left side leads at the first two stops and the right at the last two", () => {
    const friendly = STOPS.map((position) => scorecard(at(position))[0]!);
    expect(
      friendly.map(({ lead, other, strongly }) => ({ lead, other, strongly })),
    ).toEqual([
      { lead: "Friendly", other: "Authority", strongly: true },
      { lead: "Friendly", other: "Authority", strongly: false },
      { lead: "Authority", other: "Friendly", strongly: false },
      { lead: "Authority", other: "Friendly", strongly: true },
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

  test("each card's words change with the stop", () => {
    const corners = STOPS.map(
      (position) => scorecard(at(position))[0]!.cards[0]!.title,
    );
    expect(new Set(corners).size).toBe(4);
  });
});
