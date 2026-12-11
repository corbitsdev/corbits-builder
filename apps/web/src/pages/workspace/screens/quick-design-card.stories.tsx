import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  QuickDesignCard,
  type QuickDesignCardProps,
} from "@plugins/designer/src/design-application/quick-design-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { quickDesignStyle } from "./design-themes.testing.ts";
import { storyWidth } from "./screen-story.tsx";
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
    name: "Quiet",
    preview: <ThemePreview theme={quickDesignStyle("quiet")} size="card" />,
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [storyWidth(296)],
} satisfies Meta<typeof QuickDesignCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click the card to choose it. Click again to clear it. */
export const Default: Story = {};

/** Hi-fi component 134:4. */
export const Selected: Story = {
  args: { chosen: true },
};

export const ColorField: Story = {
  args: {
    name: "Color field",
    preview: (
      <ThemePreview theme={quickDesignStyle("color-field")} size="card" />
    ),
  },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
