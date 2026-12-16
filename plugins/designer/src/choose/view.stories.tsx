import { useState, type ComponentProps } from "react";
import { DESIGN_CONCEPTS } from "../story-fixtures.ts";
import type { Output } from "./schema.ts";
import ChooseLook from "./view.tsx";

type Answer = typeof Output.infer;
type Draft = Partial<Answer>;

type StoryArgs = {
  picked?: string;
  settled?: boolean;
};

type Story = { args?: StoryArgs; tags?: string[] };

const meta = {
  title: "Plugins/Designer/Choose the look",
  component: ChooseLookInPane,
  parameters: { layout: "fullscreen" },
  args: {} satisfies StoryArgs,
};

export default meta;

export const Comparing: Story = { tags: ["visual"] };

export const PickedOne: Story = {
  args: { picked: "Clean and quick" },
  tags: ["visual"],
};

export const Chosen: Story = {
  args: { settled: true },
};

function ChooseLookInPane({ picked, settled = false }: StoryArgs) {
  const [draft, setDraftState] = useState<Draft>(
    picked === undefined ? {} : { concept: picked, version: 1 },
  );
  const [answer, setAnswer] = useState<Answer | undefined>(
    settled
      ? {
          concept: "Clean and quick",
          option: "crisp",
          version: 1,
          comments: [],
        }
      : undefined,
  );
  const setDraft: ComponentProps<typeof ChooseLook>["setDraft"] = (change) => {
    setDraftState((current) => {
      const patch = typeof change === "function" ? change(current) : change;
      return { ...current, ...patch };
    });
  };
  return (
    <div
      style={{
        height: "100dvh",
        overflow: "auto",
        background: "var(--wb-background)",
      }}
    >
      <ChooseLook
        prepared={{
          input: {},
          data: {},
          project: {},
          resources: { designConcepts: DESIGN_CONCEPTS },
        }}
        draft={draft}
        setDraft={setDraft}
        submit={(value) => {
          setAnswer(value);
          return Promise.resolve(true);
        }}
        submitting={false}
        fault={undefined}
        answer={answer}
        act={() => Promise.resolve(true)}
      />
    </div>
  );
}
