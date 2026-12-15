import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { Button } from "../../components/ui/components.tsx";
import { wording } from "../../config.ts";
import { CommentCard, type CommentState } from "./comment-card.tsx";

const text = wording.comments;

const LONG_COMMENT =
  "Some regulars text their order to the counter, and a few walk in and order at the till. Should both of those count as orders too, and land in the same list as the phone ones? Otherwise a Saturday still has three places to check.";

const meta = {
  title: "Components/Workspace/Comments/CommentCard",
  component: CommentCard,
  args: {
    state: "saved",
    comment: "Mention text and walk-in orders too",
    onSave: fn(),
    onCancel: fn(),
    onEdit: fn(),
    onDelete: fn(),
  },
} satisfies Meta<typeof CommentCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Writing: Story = { args: { state: "writing" } };

export const WritingEmpty: Story = { args: { state: "writing", comment: "" } };

export const Saved: Story = {};

export const Paired: Story = { args: { paired: true } };

export const LongComment: Story = { args: { comment: LONG_COMMENT } };

export const LongDraft: Story = {
  args: { state: "writing", comment: LONG_COMMENT },
};

export const Saving: Story = { args: { state: "writing", saving: true } };

export const SaveFailed: Story = {
  args: { state: "writing", saveFailed: true },
};

export const EnterSaves: Story = {
  args: { state: "writing", comment: "" },
  play: async ({ args, canvas, userEvent }) => {
    const field = canvas.getByRole("textbox", { name: text.field });
    await userEvent.click(field);
    await userEvent.keyboard("Mention text orders{Shift>}{Enter}{/Shift}");
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.keyboard("and walk-in{Enter}");
    await expect(args.onSave).toHaveBeenCalledWith(
      "Mention text orders\nand walk-in",
    );
  },
};

export const EscapeCancels: Story = {
  args: { state: "writing" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("textbox", { name: text.field }));
    await userEvent.keyboard("{Escape}");
    await expect(args.onCancel).toHaveBeenCalled();
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

export const Interactive: Story = {
  render: function Render(args) {
    const [state, setState] = useState<CommentState | null>("writing");
    const [comment, setComment] = useState("");
    if (state === null)
      return (
        <Button onClick={() => setState("writing")}>{text.placeholder}</Button>
      );
    return (
      <CommentCard
        {...args}
        state={state}
        comment={comment}
        onSave={(words) => {
          setComment(words);
          setState("saved");
        }}
        onCancel={() => setState(comment === "" ? null : "saved")}
        onEdit={() => setState("writing")}
        onDelete={() => setState(null)}
      />
    );
  },
};

export const SavedDark: Story = { globals: { mode: "dark" } };
