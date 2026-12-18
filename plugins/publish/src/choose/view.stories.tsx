import { useState, type ComponentProps, type CSSProperties } from "react";
import type { Output } from "./schema.ts";
import ChoosePlan from "./view.tsx";

type StoryArgs = {
  options: readonly { id: string; label: string }[];
  submitting?: boolean;
};

type Story = { args?: Partial<StoryArgs> };

const PLANS = [
  { id: "cloudflare", label: "Cloudflare, free to start" },
  { id: "digitalocean", label: "A DigitalOcean server you rent" },
  { id: "server", label: "A server of your own" },
];

const meta = {
  title: "Plugins/Publish/Choose where",
  component: ChooseInTray,
  parameters: { layout: "fullscreen" },
  args: { options: PLANS } satisfies StoryArgs,
};

export default meta;

export const ThreePlaces: Story = {};

export const Sending: Story = { args: { submitting: true } };

export const Nowhere: Story = { args: { options: [] } };

// The prompt box's tray, where the screen stands; a highlight in it is the fill.
function ChooseInTray({ options, submitting = false }: StoryArgs) {
  const [draft, setDraft] = useState<Partial<typeof Output.infer>>({});
  const props: ComponentProps<typeof ChoosePlan> = {
    prepared: {
      input: {},
      data: [...options],
      project: {},
      resources: undefined,
    },
    draft,
    setDraft: (change) =>
      setDraft((current) => ({
        ...current,
        ...(typeof change === "function" ? change(current) : change),
      })),
    submit: () => Promise.resolve(true),
    submitting,
    fault: undefined,
    answer: undefined,
  };
  return (
    <div
      style={
        {
          minHeight: "100dvh",
          background: "var(--surface-half-step)",
          "--surface-highlight": "var(--surface-fill)",
        } as CSSProperties
      }
    >
      <ChoosePlan {...props} />
    </div>
  );
}
