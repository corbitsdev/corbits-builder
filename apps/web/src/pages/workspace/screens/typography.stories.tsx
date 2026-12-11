import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TypographyPicker } from "@plugins/designer/src/design-application/typography.tsx";
import { fontPairings, themeStyles } from "./design-themes.testing.ts";
import { ThemePreview } from "./theme-preview.testing.tsx";

function InteractiveTypography(props: ComponentProps<typeof TypographyPicker>) {
  const [selectedPairingId, setSelectedPairingId] = useState(
    props.selectedPairingId,
  );
  return (
    <TypographyPicker
      {...props}
      selectedPairingId={selectedPairingId}
      onSelectPairing={(id) => {
        setSelectedPairingId(id);
        props.onSelectPairing?.(id);
      }}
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
      specimen: {
        title: "Title",
        subtitle: "Subtitle",
        body: "Paragraph text that is easy to read.",
      },
    },
    pairings: fontPairings,
    baseStyle: themeStyles.cornerBakery,
    selectedPairingId: "warm-classic",
    recommended: {
      id: "warm-classic",
      reason:
        "Because a soft serif feels friendly and a plain sans is easy to scan.",
    },
    onSelectPairing: fn(),
    disabled: false,
    renderPreview: (theme) => (
      <ThemePreview theme={theme} size="stage" decorative={false} />
    ),
  },
} satisfies Meta<typeof TypographyPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The preview, set in the chosen pairing, above the pairings. Choose another to see it set. */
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
  decorators: [
    (Story) => (
      <div style={{ width: 480 }}>
        <Story />
      </div>
    ),
  ],
};
