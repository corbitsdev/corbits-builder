import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { QuickPick } from "@plugins/designer/src/design-application/quick-pick.tsx";
import { quickDesigns } from "./design-themes.testing.ts";
import { ThemePreview } from "./theme-preview.testing.tsx";

const designs = quickDesigns.map((design) => ({
  id: design.id,
  name: design.name,
  preview: <ThemePreview theme={design.theme} size="card" />,
}));

function InteractiveQuickPick(props: ComponentProps<typeof QuickPick>) {
  const [selectedDesignId, setSelectedDesignId] = useState<string | null>(
    props.selectedDesignId,
  );
  return (
    <QuickPick
      {...props}
      selectedDesignId={selectedDesignId}
      onSelectDesign={(id) => {
        setSelectedDesignId(id);
        props.onSelectDesign?.(id);
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/QuickPick",
  component: QuickPick,
  render: (args) => <InteractiveQuickPick {...args} />,
  parameters: { layout: "padded" },
  args: {
    words: { label: "Quick designs" },
    designs,
    selectedDesignId: null,
    onSelectDesign: fn(),
    disabled: false,
  },
} satisfies Meta<typeof QuickPick>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing chosen yet. Click a card to choose it, and again to let it go. */
export const Grid: Story = {};

export const Chosen: Story = {
  args: { selectedDesignId: "corner-bakery" },
};

export const Disabled: Story = {
  args: { selectedDesignId: "corner-bakery", disabled: true },
};

/** In a pane as narrow as the room's, the grid takes fewer columns and the arrow keys follow. */
export const NarrowPane: Story = {
  args: { selectedDesignId: "corner-bakery" },
  decorators: [
    (Story) => (
      <div style={{ width: 480 }}>
        <Story />
      </div>
    ),
  ],
};
