import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import {
  LayoutQuestion,
  type LayoutOption,
} from "@plugins/designer/src/decide-layout/layout-question.tsx";
import {
  LofiCardsScreen,
  LofiSidebarListScreen,
  LofiTableScreen,
  LofiTopBarListScreen,
  type LofiNavigation,
} from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";
import { NO_COMMENTS } from "@corbits-builder/plugin-ui/comments";
import { storyWidth } from "./screen-story.tsx";

const navigationPick: LofiNavigation = "sidebar";

const words = {
  label: "Layout options",
  recommended: "Recommended",
  enlarge: (title: string) => `Enlarge ${title}`,
  back: "Back",
  commentOn: (title: string) => `Comment on ${title}`,
  pin: (number: number, title: string) =>
    `Comment ${String(number)} on ${title}`,
  comment: "Comment",
  cancel: "Cancel",
  remove: "Remove",
};

const navigationOptions: readonly LayoutOption[] = [
  {
    id: "sidebar",
    title: "Sidebar",
    description: "Shows every section at once, with room to add more.",
    diagram: <LofiSidebarListScreen />,
  },
  {
    id: "top-bar",
    title: "Top bar",
    description: "Leaves the full width of the screen for your content.",
    diagram: <LofiTopBarListScreen />,
  },
];

const dataPresentationOptions: readonly LayoutOption[] = [
  {
    id: "table",
    title: "Table",
    description: "Compare many orders at a glance and sort by any column.",
    diagram: <LofiTableScreen navigation={navigationPick} />,
  },
  {
    id: "cards",
    title: "Cards",
    description: "Easier to read and tap, especially on a phone.",
    diagram: <LofiCardsScreen navigation={navigationPick} />,
  },
];

function InteractiveLayoutQuestion(
  props: ComponentProps<typeof LayoutQuestion>,
) {
  const [selectedId, setSelectedId] = useState<string | null>(props.selectedId);
  const [comments, setComments] = useState(props.comments);
  return (
    <LayoutQuestion
      {...props}
      comments={comments}
      onComment={(next) => {
        setComments(next);
        props.onComment(next);
      }}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        props.onSelect?.(id);
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/LayoutQuestions",
  component: LayoutQuestion,
  render: (args) => <InteractiveLayoutQuestion {...args} />,
  parameters: { layout: "padded" },
  args: {
    onSelect: fn(),
    comments: NO_COMMENTS,
    onComment: fn(),
  },
} satisfies Meta<typeof LayoutQuestion>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Hi-fi frame 105:281, drawn with Lo-fi kit screens. */
export const Navigation: Story = {
  args: {
    words: { ...words, label: "Navigation layout" },
    options: navigationOptions,
    selectedId: navigationPick,
    recommended: {
      id: "sidebar",
      reason:
        "Because you already have four sections, and adding one or two more could run out of room across the top.",
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    const enlarge = canvas.getByRole("button", { name: "Enlarge Top bar" });
    await userEvent.click(enlarge);
    await expect(canvas.getByRole("region", { name: "Top bar" })).toBeVisible();
    await expect(canvas.queryByRole("radiogroup")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByRole("region", { name: "Top bar" })).toBeNull();
    await waitFor(() => expect(enlarge).toHaveFocus());
    await userEvent.click(enlarge);
    // The room's close is the only X, so the enlarged option is left by going back.
    await expect(canvas.queryByRole("button", { name: /close/i })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(enlarge).toHaveFocus());
    await expect(canvas.getByRole("radio", { name: "Sidebar" })).toBeChecked();
    await expect(args.onSelect).not.toHaveBeenCalled();
  },
};

/** Hi-fi frame 105:485, drawn with Lo-fi kit screens. */
export const DataPresentation: Story = {
  args: {
    words: { ...words, label: "Record presentation" },
    options: dataPresentationOptions,
    selectedId: "cards",
    recommended: {
      id: "cards",
      reason:
        "Because counter staff will mostly check orders on their phones, where cards are a little easier to tap.",
    },
  },
};

/** Neither option is ringed, but one stays recommended. */
export const NothingChosen: Story = {
  args: {
    ...Navigation.args,
    selectedId: null,
  },
};

/** In a pane as narrow as the room's, the options stack. */
export const NarrowPane: Story = {
  args: Navigation.args,
  decorators: [storyWidth(480)],
};
