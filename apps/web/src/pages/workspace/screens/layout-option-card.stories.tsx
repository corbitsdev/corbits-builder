import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { LayoutOptionCard } from "@plugins/designer/src/decide-layout/layout-option-card.tsx";
import { LofiSidebarListScreen } from "@plugins/designer/src/decide-layout/lofi-kit/index.tsx";

function InteractiveLayoutCard(props: ComponentProps<typeof LayoutOptionCard>) {
  const [selected, setSelected] = useState(props.selected);
  return (
    <LayoutOptionCard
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
  title: "Screens/Plugins/DesignerFlow/LayoutOptionCard",
  component: LayoutOptionCard,
  render: (args) => <InteractiveLayoutCard {...args} />,
  parameters: { layout: "padded" },
  args: {
    optionId: "sidebar",
    title: "Sidebar",
    description: "Shows every section at once, with room to add more.",
    diagram: <LofiSidebarListScreen />,
    selected: false,
    disabled: false,
    onSelect: fn(),
    onExpand: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 448 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LayoutOptionCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Default single layout option card. Click to toggle selection. */
export const Default: Story = {};

/** Hover state. */
export const Hover: Story = {
  args: { visualState: "hover" },
};

/** Selected state. */
export const Selected: Story = {
  args: { selected: true },
};

/** Disabled state. */
export const Disabled: Story = {
  args: { selected: true, disabled: true },
};
