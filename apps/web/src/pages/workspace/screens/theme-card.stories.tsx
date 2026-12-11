import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  ThemeCard,
  type ThemeCardProps,
} from "@plugins/designer/src/design-application/theme-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { palettes } from "./design-themes.testing.ts";

const linen = palettes[0];
const night = palettes[4];

function ThemeCardInStep({
  chosen,
  disabled,
  onChoose,
  ...card
}: ThemeCardProps & OneCardProps) {
  return (
    <OneCard
      label={card.name}
      size="small"
      chosen={chosen}
      disabled={disabled}
      onChoose={onChoose}
    >
      <ThemeCard {...card} />
    </OneCard>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/ThemeCard",
  component: ThemeCardInStep,
  parameters: { layout: "padded" },
  args: {
    name: linen.name,
    description: linen.description,
    swatches: linen.swatches,
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 176 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ThemeCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click to choose the card, and again to let it go. */
export const Default: Story = {};

/** Chosen (Hi-fi 134:18). */
export const Selected: Story = {
  args: { chosen: true },
};

/** A dark palette ("Night"). */
export const DarkPalette: Story = {
  args: {
    name: night.name,
    description: night.description,
    swatches: night.swatches,
  },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
