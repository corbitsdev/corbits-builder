import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  TypeCard,
  type TypeCardProps,
} from "@plugins/designer/src/design-application/type-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { fontPairings } from "./design-themes.testing.ts";

const warmClassic = fontPairings[0];

function TypeCardInStep({
  chosen,
  disabled,
  onChoose,
  ...card
}: TypeCardProps & OneCardProps) {
  return (
    <OneCard
      label={card.name}
      size="small"
      chosen={chosen}
      disabled={disabled}
      onChoose={onChoose}
    >
      <TypeCard {...card} />
    </OneCard>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/TypeCard",
  component: TypeCardInStep,
  parameters: { layout: "padded" },
  args: {
    name: warmClassic.name,
    fontsLabel: warmClassic.fontsLabel,
    headingFont: warmClassic.headingFont,
    bodyFont: warmClassic.bodyFont,
    headingWeight: warmClassic.headingWeight,
    headingLineHeight: warmClassic.headingLineHeight,
    bodyLineHeight: warmClassic.bodyLineHeight,
    specimen: {
      title: "Title",
      subtitle: "Subtitle",
      body: "Paragraph text that is easy to read.",
    },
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
} satisfies Meta<typeof TypeCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click to choose the card, and again to let it go. */
export const Default: Story = {};

/** Chosen (Hi-fi 134:21). */
export const Selected: Story = {
  args: { chosen: true },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
