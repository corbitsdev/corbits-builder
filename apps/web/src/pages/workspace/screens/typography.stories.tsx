import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TypographyPicker } from "@plugins/designer/src/design-application/typography.tsx";
import { sampleFontPairings, sampleStyles } from "./designer-flow.testing.ts";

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
        props.onSelectPairing(id);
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
    pairings: sampleFontPairings,
    baseStyle: sampleStyles.cornerBakery,
    selectedPairingId: "warm-classic",
    recommendedPairingId: "warm-classic",
    recommendedReason:
      "Because a soft serif feels friendly and a plain sans is easy to scan.",
    onSelectPairing: fn(),
    disabled: false,
  },
} satisfies Meta<typeof TypographyPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Live app preview composed with five `TypeCard`s and `RecommendedBox`. Tap any pairing to preview it live. */
export const Picker: Story = {};
