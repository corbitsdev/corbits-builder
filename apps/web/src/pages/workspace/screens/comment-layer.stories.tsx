import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  expect,
  fireEvent,
  waitFor,
  within,
  type userEvent,
} from "storybook/test";
import { CommentBox, CommentPin } from "@corbits-builder/plugin-ui/comment";
import {
  CommentArea,
  CommentLayer,
  type CommentWords,
} from "@corbits-builder/plugin-ui/comment-layer";
import {
  NO_COMMENTS,
  type Comment,
  type CommentPoint,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";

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

async function writeComment(
  canvasElement: HTMLElement,
  user: ReturnType<typeof userEvent.setup>,
  { name, at, text }: { name: string; at: CommentPoint; text: string },
) {
  const canvas = within(canvasElement);
  const surface = await canvas.findByRole("button", { name });
  const bounds = surface.getBoundingClientRect();
  await user.pointer({
    keys: "[MouseLeft]",
    target: surface,
    coords: {
      clientX: bounds.left + bounds.width * at.x,
      clientY: bounds.top + bounds.height * at.y,
    },
  });
  // Scripted keystrokes miss React's change tracking on a field that takes focus as it mounts.
  await fireEvent.change(canvas.getByRole("textbox", { name }), {
    target: { value: text },
  });
}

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

export const OnAnyPart: Story = {};

export const PlacingAComment: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await writeComment(canvasElement, userEvent, {
      name: words.commentOn("Photo"),
      at: { x: 0.4, y: 0.6 },
      text: "A photo of the loaves",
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

export const PlacedComments: Story = {
  args: { start: withPlaced },
};

export const OpeningAComment: Story = {
  args: { start: withPlaced },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: words.pin(2, "Photo") }),
    );
    await expect(
      canvas.getByRole("textbox", { name: words.commentOn("Photo") }),
    ).toHaveValue(placed[1]?.text);
  },
};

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

/** Later pins renumber, and the part the comment was on takes the focus. */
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

/** Unsaved words live in the screen's draft, so they survive a return. */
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

/** The box stays inside a pane narrower than itself, even as the pane narrows with it open. */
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

/** With no room under the pin, the box opens above it. */
export const NearTheBottom: Story = {
  play: async ({ canvasElement, userEvent }) => {
    await writeComment(canvasElement, userEvent, {
      name: words.commentOn("Intro"),
      at: { x: 0.3, y: 0.9 },
      text: "Say when the shop opens",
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

export const UnderAPen: Story = {
  play: async ({ canvasElement }) => {
    const surface = within(canvasElement).getByRole("button", {
      name: words.commentOn("Photo"),
    });
    const bounds = surface.getBoundingClientRect();
    await fireEvent.pointerMove(surface, {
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

/** A part collapsed to no height still takes a pin the draft can keep. */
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
    await fireEvent.click(surface, {
      detail: 1,
      clientX: bounds.left,
      clientY: bounds.top,
    });
    const pin = await waitFor(() => {
      const newPin = canvasElement.querySelector('[data-state="new"]');
      if (newPin === null) throw new Error("No pin placed");
      return newPin;
    });
    await expect(pin.parentElement?.style.top).toBe("8%");
  },
};

export const Disabled: Story = {
  args: { start: withPlaced, disabled: true },
};

/** An answer sent under the pointer clears the outline and the pin cursor. */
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
    // A scripted click leaves the pointer over the photo as the answer goes out.
    await fireEvent.click(canvas.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-pointed]")).toBeNull(),
    );
    await expect(
      canvasElement.querySelector('[data-state="placing"]'),
    ).toBeNull();
  },
};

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
