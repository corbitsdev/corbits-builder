import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { QuickPick } from "@plugins/designer/src/design-application/quick-pick.tsx";
import { ThemePreview } from "@plugins/designer/src/design-application/theme-preview.tsx";
import { sampleQuickDesigns } from "./designer-flow.testing.ts";

const designs = sampleQuickDesigns.map((design) => ({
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
        props.onSelectDesign(id);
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
    designs,
    selectedDesignId: null,
    onSelectDesign: fn(),
    disabled: false,
  },
} satisfies Meta<typeof QuickPick>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Six-card grid composed from `QuickDesignCard`. Click any card to select or deselect. */
export const Grid: Story = {};
