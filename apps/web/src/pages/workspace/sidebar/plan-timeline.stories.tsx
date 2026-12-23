import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent } from "storybook/test";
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

export const ActivePlan: Story = {};

export const StoppedReviewNeeded: Story = {
  args: {
    plan: stoppedNeedsReviewRows,
    selected: "build",
    waitsOn: "live",
  },
};

const openRemoval = fn();
const removalRow = (
  id: string,
  name: string,
  state: SidebarRow["state"],
  summary: string,
): SidebarRow => ({
  id,
  name,
  state,
  opens: null,
  startedAt:
    state === "running" ? new Date(Date.now() - 42_000).toISOString() : null,
  summary,
  steps: [],
  onOpen: openRemoval,
});
const TAKE_DOWN =
  "Take down what is published at https://bakery-orders.acme.workers.dev. Your app stops answering at its address.";
const DELETE_SERVER =
  "Take down what is set up at DigitalOcean. DigitalOcean stops charging you $6 a month.";

/** A started removal's steps follow the plan's own. Each opens what was approved, wherever it stands. */
export const Removing: Story = {
  args: {
    plan: [
      ...stoppedNeedsReviewRows,
      removalRow("app", "Take down from Cloudflare", "running", TAKE_DOWN),
      removalRow(
        "server",
        "Delete DigitalOcean server",
        "to_do",
        DELETE_SERVER,
      ),
    ],
  },
  play: async ({ canvas }) => {
    const row = canvas.getByRole("treeitem", {
      name: /^Delete DigitalOcean server/,
    });
    await expect(row).toHaveAttribute(
      "title",
      expect.stringContaining(DELETE_SERVER),
    );
    await userEvent.click(row);
    await expect(openRemoval).toHaveBeenCalledTimes(1);
    row.focus();
    await userEvent.keyboard("{Enter}");
    await expect(openRemoval).toHaveBeenCalledTimes(2);
  },
};

/** One step stopped, and the next waits for the person to sign in. */
export const RemovalWaitsForSignIn: Story = {
  args: {
    plan: [
      removalRow("app", "Take down from Cloudflare", "failed", TAKE_DOWN),
      removalRow(
        "server",
        "Delete DigitalOcean server",
        "needs_you",
        DELETE_SERVER,
      ),
    ],
  },
};

export const EmptyPlan: Story = {
  args: {
    plan: [],
  },
};
