import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ColorThemePicker } from "@plugins/designer/src/design-application/color-theme.tsx";
import { samplePalettes } from "./designer-flow.testing.ts";

function InteractiveColorTheme(props: ComponentProps<typeof ColorThemePicker>) {
  const [selectedPaletteId, setSelectedPaletteId] = useState(
    props.selectedPaletteId,
  );
  return (
    <ColorThemePicker
      {...props}
      selectedPaletteId={selectedPaletteId}
      onSelectPalette={(id) => {
        setSelectedPaletteId(id);
        props.onSelectPalette(id);
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/ColorTheme",
  component: ColorThemePicker,
  render: (args) => <InteractiveColorTheme {...args} />,
  parameters: { layout: "padded" },
  args: {
    palettes: samplePalettes,
    selectedPaletteId: "linen",
    recommendedPaletteId: "linen",
    recommendedReason: "Because you chose friendly and classic.",
    onSelectPalette: fn(),
    disabled: false,
  },
} satisfies Meta<typeof ColorThemePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Live app preview composed with five `ThemeCard`s and `RecommendedBox`. Tap any palette to preview it live. */
export const Picker: Story = {};
