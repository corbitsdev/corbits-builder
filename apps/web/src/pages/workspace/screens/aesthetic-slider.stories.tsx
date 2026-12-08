import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { Star } from "lucide-react";
import { expect } from "storybook/test";
import {
  STOPS,
  type Axis,
  type Position,
} from "@plugins/designer/src/aesthetic/schema.ts";
import { AestheticSlider } from "@plugins/designer/src/aesthetic/slider.tsx";
import { axes } from "./aesthetic-slider.testing.ts";

// The slider leaves its stop to whoever places it, so the story keeps the stop moved to.
function Slider(props: ComponentProps<typeof AestheticSlider>) {
  const [at, setAt] = useState(props.position);
  return <AestheticSlider {...props} position={at} onMove={setAt} />;
}

/** Sliders placed together as the Figma screen draws them: a title, a suggestion and a grid of cards. */
function SliderScreen({
  title,
  suggestion,
  axes,
  disabled,
}: {
  title: string;
  suggestion: string;
  axes: readonly Axis[];
  disabled: boolean;
}) {
  const [positions, setPositions] = useState<Record<string, Position>>({});
  return (
    <section
      style={{
        display: "grid",
        gap: "var(--space-4)",
        padding: "var(--space-5)",
        borderRadius: "calc(var(--radius-panel) + 6px)",
        background: "var(--wb-frame)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-2) var(--space-3)",
        }}
      >
        <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 500 }}>
          {title}
        </h3>
        <p
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--space-1)",
            margin: 0,
            padding: "var(--space-1) var(--space-3)",
            border: "1px solid var(--wb-border)",
            borderRadius: 999,
            background: "var(--wb-card)",
            fontSize: "0.75rem",
            color: "var(--wb-muted-foreground)",
          }}
        >
          <Star size={12} color="var(--wb-action)" aria-hidden />
          {suggestion}
        </p>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(min(20rem, 100%), 1fr))",
          gap: "var(--space-3)",
        }}
      >
        {axes.map((axis) => (
          <AestheticSlider
            key={axis.id}
            {...axis}
            position={positions[axis.id] ?? axis.start}
            onMove={(position) =>
              setPositions((current) => ({ ...current, [axis.id]: position }))
            }
            disabled={disabled}
          />
        ))}
      </div>
    </section>
  );
}

const friendly = axes[0]!;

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

/** Held by the pointer: the thumb grows a little while it is dragged. */
export const Dragging: Story = {
  play: async ({ canvas, userEvent }) => {
    const track = (await canvas.findByRole("slider")).parentElement!;
    await userEvent.pointer({ keys: "[MouseLeft>]", target: track });
    await expect(track).toHaveAttribute("data-dragging");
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

type ScreenStory = StoryObj<typeof SliderScreen>;

const screen = {
  args: {
    title: "How should it feel?",
    suggestion: "Starting points suggested for a bakery",
    axes,
    disabled: false,
  },
  parameters: {
    width: 920,
    // The screen has no use for one slider's args.
    controls: { exclude: ["label", "left", "right", "captions", "position"] },
  },
  render: (args) => <SliderScreen {...args} />,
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
