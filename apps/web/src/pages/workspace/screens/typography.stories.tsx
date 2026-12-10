import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TypographyPicker } from "@plugins/designer/src/design-application/typography.tsx";
import { fontPairings, palettes } from "./design-themes.testing.ts";
import { storyWidth } from "./screen-story.tsx";
import { ThemePreview } from "./theme-preview.testing.tsx";

function InteractiveTypography(props: ComponentProps<typeof TypographyPicker>) {
  const [selectedPairingId, setSelectedPairingId] = useState(
    props.selectedPairingId,
  );
  const chosen = props.pairings.find(
    (pairing) => pairing.id === selectedPairingId,
  );
  let renderPreview: (() => ReturnType<typeof ThemePreview>) | undefined;
  if (chosen !== undefined) {
    renderPreview = () => (
      <ThemePreview
        theme={{
          ...palettes[0].previewStyle,
          fontHeading: chosen.headingFont,
          fontBody: chosen.bodyFont,
          fontWeightHeading: chosen.headingWeight,
        }}
        size="stage"
        decorative={false}
      />
    );
  }
  return (
    <TypographyPicker
      {...props}
      selectedPairingId={selectedPairingId}
      onSelectPairing={(id) => {
        setSelectedPairingId(id);
        props.onSelectPairing?.(id);
      }}
      renderPreview={renderPreview}
    />
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/Typography",
  component: TypographyPicker,
  render: (args) => <InteractiveTypography {...args} />,
  parameters: { layout: "padded" },
  args: {
    words: {
      label: "Typography pairings",
      recommended: "Recommended",
      row: { previous: "Show earlier options", next: "Show more options" },
      specimen: {
        title: "Title",
        subtitle: "Subtitle",
        body: "Paragraph text that is easy to read.",
      },
    },
    pairings: fontPairings,
    selectedPairingId: "quiet",
    recommended: {
      id: "quiet",
      reason: "Goes with your colors in the Quiet design.",
    },
    onSelectPairing: fn(),
    disabled: false,
  },
} satisfies Meta<typeof TypographyPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Choose another pairing to preview it above the pairings. */
export const Picker: Story = {};

/** Nothing chosen yet: no pairing is ringed and there is nothing to preview. */
export const NothingChosen: Story = {
  args: { selectedPairingId: null },
};

export const Disabled: Story = {
  args: { disabled: true },
};

/** In a pane as narrow as the room's, the preview and the cards fit its width. */
export const NarrowPane: Story = {
  decorators: [storyWidth(480)],
};
