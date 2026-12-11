import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import { CommentBox, CommentPin } from "@corbits-builder/plugin-ui/comment";
import {
  CommentArea,
  CommentLayer,
  type CommentWords,
} from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  type Comment,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import { writeComment } from "./comment-layer.testing.ts";

const words: CommentWords = {
  commentOn: (label) => `Comment on ${label}`,
  pin: (number, label) => `Comment ${String(number)} on ${label}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Delete",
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

const withPlaced: Comments = { comments: placed, writing: null };

const block = (height: number, tone: string) => ({
  height,
  borderRadius: 12,
  background: tone,
});

/**
 * Any content takes comments: a CommentLayer around it, and a CommentArea around each part a
 * comment can be on. The story's state stands in for a screen's draft: the comments and any
 * words not yet saved.
 */
function Page({
  width,
  start = NO_COMMENTS,
  disabled = false,
}: {
  width: number;
  start?: Comments;
  disabled?: boolean;
}) {
  const [value, setValue] = useState<Comments>(start);
  return (
    <div style={{ maxWidth: width, margin: "0 auto", padding: "48px 24px" }}>
      <CommentLayer
        value={value}
        onChange={setValue}
        words={words}
        disabled={disabled}
      >
        <div style={{ display: "grid", gap: 16 }}>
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
              Fresh loaves every morning from six. Order by nine the night
              before and we will keep yours warm by the till.
            </p>
          </CommentArea>
        </div>
      </CommentLayer>
    </div>
  );
}

/** A screen whose answer goes out while the pointer is still over one of its parts. */
function Sending() {
  const [sending, setSending] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setSending(true)}>
        Send
      </button>
      <Page width={720} start={withPlaced} disabled={sending} />
    </>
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

/** A click places the pin at that spot; Comment numbers it, and the pin keeps the focus. */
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
      ).toHaveFocus(),
    );
  },
};

/** Numbered in the order placed, several on one part. */
export const PlacedComments: Story = {
  args: { start: withPlaced },
};

/** A placed pin opens its comment again, to change its words. */
export const OpeningAComment: Story = {
  args: { start: withPlaced },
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

/** Pressing an open pin again closes its comment. */
export const ClosingFromItsPin: Story = {
  args: { start: withPlaced },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const pin = canvas.getByRole("button", { name: words.pin(2, "Photo") });
    await userEvent.click(pin);
    await expect(pin).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(pin);
    await expect(canvas.queryByRole("textbox")).toBeNull();
    await expect(pin).toHaveAttribute("aria-expanded", "false");
  },
};

/**
 * An opened comment can be deleted; the pins after it move up a number, and the part it was on
 * takes the focus.
 */
export const DeletingAComment: Story = {
  args: { start: withPlaced },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: words.pin(2, "Photo") }),
    );
    await userEvent.click(canvas.getByRole("button", { name: words.remove }));
    await waitFor(() =>
      expect(
        canvas.queryByRole("button", { name: words.pin(3, "Photo") }),
      ).toBeNull(),
    );
    await expect(
      canvas.getByRole("button", { name: words.pin(2, "Photo") }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: words.commentOn("Photo") }),
    ).toHaveFocus();
  },
};

/**
 * Words written but not yet saved belong to the screen's draft, so they are still in the box when
 * the person comes back to it.
 */
export const WordsNotYetSaved: Story = {
  args: {
    start: {
      comments: placed,
      writing: {
        kind: "new",
        pin: {
          id: "intro",
          target: "intro",
          label: "Intro",
          at: { x: 0.7, y: 0.4 },
        },
        words: "Say when the shop opens on Sund",
      },
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("textbox", {
        name: words.commentOn("Intro"),
      }),
    ).toHaveValue("Say when the shop opens on Sund");
  },
};

/**
 * In a pane narrower than the box, the box shrinks to the pane's width and moves left, so its
 * right edge never passes the pane's, also when the pane narrows with the box open.
 */
export const NearTheEdge: Story = {
  args: { start: withPlaced, width: 360 },
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: words.pin(2, "Photo"),
      }),
    );
    const layer = canvasElement.querySelector('[data-slot="comment-layer"]');
    const box = canvasElement.querySelector('[data-slot="comment-box"]');
    const pane = layer?.parentElement;
    if (layer === null || box === null || !(pane instanceof HTMLElement))
      throw new Error("No box opened");
    const inside = () =>
      waitFor(() =>
        expect(box.getBoundingClientRect().right).toBeLessThanOrEqual(
          layer.getBoundingClientRect().right + 0.5,
        ),
      );
    await inside();
    pane.style.maxWidth = "280px";
    await inside();
  },
};

/** A spot with no room under it inside the layer opens its box above the pin. */
export const NearTheBottom: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await writeComment(canvasElement, userEvent, {
      name: words.commentOn("Intro"),
      at: { x: 0.3, y: 0.9 },
      words: "Say when the shop opens",
    });
    const layer = canvasElement.querySelector('[data-slot="comment-layer"]');
    const box = canvasElement.querySelector('[data-slot="comment-box"]');
    const pin = canvasElement.querySelector('[data-state="new"]');
    if (layer === null || box === null || pin === null)
      throw new Error("No box opened");
    await waitFor(() =>
      expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        pin.getBoundingClientRect().top,
      ),
    );
    await expect(box.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      layer.getBoundingClientRect().top,
    );
  },
};

/** A pen that hovers moves the pin as a mouse does. */
export const UnderAPen: Story = {
  play: async ({ canvasElement }) => {
    const surface = within(canvasElement).getByRole("button", {
      name: words.commentOn("Photo"),
    });
    const bounds = surface.getBoundingClientRect();
    fireEvent.pointerMove(surface, {
      pointerType: "pen",
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
    });
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-state="placing"]'),
      ).not.toBeNull(),
    );
  },
};

/** A click on a part that has collapsed to no height still places a pin the draft can keep. */
export const OnACollapsedPart: Story = {
  play: async ({ canvasElement }) => {
    const surface = within(canvasElement).getByRole("button", {
      name: words.commentOn("Photo"),
    });
    const area = surface.parentElement;
    if (area === null) throw new Error("No area");
    area.style.height = "0";
    area.style.overflow = "hidden";
    const bounds = surface.getBoundingClientRect();
    fireEvent.click(surface, {
      detail: 1,
      clientX: bounds.left,
      clientY: bounds.top,
    });
    const pin = await waitFor(() => {
      const placed = canvasElement.querySelector('[data-state="new"]');
      if (placed === null) throw new Error("No pin placed");
      return placed;
    });
    await expect(pin.parentElement?.style.top).toBe("8%");
  },
};

/** While an answer is on its way, pins show but nothing takes a comment. */
export const Disabled: Story = {
  args: { start: withPlaced, disabled: true },
};

/** An answer that goes out under the pointer takes the outline and the pin cursor with it. */
export const SentUnderThePointer: Story = {
  render: () => <Sending />,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const surface = canvas.getByRole("button", {
      name: words.commentOn("Photo"),
    });
    const bounds = surface.getBoundingClientRect();
    await userEvent.pointer({
      target: surface,
      coords: {
        clientX: bounds.left + bounds.width / 2,
        clientY: bounds.top + bounds.height / 2,
      },
    });
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-pointed]")).not.toBeNull(),
    );
    // A scripted click, which leaves the pointer over the photo as the answer goes out.
    fireEvent.click(canvas.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-pointed]")).toBeNull(),
    );
    await expect(
      canvasElement.querySelector('[data-state="placing"]'),
    ).toBeNull();
  },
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
