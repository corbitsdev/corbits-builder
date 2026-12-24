import type {
  ProjectDocuments,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useEffect, useMemo, useState } from "react";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import {
  useComposerBridge,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { PageTop } from "@corbits-builder/plugin-ui/page";
import { SettledAnswers } from "@corbits-builder/plugin-ui/screen-card";
import type {
  InspirationCard,
  InspirationInputCard,
} from "../aesthetic/schema.ts";
import { ChoiceCards } from "../choice-cards.tsx";
import { chosenOf, text, type Prepared } from "./definition.ts";
import { pathChange, stepOf } from "./guided.ts";
import { answerOf, askingOf, pickedOf } from "./inspiration.ts";
import { LOOK_SAMPLE } from "./look-sample.ts";
import { Preview } from "./look-steps.tsx";
import { QuickDesignCard } from "./quick-design-card.tsx";
import { designsWith, MADE } from "./made-palettes.ts";
import { CLEARED, type Input, type Output } from "./schema.ts";
import { StepHeading } from "../step-heading.tsx";
import { DesignStep, DesignStepBack, sendTo, type Part } from "./steps.tsx";
import styles from "./view.module.css";

export type Host = {
  documents?: ProjectDocuments;
};

type Answer = typeof Output.infer;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Host>;

function LookSettled({ answer }: { answer: Answer }) {
  const answers = [{ asked: text.asked, answer: chosenOf(answer) }];
  const notes: string[] = [];
  for (const note of [
    answer.ideas,
    answer.sliders?.notes,
    answer.overrides?.notes,
    answer.details,
  ]) {
    if (note !== undefined && note.length > 0) notes.push(note);
  }
  if (notes.length > 0)
    answers.push({ asked: text.added, answer: notes.join("\n") });
  return <SettledAnswers answers={answers} />;
}

function useResolvedInspiration(
  cards: readonly InspirationInputCard[] | undefined,
  documents: ProjectDocuments | undefined,
): readonly InspirationCard[] | undefined {
  const [imagesByCard, setImagesByCard] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});

  useEffect(() => {
    if (cards === undefined || documents === undefined) return;
    const byName = new Map<string, { kind: string; version: number }>();
    for (const doc of documents.list) {
      const isMaterial =
        doc.kind === "material" || doc.kind.startsWith("material:");
      if (isMaterial && !byName.has(doc.title))
        byName.set(doc.title, {
          kind: doc.kind,
          version: doc.version,
        });
    }
    const jobs: { cardId: string; kind: string; version: number }[] = [];
    for (const card of cards) {
      if (card.source !== "inspiration" || card.materialNames === undefined)
        continue;
      for (const name of card.materialNames) {
        const found = byName.get(name);
        if (found !== undefined)
          jobs.push({
            cardId: card.id,
            kind: found.kind,
            version: found.version,
          });
      }
    }
    if (jobs.length === 0) return;

    const controller = new AbortController();
    void (async () => {
      const next: Record<string, string[]> = {};
      for (const job of jobs) {
        try {
          const content = await documents.read(
            job.kind,
            job.version,
            controller.signal,
          );
          if (!content.startsWith("data:image/")) continue;
          let list = next[job.cardId];
          if (list === undefined) {
            list = [];
            next[job.cardId] = list;
          }
          if (list.length < 2) list.push(content);
        } catch {
          // Missing or unreadable material falls back to the empty image frame.
        }
      }
      if (!controller.signal.aborted) setImagesByCard(next);
    })();
    return () => controller.abort();
  }, [cards, documents]);

  return useMemo(() => {
    if (cards === undefined) return undefined;
    return cards.map((card): InspirationCard => {
      if (card.source !== "inspiration") return card;
      const images = imagesByCard[card.id];
      if (images === undefined || images.length === 0) return card;
      return { ...card, images: [...images] };
    });
  }, [cards, imagesByCard]);
}

function DesignApplication(props: Props) {
  const {
    answer,
    draft,
    prepared: { data, resources },
  } = props;
  const { saved } = data;
  const inspiration = useResolvedInspiration(
    data.inspiration,
    resources.documents,
  );
  const picks = draft.path === undefined && saved !== null ? saved : draft;
  const active =
    data.palettes === undefined ? picks : { ...picks, palettes: data.palettes };
  const set: Part["setDraft"] = (change) =>
    props.setDraft({ ...active, ...change });
  if (answer !== undefined) return <LookSettled answer={answer} />;
  const part: Part = {
    inspiration,
    draft: active,
    setDraft: set,
    submit: (value) => props.submit(value),
    submitting: props.submitting,
  };
  const step = stepOf(active);
  return (
    <section
      className={styles.stage}
      data-slot="design-application"
      aria-label={text.title}
    >
      <PageTop
        start={
          step !== undefined && <DesignStepBack draft={active} setDraft={set} />
        }
      />
      {step === undefined && <QuickDesigns {...part} />}
      {step !== undefined && <DesignStep step={step} {...part} />}
    </section>
  );
}

const SCHEME_OPTIONS = [
  { id: "light", label: text.scheme.light },
  { id: "dark", label: text.scheme.dark },
] as const;

// Two palettes made for the app take the place of the two designs that are mostly their colors.
const LED_BY_COLOR = ["pastel", "color-field"];

function QuickDesigns(part: Part) {
  const { draft, setDraft, submitting } = part;
  const offered = designsWith(draft.palettes).filter(
    ({ id }) => draft.palettes === undefined || !LED_BY_COLOR.includes(id),
  );
  const [chosen, setChosen] = useState<"light" | "dark">();
  // A dark app opens the screen in dark.
  const scheme = chosen ?? offered[0]?.home ?? "light";
  // Rebuild card frames only when the designs or the preview light/dark toggle change.
  const designs = useMemo(
    () =>
      offered.map((design) => ({
        id: design.id,
        label: design.name,
        name: design.name,
        preview: (
          <Preview
            sample={LOOK_SAMPLE}
            look={design.look}
            // A palette made for the app shows in its own mode until the person switches.
            home={chosen ?? (design.id.startsWith(MADE) ? design.home : scheme)}
            classes={styles}
          />
        ),
      })),
    [offered, chosen, scheme],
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
            if (id === "light" || id === "dark") setChosen(id);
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

export default DesignApplication;
