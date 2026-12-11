import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  ThemeCard,
  type ThemeCardProps,
} from "@plugins/designer/src/design-application/theme-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { palettes } from "./design-themes.testing.ts";
import { storyWidth } from "./screen-story.tsx";

const quiet = palettes[0];
const colorField = palettes[4];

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
    name: quiet.name,
    description: quiet.description,
    swatches: quiet.swatches,
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [storyWidth(176)],
} satisfies Meta<typeof ThemeCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click the card to choose it. Click again to clear it. */
export const Default: Story = {};

/** Hi-fi frame 134:18. */
export const Selected: Story = {
  args: { chosen: true },
};

export const ColoredPage: Story = {
  args: {
    name: colorField.name,
    description: colorField.description,
    swatches: colorField.swatches,
  },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
