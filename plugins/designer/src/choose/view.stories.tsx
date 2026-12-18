import type { ChoosableConcept } from "@corbits-builder/plugin-ui/screen";
import { useState, type ComponentProps } from "react";
import type { Output } from "./schema.ts";
import ConceptChoice from "./view.tsx";

type StoryArgs = {
  concepts: readonly ChoosableConcept[];
  note?: string;
  submitting?: boolean;
};

type Story = { args?: Partial<StoryArgs> };

const page = (title: string, accent: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 15px system-ui; color: #222; background: #fff; }
  header { display: flex; justify-content: space-between; padding: 16px 24px; }
  b { color: ${accent}; }
  main { padding: 48px 24px; }
  h1 { margin: 0 0 12px; font-size: 32px; }
  button { padding: 8px 16px; border: 0; border-radius: 8px; background: ${accent}; color: #fff; }
</style><header><b>Shift planner</b><span>Sign in</span></header>
<main><h1>${title}</h1><p>Plan the week's shifts in minutes.</p><button>Get started</button></main>`)}`;

const CONCEPTS: readonly ChoosableConcept[] = [
  {
    label: "Calm",
    direction: "Soft neutrals and roomy spacing.",
    files: { url: page("Calm", "#3d6b8f"), download: "data:," },
    version: 1,
    approval: { option: "option-calm" },
  },
  {
    label: "Bold",
    direction: "Strong color and large type.",
    files: { url: page("Bold", "#b2452f"), download: "data:," },
    version: 1,
    approval: { option: "option-bold" },
  },
];

const meta = {
  title: "Plugins/Designer/Choose a design",
  component: ChooseInPane,
  parameters: { layout: "fullscreen" },
  args: { concepts: CONCEPTS } satisfies StoryArgs,
};

export default meta;

export const TwoDesigns: Story = {};

export const WithNote: Story = {
  args: { note: "Calm suits a tool people open every morning." },
};

export const NotYetUsable: Story = {
  args: {
    concepts: CONCEPTS.map((concept, index) =>
      index === 1
        ? {
            ...concept,
            approval: { unavailable: "This design is still being made." },
          }
        : concept,
    ),
  },
};

// The room's page on the frame's gray, as the screen asks for it.
function ChooseInPane({ concepts, note, submitting = false }: StoryArgs) {
  const [draft, setDraft] = useState<Partial<typeof Output.infer>>({});
  const props: ComponentProps<typeof ConceptChoice> = {
    prepared: {
      input: note === undefined ? {} : { note },
      data: note === undefined ? {} : { note },
      project: {},
      resources: { designConcepts: concepts },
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
      style={{
        minHeight: "100dvh",
        paddingBlock: "var(--space-6)",
        background: "var(--wb-frame)",
      }}
    >
      <ConceptChoice {...props} />
    </div>
  );
}
