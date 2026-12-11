import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  ColorThemePicker,
  type ColorThemePickerProps,
} from "@plugins/designer/src/design-application/color-theme.tsx";
import { palettes } from "./design-themes.testing.ts";
import { ThemePreview } from "./theme-preview.testing.tsx";

type Palette = (typeof palettes)[number];

function InteractiveColorTheme(props: ColorThemePickerProps<Palette>) {
  const [selectedPaletteId, setSelectedPaletteId] = useState(
    props.selectedPaletteId,
  );
  return (
    <ColorThemePicker
      {...props}
      selectedPaletteId={selectedPaletteId}
      onSelectPalette={(id) => {
        setSelectedPaletteId(id);
        props.onSelectPalette?.(id);
      }}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/ColorTheme",
  component: InteractiveColorTheme,
  parameters: { layout: "padded" },
  args: {
    words: { label: "Colour themes", recommended: "Recommended" },
    palettes,
    selectedPaletteId: "linen",
    recommended: {
      id: "linen",
      reason: "Because you chose friendly and classic.",
    },
    onSelectPalette: fn(),
    disabled: false,
    renderPreview: (palette) => (
      <ThemePreview
        theme={palette.previewStyle}
        size="stage"
        decorative={false}
      />
    ),
  },
} satisfies Meta<typeof InteractiveColorTheme>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The chosen palette previewed live above the palettes. Pick another to preview it. */
export const Picker: Story = {};

/** Nothing chosen yet: no palette is ringed and there is nothing to preview. */
export const NothingChosen: Story = {
  args: { selectedPaletteId: null },
};

export const Disabled: Story = {
  args: { disabled: true },
};

/** In a pane as narrow as the room's, the preview and the cards fit its width. */
export const NarrowPane: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 480 }}>
        <Story />
      </div>
    ),
  ],
};
