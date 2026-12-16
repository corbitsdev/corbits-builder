import { StepBack, StepFrame, StepHeading } from "./step-frame.tsx";

type StoryArgs = {
  eyebrow: string;
  title: string;
  intro?: string | undefined;
  /** Whether there is a step to go back to. */
  back: boolean;
};

type Story = { args?: Partial<StoryArgs> };

/** A room-sized page with more than fits, so the stage scrolls under Back. */
function InPage({ eyebrow, title, intro, back }: StoryArgs) {
  return (
    <div style={{ height: "36rem" }}>
      <StepFrame
        aria-label={title}
        back={back && <StepBack label="Back" onClick={() => undefined} />}
      >
        <StepHeading eyebrow={eyebrow} title={title} intro={intro} />
        <div style={{ height: "60rem" }} />
      </StepFrame>
    </div>
  );
}

const meta = {
  title: "Plugins/Designer/Step frame",
  component: InPage,
  parameters: { layout: "fullscreen" },
  args: {
    eyebrow: "Layout",
    title: "How should people move around your app?",
    intro: "Either would work for your app. Pick the one you prefer.",
    back: true,
  } satisfies StoryArgs,
};

export default meta;

export const WithBack: Story = {};

export const FirstStep: Story = { args: { back: false } };

export const WithoutIntro: Story = {
  args: { eyebrow: "Design Scorecard", title: "Your design", intro: undefined },
};
