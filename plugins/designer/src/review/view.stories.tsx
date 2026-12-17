import type { ComponentProps } from "react";
import { designFiles } from "../story-fixtures.ts";
import ReviewDesign from "./view.tsx";

type StoryArgs = {
  approval: { option: string } | { unavailable: string };
  settled?: boolean;
};

type Story = { args?: Partial<StoryArgs>; tags?: string[] };

const meta = {
  title: "Plugins/Designer/Review the design",
  component: ReviewDesignInPane,
  parameters: { layout: "fullscreen" },
  args: { approval: { option: "warm" }, settled: false } satisfies StoryArgs,
};

export default meta;

export const Reviewing: Story = { tags: ["visual"] };

export const CannotApprove: Story = {
  args: { approval: { unavailable: "A newer design is being drawn." } },
};

export const Approved: Story = { args: { settled: true } };

function ReviewDesignInPane({ approval, settled = false }: StoryArgs) {
  const props: ComponentProps<typeof ReviewDesign> = {
    prepared: {
      input: {},
      data: {},
      project: {},
      resources: {
        design: { files: designFiles("warm"), version: 1, approval },
      },
    },
    draft: {},
    setDraft: () => undefined,
    submit: () => Promise.resolve(true),
    submitting: false,
    fault: undefined,
    answer: settled
      ? { decision: "approved", version: 1, option: "warm" }
      : undefined,
    act: () => Promise.resolve(true),
  };
  return (
    <div style={{ height: "100dvh", background: "var(--wb-background)" }}>
      <ReviewDesign {...props} />
    </div>
  );
}
