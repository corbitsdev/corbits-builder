import { fireEvent, within, type userEvent } from "storybook/test";
import type { CommentPoint } from "@corbits-builder/plugin-ui/comments";

type User = ReturnType<typeof userEvent.setup>;

/**
 * Clicks a comment area at a spot and writes in the box that opens. The area and its field share
 * one name, such as "Comment on Photo".
 */
export async function writeComment(
  canvasElement: HTMLElement,
  user: User,
  { name, at, words }: { name: string; at: CommentPoint; words: string },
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
  // Scripted keystrokes miss React's change tracking on a field that takes focus as it mounts;
  // a change event puts the words in as typing does.
  fireEvent.change(canvas.getByRole("textbox", { name }), {
    target: { value: words },
  });
}
