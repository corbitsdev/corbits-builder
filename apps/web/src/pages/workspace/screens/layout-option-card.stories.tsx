import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  LayoutOptionCard,
  type LayoutOptionCardProps,
} from "@plugins/designer/src/decide-layout/layout-option-card.tsx";
import { LofiSidebarListScreen } from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";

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
  decorators: [
    (Story) => (
      <div style={{ width: 448 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LayoutOptionCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click to choose the card, and again to let it go. */
export const Default: Story = {};

export const Selected: Story = {
  args: { chosen: true },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
