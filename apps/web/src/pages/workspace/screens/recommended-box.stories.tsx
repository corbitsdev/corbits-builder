import type { Meta, StoryObj } from "@storybook/react-vite";
import { RecommendedBox } from "@plugins/designer/src/recommended-box.tsx";
import { storyWidth } from "./screen-story.tsx";

const meta = {
  title: "Screens/Plugins/DesignerFlow/RecommendedBox",
  component: RecommendedBox,
  parameters: { layout: "padded" },
  args: {
    label: "Recommended",
    reason: "Because you chose friendly and classic.",
  },
} satisfies Meta<typeof RecommendedBox>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Matches the Color Theme and Typography cards (Hi-fi 134:22). */
export const Compact: Story = {
  decorators: [storyWidth(176)],
};

/** Matches the Layout Question cards (Hi-fi 105:281). */
export const Wide: Story = {
  args: {
    reason:
      "Because you already have four sections, and adding one or two more could run out of room across the top.",
  },
  decorators: [storyWidth(448)],
};
