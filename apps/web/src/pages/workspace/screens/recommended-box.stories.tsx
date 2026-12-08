import type { Meta, StoryObj } from "@storybook/react-vite";
import { RecommendedBox } from "@plugins/designer/src/design-application/recommended-box.tsx";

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

/** Compact width matching Color Theme and Typography cards (Hi-fi 134:22). */
export const Compact: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 176 }}>
        <Story />
      </div>
    ),
  ],
};

/** Wider layout matching Layout Question cards (Hi-fi 105:281). */
export const Wide: Story = {
  args: {
    reason:
      "Because you already have four sections, and adding one or two more could run out of room across the top.",
  },
  decorators: [
    (Story) => (
      <div style={{ width: 448 }}>
        <Story />
      </div>
    ),
  ],
};
