import { useState, type ComponentProps } from "react";
import type { Draft } from "./guided.ts";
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

/** Sliders at opposite ends, where one card's picture could contradict another card. */
export const ScorecardOpposites: Story = {
  args: {
    draft: {
      path: "guided",
      step: "scorecard",
      sliders: {
        values: {
          "friendly-authority": 4,
          "playful-serious": 4,
          "young-mature": 1,
          "mass-elite": 1,
        },
      },
    },
  },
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
