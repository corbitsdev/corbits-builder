import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  QuickDesignCard,
  type QuickDesignCardProps,
} from "@plugins/designer/src/design-application/quick-design-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { themeStyles } from "./design-themes.testing.ts";
import { ThemePreview } from "./theme-preview.testing.tsx";

function QuickDesignCardInStep({
  chosen,
  disabled,
  onChoose,
  ...card
}: QuickDesignCardProps & OneCardProps) {
  return (
    <OneCard
      label={card.name}
      chosen={chosen}
      disabled={disabled}
      onChoose={onChoose}
    >
      <QuickDesignCard {...card} />
    </OneCard>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/QuickDesignCard",
  component: QuickDesignCardInStep,
  parameters: { layout: "padded" },
  args: {
    name: "Corner bakery",
    preview: <ThemePreview theme={themeStyles.cornerBakery} size="card" />,
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 296 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof QuickDesignCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click to choose the card, and again to let it go. */
export const Default: Story = {};

/** Chosen (Hi-fi component 134:4). */
export const Selected: Story = {
  args: { chosen: true },
};

/** A dark design ("Early shift"). */
export const DarkTheme: Story = {
  args: {
    name: "Early shift",
    preview: <ThemePreview theme={themeStyles.earlyShift} size="card" />,
  },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
