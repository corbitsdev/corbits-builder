import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { QuickDesignCard } from "@plugins/designer/src/design-application/quick-design-card.tsx";
import { ThemePreview } from "@plugins/designer/src/design-application/theme-preview.tsx";
import { sampleStyles } from "./designer-flow.testing.ts";

function InteractiveCard(props: ComponentProps<typeof QuickDesignCard>) {
  const [selected, setSelected] = useState(props.selected);
  return (
    <QuickDesignCard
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
  title: "Screens/Plugins/DesignerFlow/QuickDesignCard",
  component: QuickDesignCard,
  render: (args) => <InteractiveCard {...args} />,
  parameters: { layout: "padded" },
  args: {
    designId: "corner-bakery",
    name: "Corner bakery",
    preview: <ThemePreview theme={sampleStyles.cornerBakery} size="card" />,
    selected: false,
    disabled: false,
    onSelect: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 296 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof QuickDesignCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Default single quick design card. Click to toggle selection. */
export const Default: Story = {};

/** Hover state (Hi-fi component 134:3). */
export const Hover: Story = {
  args: { visualState: "hover" },
};

/** Selected state (Hi-fi component 134:4). */
export const Selected: Story = {
  args: { selected: true },
};

/** Dark theme card preview ("Early shift"). */
export const DarkTheme: Story = {
  args: {
    designId: "early-shift",
    name: "Early shift",
    preview: <ThemePreview theme={sampleStyles.earlyShift} size="card" />,
  },
};

/** Disabled state. */
export const Disabled: Story = {
  args: { selected: true, disabled: true },
};
