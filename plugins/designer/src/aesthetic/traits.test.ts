import { describe, expect, test } from "bun:test";
import type { Comment } from "@corbits-builder/plugin-ui/comments";
import {
  STOPS,
  type InspirationCard,
  type Position,
  type SliderValues,
} from "./schema.ts";
import { SLIDERS, commentsOnCards, scorecard } from "./traits.ts";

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
