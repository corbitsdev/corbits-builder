import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  LayoutExpand,
  LayoutOptionCard,
  type LayoutOptionCardProps,
} from "@plugins/designer/src/decide-layout/layout-option-card.tsx";
import { LofiSidebarListScreen } from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";

function LayoutOptionCardInStep({
  chosen,
  disabled,
  onChoose,
  onExpand,
  ...card
}: LayoutOptionCardProps &
  OneCardProps & { onExpand?: (() => void) | undefined }) {
  return (
    <OneCard
      label={card.title}
      size="large"
      chosen={chosen}
      disabled={disabled}
      onChoose={onChoose}
      beside={
        card.expandable === true ? (
          <LayoutExpand
            label={`Enlarge ${card.title}`}
            disabled={disabled}
            onExpand={onExpand}
          />
        ) : undefined
      }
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
    expandable: true,
    chosen: false,
    disabled: false,
    onChoose: fn(),
    onExpand: fn(),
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

/** Without a way to enlarge the diagram. */
export const NoExpand: Story = {
  args: { expandable: false },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
