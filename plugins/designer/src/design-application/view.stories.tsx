import { useState, type ComponentProps } from "react";
import type { Draft } from "./guided.ts";
import type { MadePalettes } from "./made-palettes.ts";
import { palettes } from "./palettes-and-pairings.ts";
import DesignApplication from "./view.tsx";

type StoryArgs = {
  /** Where the person is: the quick designs, or a step of a path. */
  draft: Draft;
};

type Story = { args?: Partial<StoryArgs> };

const meta = {
  title: "Plugins/Designer/Design application",
  component: DesignInPane,
  parameters: { layout: "fullscreen" },
  args: { draft: {} } satisfies StoryArgs,
};

export default meta;

export const QuickDesigns: Story = {};

export const Sliders: Story = {
  args: { draft: { path: "guided", step: "sliders" } },
};

export const Scorecard: Story = {
  args: { draft: { path: "guided", step: "scorecard" } },
};

/** Nothing picked yet: the preview keeps its place above the cards. */
export const ColorUnpicked: Story = {
  args: { draft: { path: "inspiration", step: "color" } },
};

export const Typography: Story = {
  args: {
    draft: {
      path: "inspiration",
      step: "typography",
      ...(palettes[0] === undefined ? {} : { palette: palettes[0].id }),
    },
  },
};

const MADE_FOR_APP: MadePalettes = [
  {
    name: "Patisserie",
    why: "Cream walls and dark green doors.",
    page: "#f4eddc",
    card: "#fffdf6",
    text: "#1b3327",
    main: "#1e3d2f",
    highlight: "#c9a86a",
  },
  {
    name: "Night Sky",
    why: "The sky an hour after sunset.",
    page: "#0a1838",
    card: "#14244c",
    text: "#eef2fb",
    main: "#ffd400",
    highlight: "#7fb0ff",
  },
];

const inMadePalette = (step: "color" | "typography", palette: string) => ({
  draft: {
    path: "inspiration" as const,
    step,
    palettes: MADE_FOR_APP,
    palette,
  },
});

/** The step preview in a palette the agent made for this app. */
export const ColorMadeForApp: Story = {
  args: inMadePalette("color", "app:Patisserie"),
};

/** A dark palette opens the preview in dark. */
export const ColorMadeForDarkApp: Story = {
  args: inMadePalette("color", "app:Night Sky"),
};

export const TypographyMadeForDarkApp: Story = {
  args: {
    draft: {
      ...inMadePalette("typography", "app:Night Sky").draft,
      pairing: "editorial",
    },
  },
};

// The room's page: it scrolls, and the screen fills it.
function DesignInPane({ draft: start }: StoryArgs) {
  const [draft, setDraft] = useState<Draft>(start);
  const props: ComponentProps<typeof DesignApplication> = {
    prepared: {
      input: {},
      data: { saved: null },
      project: {},
      resources: {},
    },
    draft,
    setDraft: (change) =>
      setDraft((current) => ({
        ...current,
        ...(typeof change === "function" ? change(current) : change),
      })),
    submit: () => Promise.resolve(true),
    submitting: false,
    fault: undefined,
    answer: undefined,
  };
  return (
    <div
      style={{
        height: "100dvh",
        overflow: "auto",
        paddingBlock: "var(--space-6)",
        background: "var(--surface-overlay)",
      }}
    >
      <DesignApplication {...props} />
    </div>
  );
}
