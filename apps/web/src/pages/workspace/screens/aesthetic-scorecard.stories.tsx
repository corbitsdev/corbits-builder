import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, waitFor, within } from "storybook/test";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { TraitGraphic } from "@plugins/designer/src/aesthetic/graphic.tsx";
import {
  STOPS,
  atStop,
  type AlsoCard,
  type CardComment,
  type Position,
} from "@plugins/designer/src/aesthetic/schema.ts";
import { Scorecard } from "@plugins/designer/src/aesthetic/scorecard.tsx";
import { text } from "@plugins/designer/src/aesthetic/text.ts";
import { TraitCard } from "@plugins/designer/src/aesthetic/trait-card.tsx";
import { SLIDERS } from "@plugins/designer/src/aesthetic/traits.ts";
import { also, comments, corners } from "./aesthetic-scorecard.testing.ts";
import { writeComment } from "./comment-layer.testing.ts";

type Args = {
  friendly: Position;
  playful: Position;
  classic: Position;
  everyday: Position;
  width: number;
  also: AlsoCard[];
  /** Comments already placed when the story opens. */
  placed: CardComment[];
  updated: string[];
  disabled: boolean;
};

// The scorecard keeps no comments of its own, so the story holds them as the screen's draft does.
function Page({
  friendly,
  playful,
  classic,
  everyday,
  width,
  also,
  placed,
  updated,
  disabled,
}: Args) {
  const [kept, setKept] = useState<Comments>({
    comments: placed,
    writing: null,
  });
  return (
    <div style={{ maxWidth: width, margin: "0 auto" }}>
      <Scorecard
        positions={{
          "friendly-authority": friendly,
          "playful-serious": playful,
          "classic-modern": classic,
          "everyday-specialist": everyday,
        }}
        also={also}
        updated={updated}
        comments={kept}
        onComments={setKept}
        disabled={disabled}
      />
    </div>
  );
}

const stop = { control: { type: "inline-radio" }, options: STOPS } as const;

const meta = {
  title: "Screens/Plugins/AestheticScorecard",
  component: Page,
  parameters: { layout: "fullscreen" },
  args: {
    friendly: 1,
    playful: 2,
    classic: 2,
    everyday: 2,
    width: 1040,
    also,
    placed: [],
    updated: [],
    disabled: false,
  },
  argTypes: {
    friendly: stop,
    playful: stop,
    classic: stop,
    everyday: stop,
    width: { control: { type: "range", min: 320, max: 1280, step: 20 } },
  },
} satisfies Meta<typeof Page>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * What the sliders mean, a section each, and what Builder took from the person's own words. Move a
 * slider's stop in the controls to change its section; click any spot on a card to comment there.
 */
export const Default: Story = {};

/** A click on a card places the pin there and opens the box below it. */
export const Commenting: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await writeComment(canvasElement, userEvent, {
      name: text.commentOn(corners.label),
      at: corners.at,
      words: corners.text,
    });
    await expect(
      within(canvasElement).getByRole("button", { name: text.comment }),
    ).toBeEnabled();
  },
};

/** Comments on cards in different sections, an Also card among them, numbered as placed. */
export const SeveralComments: Story = {
  args: { placed: comments },
};

/** A placed pin pressed opens its comment again, to change its words. */
export const OpeningAComment: Story = {
  args: { placed: comments },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: text.pin(1, corners.label) }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("textbox", { name: text.commentOn(corners.label) }),
      ).toHaveValue(corners.text),
    );
  },
};

/** A chip at the top takes the page to its section. */
export const ScrolledToASection: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: text.goTo("Everyday"),
      }),
    );
  },
};

/** While the answer is on its way, the pins show but no card takes a comment. */
export const Sending: Story = {
  args: { placed: comments, disabled: true },
};

/** The next round: the changed card says Updated. */
export const Revised: Story = {
  args: { updated: [corners.target] },
};

/** Nothing the person shared or said changes the design, so there is no Also section. */
export const NoAlsoCards: Story = {
  args: { also: [] },
};

/** Every slider at its other end: the right side leads each section. */
export const OtherEnds: Story = {
  args: { friendly: 4, playful: 3, classic: 4, everyday: 3 },
};

/** Two columns: a wide card takes a whole row. */
export const Narrow: Story = {
  args: { width: 560, placed: comments },
};

/** One column, as on a phone. */
export const Phone: Story = {
  args: { width: 360, placed: comments },
};

export const Dark: Story = {
  args: { placed: comments },
  globals: { mode: "dark" },
};

/** Every kind of card at every stop, a row per kind. */
export const AllCards: Story = {
  render: () => (
    <CommentLayer value={NO_COMMENTS} words={text}>
      <div style={{ display: "grid", gap: 24, padding: 32 }}>
        {SLIDERS.flatMap((slider) =>
          slider.kinds.map(({ kind, words }) => (
            <div
              key={kind}
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, 224px)",
                gap: 12,
              }}
            >
              {STOPS.map((position) => {
                const [title, not] = atStop(words, position);
                return (
                  <TraitCard
                    key={position}
                    target={`${kind}/${String(position)}`}
                    graphic={<TraitGraphic kind={kind} position={position} />}
                    title={title}
                    not={not}
                  />
                );
              })}
            </div>
          )),
        )}
      </div>
    </CommentLayer>
  ),
};
