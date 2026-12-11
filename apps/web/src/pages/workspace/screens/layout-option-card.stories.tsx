import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  LayoutOptionCard,
  type LayoutOptionCardProps,
} from "@plugins/designer/src/decide-layout/layout-option-card.tsx";
import { LofiSidebarListScreen } from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { storyWidth } from "./screen-story.tsx";

function LayoutOptionCardInStep({
  chosen,
  disabled,
  onChoose,
  ...card
}: LayoutOptionCardProps & OneCardProps) {
  return (
    <OneCard
      label={card.title}
      size="large"
      chosen={chosen}
      disabled={disabled}
      onChoose={onChoose}
    >
      <LayoutOptionCard {...card} />
    </OneCard>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/LayoutOptionCard",
  component: LayoutOptionCardInStep,
  parameters: { layout: "padded" },
  args: {
    title: "Sidebar",
    description: "Shows every section at once, with room to add more.",
    diagram: <LofiSidebarListScreen />,
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [storyWidth(448)],
} satisfies Meta<typeof LayoutOptionCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click the card to choose it. Click again to clear it. */
export const Default: Story = {};

export const Selected: Story = {
  args: { chosen: true },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
