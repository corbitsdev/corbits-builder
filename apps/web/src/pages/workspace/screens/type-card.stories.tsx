import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TypeCard } from "@plugins/designer/src/design-application/type-card.tsx";
import { sampleFontPairings } from "./designer-flow.testing.ts";

const warmClassic = sampleFontPairings[0]!;

function InteractiveTypeCard(props: ComponentProps<typeof TypeCard>) {
  const [selected, setSelected] = useState(props.selected);
  return (
    <TypeCard
      {...props}
      selected={selected}
      onSelect={() => {
        setSelected((current) => !current);
        props.onSelect();
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/TypeCard",
  component: TypeCard,
  render: (args) => <InteractiveTypeCard {...args} />,
  parameters: { layout: "padded" },
  args: {
    pairingId: warmClassic.id,
    name: warmClassic.name,
    fontsLabel: warmClassic.fontsLabel,
    headingFont: warmClassic.headingFont,
    bodyFont: warmClassic.bodyFont,
    headingWeight: warmClassic.headingWeight,
    headingLineHeight: warmClassic.headingLineHeight,
    bodyLineHeight: warmClassic.bodyLineHeight,
    selected: false,
    disabled: false,
    onSelect: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 176 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TypeCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Default single typography card. Click to toggle selection. */
export const Default: Story = {};

/** Hover state (Hi-fi 134:20). */
export const Hover: Story = {
  args: { visualState: "hover" },
};

/** Selected state (Hi-fi 134:21). */
export const Selected: Story = {
  args: { selected: true },
};

/** Disabled state. */
export const Disabled: Story = {
  args: { selected: true, disabled: true },
};
