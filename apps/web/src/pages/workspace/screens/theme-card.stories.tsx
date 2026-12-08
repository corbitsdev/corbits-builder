import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ThemeCard } from "@plugins/designer/src/design-application/theme-card.tsx";
import { samplePalettes } from "./designer-flow.testing.ts";

const linen = samplePalettes[0]!;
const night = samplePalettes[4]!;

function InteractiveThemeCard(props: ComponentProps<typeof ThemeCard>) {
  const [selected, setSelected] = useState(props.selected);
  return (
    <ThemeCard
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
  title: "Screens/Plugins/DesignerFlow/ThemeCard",
  component: ThemeCard,
  render: (args) => <InteractiveThemeCard {...args} />,
  parameters: { layout: "padded" },
  args: {
    paletteId: linen.id,
    name: linen.name,
    description: linen.description,
    swatches: linen.swatches,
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
} satisfies Meta<typeof ThemeCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Default single theme card. Click to toggle selection. */
export const Default: Story = {};

/** Hover state (Hi-fi 134:17). */
export const Hover: Story = {
  args: { visualState: "hover" },
};

/** Selected state (Hi-fi 134:18). */
export const Selected: Story = {
  args: { selected: true },
};

/** Dark palette card ("Night"). */
export const DarkPalette: Story = {
  args: {
    paletteId: night.id,
    name: night.name,
    description: night.description,
    swatches: night.swatches,
  },
};

/** Disabled state. */
export const Disabled: Story = {
  args: { selected: true, disabled: true },
};
