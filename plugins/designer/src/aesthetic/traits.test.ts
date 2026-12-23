import { describe, expect, test } from "bun:test";
import type { Comment } from "@corbits-builder/plugin-ui/comments";
import {
  STOPS,
  type InspirationCard,
  type Position,
  type SliderValues,
} from "./schema.ts";
import { commentsOnCards, scorecard, SLIDERS } from "./traits.ts";

const at = (position: Position): SliderValues => ({
  "friendly-authority": position,
  "playful-serious": position,
  "young-mature": position,
  "mass-elite": position,
});

describe("scorecard", () => {
  test("the left side leads at the first two stops and the right at the last two", () => {
    const firstSlider = SLIDERS[0];
    if (firstSlider === undefined) throw new Error("expected slider");
    const { left, right } = firstSlider;
    const friendly = STOPS.map((position) => {
      const section = scorecard(at(position))[0];
      if (section === undefined) throw new Error("expected scorecard section");
      return section;
    });
    expect(
      friendly.map(({ lead, other, strength }) => ({ lead, other, strength })),
    ).toEqual([
      { lead: left, other: right, strength: "strongly" },
      { lead: left, other: right, strength: "somewhat" },
      { lead: right, other: left, strength: "somewhat" },
      { lead: right, other: left, strength: "strongly" },
    ]);
  });

  test("a card keeps its key at every stop, so a comment on it outlasts a moved slider", () => {
    const keys = STOPS.map((position) =>
      scorecard(at(position)).flatMap((section) =>
        section.cards.map((card) => card.key),
      ),
    );
    expect(new Set(keys.map((list) => list.join())).size).toBe(1);
    const firstKeys = keys[0];
    if (firstKeys === undefined) throw new Error("expected keys");
    expect(new Set(firstKeys).size).toBe(firstKeys.length);
  });
});

describe("commentsOnCards", () => {
  const handmade: InspirationCard = {
    id: "handmade",
    source: "said",
    title: "Hand-drawn touches",
    from: "Step 2",
    quote: "It should feel handmade.",
  };
  const on = (id: string, target: string): Comment => ({
    id,
    target,
    label: "A card",
    at: { x: 0.5, y: 0.5 },
    text: "Less of this",
  });
  const corners = on("c1", "friendly-authority/corners");
  const card = on("c2", "inspiration/handmade");
  const spacing = on("c3", "mass-elite/spacing");

  test("keeps every comment while its card is on the scorecard", () => {
    const comments = { comments: [corners, card, spacing], writing: null };
    expect(commentsOnCards({ inspiration: [handmade], comments })).toEqual(
      comments,
    );
  });

  test("drops the comments on an inspiration card that has left the row", () => {
    const comments = { comments: [corners, card, spacing], writing: null };
    expect(commentsOnCards({ inspiration: [], comments })).toEqual({
      comments: [corners, spacing],
      writing: null,
    });
  });

  test("closes a comment being written on a card that has left", () => {
    const { text: _, ...pin } = card;
    expect(
      commentsOnCards({
        inspiration: [],
        comments: {
          comments: [corners],
          writing: { kind: "new", pin, words: "Only on the first screen" },
        },
      }).writing,
    ).toBeNull();
    expect(
      commentsOnCards({
        inspiration: [],
        comments: {
          comments: [corners, card],
          writing: { kind: "open", id: card.id, words: "Changed my mind" },
        },
      }).writing,
    ).toBeNull();
  });

  test("leaves a comment being written on a card that is still there", () => {
    const writing = { kind: "open", id: corners.id, words: "Sharper" } as const;
    expect(
      commentsOnCards({
        inspiration: [],
        comments: { comments: [corners, card], writing },
      }),
    ).toEqual({ comments: [corners], writing });
  });
});

test("the example words fit any app, and no summary says the person chose it", () => {
  const stops = STOPS.flatMap((position) => scorecard(at(position)));
  const samples = stops.flatMap(({ cards }) =>
    cards.flatMap(({ look }) =>
      look.kind === "vocabulary" ? [look.sample] : [],
    ),
  );
  expect(samples).toHaveLength(STOPS.length);
  for (const sample of samples)
    expect(sample).not.toMatch(/pay|order|account/i);
  for (const { summary } of stops) expect(summary).not.toMatch(/^You /);
});
