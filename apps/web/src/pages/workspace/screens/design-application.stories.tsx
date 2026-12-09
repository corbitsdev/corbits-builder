import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import designer from "@plugins/designer/package.json";
import { screenPlacement } from "@corbits-builder/plugin";
import definition from "@plugins/designer/src/design-application/definition.ts";
import { GUIDED_START } from "@plugins/designer/src/design-application/guided.ts";
import {
  pairings,
  palettes,
} from "@plugins/designer/src/design-application/palettes-and-pairings.ts";
import View from "@plugins/designer/src/design-application/view.tsx";
import { InBox, useBoxPorts } from "../prompt/box-ports.tsx";
import { composer } from "../prompt/prompt-box.fixtures.ts";
import { RoomDockView } from "../prompt/prompt-box.view.tsx";
import { samplePage } from "./sample-page.testing.ts";
import { ScreenStory, storyScreen } from "./screen-story.tsx";

const screen = storyScreen(
  "@corbits-builder/designer design-application",
  designer.builder.actions["design-application"],
  { screen: definition, view: View, data: undefined },
);

// The screen in the plugin space with the prompt box beneath it, sharing the box as the room does,
// with `typed` in the box to start with.
function OverTheBox({
  typed = "",
  ...props
}: ComponentProps<typeof ScreenStory> & { typed?: string }) {
  const ports = useBoxPorts();
  const [text, setText] = useState(typed);
  return (
    <>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <InBox ports={ports} as="space">
          <ScreenStory {...props} />
        </InBox>
      </div>
      <div style={{ width: "min(560px, 100%)", margin: "0 auto" }}>
        <RoomDockView
          dock={{
            ...composer,
            text,
            onTextChange: setText,
            placeholder:
              screenPlacement(definition).promptBox?.reply ??
              composer.placeholder,
          }}
          ports={ports}
        />
      </div>
    </>
  );
}

const meta = {
  title: "Screens/Plugins/DesignerFlow/DesignApplication",
  component: ScreenStory,
  render: OverTheBox,
  parameters: { layout: "fullscreen" },
  args: {
    screen,
    state: "open",
    input: {},
    project: { "design.sample-html": samplePage },
    draft: { path: "quick", design: "corner-bakery" },
    output: { path: "quick", design: "corner-bakery" },
  },
  decorators: [
    (Story) => (
      <div
        style={{
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          padding: 16,
        }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The app's own sample page in each quick design, and the inspiration question in the box. */
export const Open: Story = {};

/** A design picked: the first way is chosen and the box shows the pick as a chip. */
export const Picked: Story = { args: { state: "chosen" } };

/** The person's own inspiration, typed in the box: Send takes the words as their ideas. */
export const OwnInspiration: Story = {
  args: { state: "chosen", draft: { path: "inspiration", design: "" } },
  render: (props) => (
    <OverTheBox {...props} typed="Warm and handmade, like example.com" />
  ),
};

export const Answered: Story = { args: { state: "answered" } };

const [, , sage] = palettes;
const [, clean] = pairings;
const MOVED = {
  ...GUIDED_START,
  sliders: {
    values: {
      "friendly-authority": 2,
      "playful-serious": 2,
      "young-mature": 2,
      "mass-elite": 2,
    },
  },
} as const;

/** Guided, first step: the four sliders at the starting points, Continue in the box. */
export const GuidedSliders: Story = {
  args: { state: "chosen", draft: GUIDED_START },
};

/** Guided, second step: what the sliders mean, with Looks right in the box. */
export const GuidedScorecard: Story = {
  args: { state: "chosen", draft: { ...MOVED, step: "scorecard" } },
};

/** Guided, color theme with nothing picked yet: no chip, so Send waits for a pick. */
export const GuidedColorNothingPicked: Story = {
  args: { state: "chosen", draft: { ...MOVED, step: "color", palette: "" } },
};

/** Guided, color theme picked: the sample page in the palette, its name as the chip. */
export const GuidedColor: Story = {
  args: {
    state: "chosen",
    draft: { ...MOVED, step: "color", palette: sage?.id },
  },
};

/** Guided, last step: a pairing picked over the picked palette; Send saves the set. */
export const GuidedTypography: Story = {
  args: {
    state: "chosen",
    draft: {
      ...MOVED,
      step: "typography",
      palette: sage?.id,
      pairing: clean?.id,
    },
  },
};
