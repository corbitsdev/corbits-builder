import { expect, test } from "bun:test";
import { type } from "arktype";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  COMMENT_MAX_LENGTH,
  commented,
  type CommentEvent,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { DesignOverrides } from "./schema.ts";
import { Scorecard } from "./scorecard.tsx";

const sliders = {
  "friendly-authority": 1,
  "playful-serious": 2,
  "young-mature": 3,
  "mass-elite": 2,
} as const;

// The scorecard has no state, so calling it gives the comment layer it hands every change to.
function send(value: DesignOverrides, event: CommentEvent): DesignOverrides {
  const changes: DesignOverrides[] = [];
  const layer = Scorecard({
    sliders,
    value,
    onChange: (next) => changes.push(next),
  });
  if (!isValidElement<{ onChange: (next: Comments) => void }>(layer))
    throw new Error("The scorecard drew no comment layer.");
  layer.props.onChange(commented(value.comments, event));
  const [next] = changes;
  if (next === undefined) throw new Error("The scorecard kept the change.");
  return next;
}

test("a comment longer than the cap is saved cut to it, and still parses as design.overrides", () => {
  const events: CommentEvent[] = [
    {
      kind: "place",
      pin: {
        id: "p1",
        target: "friendly-authority/corners",
        label: "Very rounded corners",
        at: { x: 0.5, y: 0.5 },
      },
    },
    { kind: "type", words: "x".repeat(1200) },
    { kind: "save" },
  ];
  const empty: DesignOverrides = {
    inspiration: [],
    comments: { comments: [], writing: null },
  };
  const saved = events.reduce(send, empty);
  expect(DesignOverrides(saved)).not.toBeInstanceOf(type.errors);
  expect(saved.comments.comments[0]?.text).toHaveLength(COMMENT_MAX_LENGTH);
});

test("two scorecards on one page give their sections different ids", () => {
  const value: DesignOverrides = {
    inspiration: [],
    comments: { comments: [], writing: null },
  };
  const html = renderToStaticMarkup(
    <>
      <Scorecard sliders={sliders} value={value} />
      <Scorecard sliders={sliders} value={value} />
    </>,
  );
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
});

test("an inspiration card's quote is read by assistive tech, and a card's picture is not", () => {
  const quote = "It should feel handmade.";
  const html = renderToStaticMarkup(
    <Scorecard
      sliders={sliders}
      value={{
        inspiration: [
          {
            id: "handmade",
            source: "said",
            title: "Hand-drawn touches",
            from: "Step 2",
            quote,
          },
        ],
        comments: { comments: [], writing: null },
      }}
    />,
  );
  // Each card opens with its picture's panel.
  const panels = [
    ...html.matchAll(/<article data-slot="trait-card"><span([^>]*)>/g),
  ];
  const read = panels.filter(([, attributes]) => attributes === "");
  expect(panels).toHaveLength(13);
  expect(read).toHaveLength(1);
  const [panel] = read;
  expect(html.slice(panel?.index).split("</article>")[0]).toContain(quote);
});
