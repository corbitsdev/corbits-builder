import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect } from "storybook/test";
import {
  STOPS,
  startingValue,
} from "@plugins/designer/src/aesthetic/schema.ts";
import { AestheticSlider } from "@plugins/designer/src/aesthetic/slider.tsx";
import { AestheticStep } from "@plugins/designer/src/aesthetic/step.tsx";
import { AXES } from "@plugins/designer/src/aesthetic/traits.ts";

// The slider leaves its stop to whoever places it, so the story keeps the stop moved to.
function Slider(props: ComponentProps<typeof AestheticSlider>) {
  const [at, setAt] = useState(props.position);
  return <AestheticSlider {...props} position={at} onMove={setAt} />;
}

// The step does the same for all four sliders, starting each at its axis's start.
function Step(
  props: Omit<ComponentProps<typeof AestheticStep>, "value" | "onChange">,
) {
  const [value, setValue] = useState(() => startingValue(props.axes));
  return <AestheticStep {...props} value={value} onChange={setValue} />;
}

const friendly = AXES[0]!;

const meta = {
  title: "Screens/Plugins/AestheticSlider",
  component: Slider,
  args: {
    label: friendly.label,
    left: friendly.left,
    right: friendly.right,
    captions: friendly.captions,
    position: 2,
    disabled: false,
  },
  argTypes: {
    position: { control: { type: "inline-radio" }, options: STOPS },
    onMove: { table: { disable: true } },
  },
  // As wide as one card in Figma. The screen stories set their own width.
  parameters: { width: 436 },
  decorators: [
    (Story, { parameters }) => (
      <div style={{ maxWidth: parameters["width"] as number, padding: 24 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The four stops. Each side label is bolder the nearer the slider is to it. */
export const Stops: Story = {
  render: (args) => (
    <div style={{ display: "grid", gap: "var(--space-3)" }}>
      {STOPS.map((stop) => (
        <Slider key={stop} {...args} position={stop} />
      ))}
    </div>
  ),
};

/**
 * Tab reaches the slider and the arrow keys move it. The ring around the thumb shows only for a real
 * key press, so press Tab in the canvas to see it.
 */
export const Focus: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("slider")).toHaveFocus();
  },
};

/**
 * Held by the pointer: the thumb grows a little while it is dragged, and the slider keeps focus so
 * the arrow keys still move it.
 */
export const Dragging: Story = {
  play: async ({ canvas, userEvent }) => {
    const slider = await canvas.findByRole("slider");
    const track = slider.parentElement!;
    await userEvent.pointer({ keys: "[MouseLeft>]", target: track });
    await expect(track).toHaveAttribute("data-dragging");
    await expect(slider).toHaveFocus();
  },
};

/** While the answer is on its way, the slider can't be moved. */
export const Disabled: Story = { args: { disabled: true } };

/** Long sides wrap, and the card is as tall as its longest caption at every stop. */
export const LongWords: Story = {
  args: {
    label: "Warm, welcoming and neighbourly or Authoritative and institutional",
    left: "Warm, welcoming and neighbourly",
    right: "Authoritative and institutional",
    captions: [
      "Very rounded corners, a warm cream background, soft drop shadows, hand-drawn touches in empty states and chatty, casual wording throughout",
      "Rounded corners and a slightly warm background",
      "Crisp corners, a neutral background, thin borders around every card and table, and calm, confident wording with no exclamation marks",
      "Sharp corners and firm borders",
    ],
  },
};

type ScreenStory = StoryObj<typeof Step>;

const screen = {
  args: {
    title: "How should it feel?",
    suggestion: "Starting points suggested for a bakery",
    axes: AXES,
    disabled: false,
  },
  parameters: {
    width: 920,
    // The screen has no use for one slider's args.
    controls: { exclude: ["label", "left", "right", "captions", "position"] },
  },
  render: (args) => <Step {...args} />,
} satisfies ScreenStory;

/** The sliders as the app shows them. */
export const Screen: ScreenStory = screen;

/** The screen while the answer is on its way. */
export const ScreenSending: ScreenStory = {
  ...screen,
  args: { ...screen.args, disabled: true },
};

/** The screen in a narrow window, one card to a row. */
export const ScreenNarrow: ScreenStory = {
  ...screen,
  parameters: { ...screen.parameters, width: 420 },
};
