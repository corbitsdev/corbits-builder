import type { Meta, StoryObj } from "@storybook/react-vite";
import designer from "@plugins/designer/package.json";
import definition from "@plugins/designer/src/design-application/definition.ts";
import { GUIDED_START } from "@plugins/designer/src/design-application/guided.ts";
import {
  pairings,
  palettes,
} from "@plugins/designer/src/design-application/palettes-and-pairings.ts";
import View from "@plugins/designer/src/design-application/view.tsx";
import { OverTheBox } from "./over-the-box.testing.tsx";
import { fullHeight, ScreenStory, storyScreen } from "./screen-story.tsx";

const screen = storyScreen(
  "@corbits-builder/designer design-application",
  designer.builder.actions["design-application"],
  { screen: definition, view: View, data: undefined },
);

const meta = {
  title: "Screens/Plugins/DesignerFlow/DesignApplication",
  component: ScreenStory,
  render: OverTheBox,
  parameters: { layout: "fullscreen" },
  args: {
    screen,
    state: "open",
    input: {},
    project: {},
    draft: { path: "quick", design: "quiet" },
    output: { path: "quick", design: "quiet" },
  },
  decorators: [fullHeight],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each quick design shows the preview page, and the box asks for inspiration. */
export const Open: Story = {};

/** The first way is chosen, and the box shows the pick as a chip. */
export const Picked: Story = { args: { state: "chosen" } };

/** Send takes the words typed in the box as the person's ideas. */
export const OwnInspiration: Story = {
  args: { state: "chosen", draft: { path: "inspiration", design: "" } },
  render: (props) => (
    <OverTheBox {...props} typed="Warm and handmade, like example.com" />
  ),
};

/** While the answer is on its way, the whole screen is inert. */
export const Sending: Story = { args: { state: "sending" } };
/** One sentence shows above the actions, and the choice stays. */
export const Refused: Story = { args: { state: "refused" } };
export const Answered: Story = { args: { state: "answered" } };
export const Replied: Story = { args: { state: "replied" } };
export const Closed: Story = { args: { state: "closed" } };
/** This interface has no view for the screen. */
export const NotInstalled: Story = { args: { state: "missing" } };

const [, , glass] = palettes;
const [, , , , , consoleFonts] = pairings;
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

/** The four sliders start at the suggested points, with Continue in the box. */
export const GuidedSliders: Story = {
  args: { state: "chosen", draft: GUIDED_START },
};

/** What the sliders mean, with Looks right in the box. */
export const GuidedScorecard: Story = {
  args: { state: "chosen", draft: { ...MOVED, step: "scorecard" } },
};

/** No chip shows, so Send waits for a pick. */
export const GuidedColorNothingPicked: Story = {
  args: { state: "chosen", draft: { ...MOVED, step: "color", palette: "" } },
};

/** The sample shows in the palette, and the chip shows its name. */
export const GuidedColor: Story = {
  args: {
    state: "chosen",
    draft: { ...MOVED, step: "color", palette: glass?.id },
  },
};

/** The person picked a pairing over the palette. Send saves the set. */
export const GuidedTypography: Story = {
  args: {
    state: "chosen",
    draft: {
      ...MOVED,
      step: "typography",
      palette: glass?.id,
      pairing: consoleFonts?.id,
    },
  },
};
