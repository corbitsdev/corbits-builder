import type { ComponentProps } from "react";
import type { PublishState, Publishing } from "./state.ts";
import { Published } from "./view.tsx";

type StoryArgs = {
  state: PublishState;
  keep?: Publishing["keep"];
  holding?: Publishing["holding"];
  takeDown?: boolean;
  unfinished?: boolean;
  fault?: string;
  submitting?: boolean;
};

type Story = { name?: string; args?: Partial<StoryArgs> };

const URL = "https://shift-planner.example.app";
const AT = "2026-12-15T09:30:00.000Z";

const HOLDING = {
  target: "digitalocean",
  place: "DigitalOcean",
  since: "2026-12-14T16:00:00.000Z",
  costs: "$6 a month",
};

// The room's main pane: it scrolls, and the tab fills it.
function PublishedInPane({
  state,
  keep = null,
  holding = null,
  takeDown = false,
  unfinished = false,
  fault,
  submitting = false,
}: StoryArgs) {
  const props: ComponentProps<typeof Published> = {
    prepared: {
      input: {},
      data: { state, keep, holding, takeDown, unfinished },
      project: {},
      resources: {},
    },
    draft: {},
    setDraft: () => undefined,
    submit: () => Promise.resolve(true),
    submitting,
    fault,
    answer: undefined,
    act: () => Promise.resolve(true),
  };
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        overflow: "auto",
        background: "var(--wb-background)",
      }}
    >
      <Published {...props} />
    </div>
  );
}

const meta = {
  title: "Plugins/Publish/Publish tab",
  component: PublishedInPane,
  parameters: { layout: "fullscreen" },
  args: { state: { state: "unpublished" } } satisfies StoryArgs,
};

export default meta;

export const Unpublished: Story = {};

export const PublishingUnderWay: Story = {
  args: { state: { state: "publishing" } },
};

export const NeedsYou: Story = { args: { state: { state: "needsYou" } } };

export const Paused: Story = { args: { state: { state: "stalled" } } };

export const Failed: Story = {
  args: { state: { state: "failed" }, takeDown: true, holding: HOLDING },
};

export const UnfinishedPublish: Story = {
  args: { state: { state: "failed" }, unfinished: true },
};

export const PressNotSent: Story = {
  args: { fault: "That didn't go through. Try again." },
};

export const PublishedApp: Story = {
  name: "Published",
  args: { state: { state: "published", url: URL, at: AT }, takeDown: true },
};

export const ChangesToPublish: Story = {
  args: { state: { state: "changes", url: URL, at: AT }, takeDown: true },
};

export const PublishedAndHosted: Story = {
  args: {
    state: { state: "published", url: URL, at: AT },
    holding: HOLDING,
    takeDown: true,
  },
};

export const HostedNotPublished: Story = {
  args: { holding: HOLDING, takeDown: true },
};

export const TakingDown: Story = { args: { state: { state: "takingDown" } } };

export const TakeDownFailed: Story = {
  args: { state: { state: "takeDownFailed", released: true } },
};

export const KeepYourApp: Story = {
  args: {
    state: { state: "published", url: URL, at: AT },
    keep: {
      link: "https://keep.example.test",
      place: "Cloudflare",
      passed: false,
      minutesLeft: 42,
    },
  },
};

export const KeepTimePassed: Story = {
  args: {
    state: { state: "published", url: URL, at: AT },
    keep: { place: "Cloudflare", passed: true },
  },
};
