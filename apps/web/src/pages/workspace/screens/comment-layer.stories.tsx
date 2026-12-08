import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, waitFor, within } from "storybook/test";
import { CommentBox, CommentPin } from "@corbits-builder/plugin-ui/comment";
import {
  CommentArea,
  CommentLayer,
  type CommentWords,
} from "@corbits-builder/plugin-ui/comment-layer";
import type { Comment } from "@corbits-builder/plugin-ui/comments";
import { writeComment } from "./comment-layer.testing.ts";

const words: CommentWords = {
  commentOn: (label) => `Comment on ${label}`,
  pin: (number, label) => `Comment ${String(number)} on ${label}`,
  comment: "Comment",
  cancel: "Cancel",
};

const placed: Comment[] = [
  {
    id: "header",
    target: "header",
    label: "Header",
    at: { x: 0.18, y: 0.5 },
    text: "Make the bakery's name bigger",
  },
  {
    id: "photo",
    target: "photo",
    label: "Photo",
    at: { x: 0.62, y: 0.3 },
    text: "A photo of the loaves, not the shop",
  },
  {
    id: "photo-corner",
    target: "photo",
    label: "Photo",
    at: { x: 0.2, y: 0.82 },
    text: "Round these corners",
  },
];

const block = (height: number, tone: string) => ({
  height,
  borderRadius: 12,
  background: tone,
});

/**
 * Any content takes comments: a CommentLayer around it, and a CommentArea around each part a
 * comment can be on. The story keeps the comments as a screen's draft would.
 */
function Page({
  width,
  start = [],
  disabled = false,
}: {
  width: number;
  start?: Comment[];
  disabled?: boolean;
}) {
  const [comments, setComments] = useState<Comment[]>(start);
  return (
    <CommentLayer
      comments={comments}
      onComments={setComments}
      words={words}
      disabled={disabled}
    >
      <div
        style={{
          display: "grid",
          gap: 16,
          maxWidth: width,
          margin: "0 auto",
          padding: "48px 24px 240px",
        }}
      >
        <CommentArea target="header" label="Header">
          <div
            style={{
              ...block(64, "var(--wb-muted)"),
              display: "flex",
              alignItems: "center",
              padding: "0 20px",
              fontWeight: 600,
            }}
          >
            Sourdough & Co.
          </div>
        </CommentArea>
        <CommentArea target="photo" label="Photo">
          <div style={block(220, "var(--wb-border)")} />
        </CommentArea>
        <CommentArea target="intro" label="Intro">
          <p style={{ margin: 0, padding: 12, lineHeight: 1.6 }}>
            Fresh loaves every morning from six. Order by nine the night before
            and we will keep yours warm by the till.
          </p>
        </CommentArea>
      </div>
    </CommentLayer>
  );
}

const meta = {
  title: "Components/Plugin UI/Comments",
  component: Page,
  parameters: { layout: "fullscreen" },
  args: { width: 720 },
  argTypes: {
    width: { control: { type: "range", min: 320, max: 1040, step: 20 } },
  },
} satisfies Meta<typeof Page>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Move the mouse over a part: it gets a blue outline and the cursor becomes the white pin. Click
 * anywhere on it to place a comment there.
 */
export const OnAnyPart: Story = {};

/** A click places the pin at that spot; Comment numbers it. */
export const PlacingAComment: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await writeComment(canvasElement, userEvent, {
      name: words.commentOn("Photo"),
      at: { x: 0.4, y: 0.6 },
      words: "A photo of the loaves",
    });
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: words.comment }));
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: words.pin(1, "Photo") }),
      ).toBeVisible(),
    );
  },
};

/** Numbered in the order placed, several on one part. */
export const PlacedComments: Story = {
  args: { start: placed },
};

/** A placed pin opens its comment again, to change its words. */
export const OpeningAComment: Story = {
  args: { start: placed },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: words.pin(2, "Photo") }),
    );
    await expect(
      canvas.getByRole("textbox", { name: words.commentOn("Photo") }),
    ).toHaveValue(placed[1]!.text);
  },
};

/** Near the right edge the box moves left, so it stays on the page. */
export const NearTheEdge: Story = {
  args: { start: placed, width: 360 },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: words.pin(2, "Photo"),
      }),
    );
  },
};

/** While an answer is on its way, pins show but nothing takes a comment. */
export const Disabled: Story = {
  args: { start: placed, disabled: true },
};

/** The pin in each state the hi-fi gym draws, and the box empty and with words. */
export const Parts: Story = {
  render: () => (
    <div style={{ display: "grid", gap: 40, padding: 48 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 40 }}>
        {[1, 2, 9, 12].map((number) => (
          <CommentPin
            key={number}
            state="placed"
            number={number}
            label={`Comment ${String(number)}`}
            onClick={() => undefined}
          />
        ))}
        <CommentPin
          state="open"
          number={1}
          label="Open"
          onClick={() => undefined}
        />
        <CommentPin state="new" label="New" />
        <CommentPin state="placing" label="Placing" />
      </div>
      <div style={{ display: "flex", gap: 24 }}>
        <CommentBox
          value=""
          onChange={() => undefined}
          onSave={() => undefined}
          onCancel={() => undefined}
          label="Empty"
          save={words.comment}
          cancel={words.cancel}
        />
        <CommentBox
          value="Can each order show its pickup time here?"
          onChange={() => undefined}
          onSave={() => undefined}
          onCancel={() => undefined}
          label="With words"
          save={words.comment}
          cancel={words.cancel}
        />
      </div>
    </div>
  ),
};
