import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, within } from "storybook/test";
import { CommentLayer } from "@corbits-builder/plugin-ui/comment-layer";
import { NO_COMMENTS, type Comment } from "@corbits-builder/plugin-ui/comments";
import { TraitGraphic } from "@plugins/designer/src/aesthetic/graphic.tsx";
import {
  STOPS,
  atStop,
  type DesignOverrides,
  type InspirationCard,
  type Position,
} from "@plugins/designer/src/aesthetic/schema.ts";
import { Scorecard } from "@plugins/designer/src/aesthetic/scorecard.tsx";
import { text } from "@plugins/designer/src/aesthetic/text.ts";
import { TraitCard } from "@plugins/designer/src/aesthetic/trait-card.tsx";
import { SLIDERS } from "@plugins/designer/src/aesthetic/traits.ts";
import {
  comments,
  corners,
  inspiration,
} from "./aesthetic-scorecard.testing.ts";
import { writeComment } from "./comment-layer.testing.ts";

type Args = {
  friendly: Position;
  playful: Position;
  young: Position;
  mass: Position;
  width: number;
  inspiration: InspirationCard[];
  /** Comments already placed when the story opens. */
  placed: Comment[];
  disabled: boolean;
};

// The scorecard keeps nothing of its own, so the story holds its value as the design step will.
function Page({
  friendly,
  playful,
  young,
  mass,
  width,
  inspiration,
  placed,
  disabled,
}: Args) {
  const [value, setValue] = useState<DesignOverrides>({
    inspiration,
    comments: { comments: placed, writing: null },
  });
  return (
    <div style={{ maxWidth: width, margin: "0 auto" }}>
      <Scorecard
        sliders={{
          "friendly-authority": friendly,
          "playful-serious": playful,
          "young-mature": young,
          "mass-elite": mass,
        }}
        value={value}
        onChange={setValue}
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
    young: 3,
    mass: 2,
    width: 1040,
    inspiration,
    placed: [],
    disabled: false,
  },
  argTypes: {
    friendly: stop,
    playful: stop,
    young: stop,
    mass: stop,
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

/** A comment written on a card comes back to the step and is pinned there, numbered. */
export const Commenting: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await writeComment(canvasElement, userEvent, {
      name: text.commentOn(corners.label),
      at: corners.at,
      words: corners.text,
    });
    await userEvent.click(canvas.getByRole("button", { name: text.comment }));
    await expect(
      canvas.getByRole("button", { name: text.pin(1, corners.label) }),
    ).toBeVisible();
  },
};

/** Comments on cards in different sections, an inspiration card among them, numbered as placed. */
export const SeveralComments: Story = {
  args: { placed: comments },
};

/** A chip at the top takes the page to its section. */
export const ScrolledToASection: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: text.goTo("Mass appeal"),
      }),
    );
  },
};

/** While the step is being saved, the pins show but no card takes a comment. */
export const Sending: Story = {
  args: { placed: comments, disabled: true },
};

/** Nothing the person shared or said changes the design, so there is no inspiration section. */
export const NoInspirationCards: Story = {
  args: { inspiration: [] },
};

/** Every slider at its other end: the right side leads each section. */
export const OtherEnds: Story = {
  args: { friendly: 4, playful: 3, young: 1, mass: 3 },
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

/** Every card at every stop, a row per card. */
export const AllCards: Story = {
  render: () => (
    <CommentLayer value={NO_COMMENTS} words={text}>
      <div style={{ display: "grid", gap: 24, padding: 32 }}>
        {SLIDERS.flatMap((slider) =>
          slider.cards.map(({ stops }) => (
            <div
              key={stops[0].look.kind}
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, 224px)",
                gap: 12,
              }}
            >
              {STOPS.map((position) => {
                const { title, not, look } = atStop(stops, position);
                return (
                  <TraitCard
                    key={position}
                    target={`${look.kind}/${String(position)}`}
                    graphic={<TraitGraphic look={look} />}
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

/** Every card at every stop on the dark page. */
export const AllCardsDark: Story = {
  ...AllCards,
  globals: { mode: "dark" },
};
