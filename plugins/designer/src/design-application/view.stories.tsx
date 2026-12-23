import { useState, type ComponentProps } from "react";
import { NO_OVERRIDES, type Draft } from "./guided.ts";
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

export const Scorecard: Story = {
  args: { draft: { path: "guided", step: "scorecard" } },
};

/** Pill buttons on nearly square corners, and a layout no token holds, so its card shows words. */
export const ScorecardCustomized: Story = {
  args: {
    draft: {
      path: "guided",
      step: "scorecard",
      overrides: {
        ...NO_OVERRIDES,
        cardOverrides: {
          "friendly-authority/corners": {
            title: "Nearly square corners",
            not: "Not rounded",
            values: { "radius.md": "2px" },
          },
          "young-mature/layout": {
            title: "One long page",
            not: "Not separate screens",
            sample: "Everything on one page",
          },
          "mass-elite/buttons": {
            title: "Pill buttons",
            not: "Not square buttons",
            values: { "radius.control": "20px" },
          },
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
