import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import {
  PlanTimeline,
  type PlanTimelineProps,
  type SidebarRow,
} from "./plan-timeline.tsx";

const activeRows: readonly SidebarRow[] = [
  {
    id: "requirements",
    name: "Write product requirements",
    state: "done",
    opens: "requirements",
    startedAt: null,
    summary: null,
    steps: [
      {
        id: "requirements",
        name: "Write product requirements",
        state: "done",
        askFirst: null,
        declined: null,
      },
    ],
  },
  {
    id: "design",
    name: "Design the storefront",
    state: "running",
    opens: null,
    startedAt: new Date(Date.now() - 42_000).toISOString(),
    summary: "Sketching the home page and checkout drawer",
    steps: [
      {
        id: "design",
        name: "Design the storefront",
        state: "running",
        askFirst: null,
        declined: null,
      },
    ],
  },
  {
    id: "build",
    name: "Build the web app",
    state: "to_do",
    opens: null,
    startedAt: null,
    summary: null,
    steps: [
      {
        id: "build",
        name: "Build the web app",
        state: "to_do",
        askFirst: true,
        declined: null,
      },
    ],
  },
  {
    id: "manual",
    name: "Write user manual",
    state: "to_do",
    opens: null,
    startedAt: null,
    summary: null,
    steps: [
      {
        id: "manual",
        name: "Write user manual",
        state: "to_do",
        askFirst: false,
        declined: false,
      },
    ],
  },
];

const stoppedNeedsReviewRows: readonly SidebarRow[] = [
  {
    id: "requirements",
    name: "Write product requirements",
    state: "done",
    opens: "requirements",
    startedAt: null,
    summary: null,
    steps: [
      {
        id: "requirements",
        name: "Write product requirements",
        state: "done",
        askFirst: null,
        declined: null,
      },
    ],
  },
  {
    id: "build",
    name: "Build the web app",
    state: "failed",
    opens: "live",
    startedAt: null,
    summary: "Typecheck failed in checkout-form.tsx",
    steps: [
      {
        id: "build",
        name: "Build the web app",
        state: "failed",
        askFirst: null,
        declined: null,
      },
    ],
  },
  {
    id: "publish",
    name: "Publish to Cloudflare",
    state: "to_do",
    opens: null,
    startedAt: null,
    summary: null,
    steps: [
      {
        id: "publish",
        name: "Publish to Cloudflare",
        state: "to_do",
        askFirst: true,
        declined: false,
      },
    ],
  },
];

function Host(args: PlanTimelineProps) {
  const [selected, setSelected] = useState(args.selected);

  return (
    <div style={{ width: 280, padding: 12 }}>
      <PlanTimeline
        {...args}
        selected={selected}
        onOpenStep={(step, tab) => {
          setSelected(step);
          args.onOpenStep(step, tab);
        }}
      />
    </div>
  );
}

const meta = {
  title: "Screens/Workspace/PlanTimeline",
  component: PlanTimeline,
  args: {
    plan: activeRows,
    selected: null,
    waitsOn: null,
    onOpenStep: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof PlanTimeline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ActivePlan: Story = { tags: ["visual"] };

export const StoppedReviewNeeded: Story = {
  tags: ["visual"],
  args: {
    plan: stoppedNeedsReviewRows,
    selected: "build",
    waitsOn: "live",
  },
};

export const EmptyPlan: Story = {
  args: {
    plan: [],
  },
};
