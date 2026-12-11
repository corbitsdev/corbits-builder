import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  TypeCard,
  type TypeCardProps,
} from "@plugins/designer/src/design-application/type-card.tsx";
import { OneCard, type OneCardProps } from "./choice-card.testing.tsx";
import { fontPairings } from "./design-themes.testing.ts";
import { storyWidth } from "./screen-story.tsx";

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
    specimen: {
      title: "Title",
      subtitle: "Subtitle",
      body: "Paragraph text that is easy to read.",
    },
    chosen: false,
    disabled: false,
    onChoose: fn(),
  },
  decorators: [storyWidth(176)],
} satisfies Meta<typeof TypeCardInStep>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Click the card to choose it. Click again to clear it. */
export const Default: Story = {};

/** Hi-fi frame 134:21. */
export const Selected: Story = {
  args: { chosen: true },
};

export const Disabled: Story = {
  args: { chosen: true, disabled: true },
};
