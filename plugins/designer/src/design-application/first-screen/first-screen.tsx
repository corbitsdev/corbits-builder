import { useMemo, useState, type ReactNode } from "react";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import {
  useComposerBridge,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { ChoiceCards } from "../../choice-cards.tsx";
import { text } from "../text.ts";
import { pathChange, sendTo, type Part } from "../draft.ts";
import { answerOf, askingOf, pickedOf } from "./prompt.ts";
import { LOOK_SAMPLE } from "../look/sample-page.ts";
import { Preview } from "../look/preview.tsx";
import { quickDesigns } from "../look/quick-designs.ts";
import { CLEARED } from "../schema.ts";
import { StepHeading } from "../../step-heading.tsx";
import styles from "./first-screen.module.css";

const SCHEME_OPTIONS = [
  { id: "light", label: text.scheme.light },
  { id: "dark", label: text.scheme.dark },
] as const;

export function FirstScreen(part: Part) {
  const { draft, setDraft, submitting } = part;
  const [scheme, setScheme] = useState<"light" | "dark">("light");
  // Rebuild card frames only when the preview light/dark toggle changes.
  const designs = useMemo(
    () =>
      quickDesigns.map((design) => ({
        id: design.id,
        label: design.name,
        name: design.name,
        preview: (
          <Preview
            sample={LOOK_SAMPLE}
            look={design.look}
            home={scheme}
            classes={styles}
          />
        ),
      })),
    [scheme],
  );
  const picked = pickedOf(draft);
  const asking = askingOf(draft);
  // Taking the chip away takes back what it stands for: the picked quick design, or the way
  // taken, which returns to the quick designs.
  const clear = () =>
    setDraft(picked === undefined ? pathChange("quick") : { design: CLEARED });
  const choose = (way: string) => {
    if (way === "quick" && picked !== undefined) return;
    if (way === "quick" || way === "guided" || way === "inspiration")
      setDraft(pathChange(way));
  };
  const chips: PromptToken[] = [];
  if (asking.chip !== undefined)
    chips.push({ label: asking.chip, disabled: submitting, onRemove: clear });
  useComposerBridge({
    ask: {
      ...text.ask,
      options: asking.options,
      chosen: asking.chosen,
      disabled: submitting,
      onPick: choose,
    },
    tokens: chips,
    placeholder: asking.placeholder,
    send: (words, attached) =>
      sendTo(part, answerOf(draft, words, part.inspiration, attached)),
    sendLabel: asking.label,
  });

  return (
    <>
      <div className={styles.intro}>
        <StepHeading
          eyebrow={text.eyebrow}
          title={text.title}
          intro={text.intro}
        />
        <ChoiceSegments
          label={text.scheme.label}
          options={SCHEME_OPTIONS}
          choice={scheme}
          onChoose={(id) => {
            if (id === "light" || id === "dark") setScheme(id);
          }}
        />
      </div>
      <ChoiceCards
        label={text.title}
        options={designs}
        choice={picked?.id ?? null}
        onChoose={(id) => setDraft({ ...pathChange("quick"), design: id })}
      >
        {(design) => (
          <QuickDesignCard name={design.name} preview={design.preview} />
        )}
      </ChoiceCards>
    </>
  );
}

type QuickDesignCardProps = {
  name: string;
  preview: ReactNode;
};

/** Follows Hi-fi component 134:30. */
function QuickDesignCard({ name, preview }: QuickDesignCardProps) {
  return (
    <span className={styles.face} data-slot="quick-design-card">
      {/* A live sample has links and buttons, and Tab would stop on each one inside the card. */}
      <span className={styles.frame} inert>
        {preview}
      </span>
      <span className={styles.name}>{name}</span>
    </span>
  );
}
