import type {
  ProjectDocuments,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  usePromptAsk,
  usePromptPlaceholder,
  usePromptSend,
  usePromptToken,
  type PromptToken,
} from "@corbits-builder/plugin-ui/screen-actions";
import { SettledAnswers } from "@corbits-builder/plugin-ui/screen-card";
import type {
  InspirationCard,
  InspirationInputCard,
} from "../aesthetic/schema.ts";
import type { FrameProps } from "../review/view.tsx";
import { chosenOf, text, type Prepared } from "./definition.ts";
import { pathChange, stepOf } from "./guided.ts";
import { answerOf, askingOf, pickedOf } from "./inspiration.ts";
import { LOOK_SAMPLE } from "./look-sample.ts";
import { Preview } from "./look-steps.tsx";
import { QuickPick } from "./quick-pick.tsx";
import { quickDesigns } from "./quick-designs.ts";
import { CLEARED, type Input, type Output } from "./schema.ts";
import { DesignStep, sendTo, type Part } from "./steps.tsx";
import styles from "./view.module.css";

export type Host = {
  mockupFrame: ComponentType<FrameProps>;
  documents?: ProjectDocuments;
};

type Answer = typeof Output.infer;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Host>;

function LookSettled({ answer }: { answer: Answer }) {
  const answers = [{ asked: text.asked, answer: chosenOf(answer) }];
  const notes: string[] = [];
  for (const note of [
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

export function DesignApplication(props: Props) {
  const {
    answer,
    draft,
    setDraft,
    prepared: { data, resources },
  } = props;
  const { saved } = data;
  const inspiration = useResolvedInspiration(
    data.inspiration,
    resources.documents,
  );
  let active = draft;
  let set: Part["setDraft"] = setDraft;
  if (draft.path === undefined && saved !== null) {
    active = saved;
    set = (change) => setDraft({ ...saved, ...change });
  }
  if (answer !== undefined) return <LookSettled answer={answer} />;
  const part: Part = {
    inspiration,
    Frame: resources.mockupFrame,
    draft: active,
    setDraft: set,
    submit: props.submit,
    submitting: props.submitting,
  };
  const step = stepOf(active);
  return (
    <section
      className={styles.application}
      data-slot="design-application"
      aria-label={text.title}
    >
      <div className={styles.stage}>
        {step === undefined && <QuickDesigns {...part} />}
        {step !== undefined && <DesignStep step={step} {...part} />}
      </div>
    </section>
  );
}

function QuickDesigns(part: Part) {
  const { Frame, draft, setDraft, submitting } = part;
  // Each card's page is built once, so a pick never reloads the frames.
  const designs = useMemo(
    () =>
      quickDesigns.map((design) => ({
        id: design.id,
        name: design.name,
        preview: (
          <Preview
            sample={LOOK_SAMPLE}
            look={design.look}
            home={design.home}
            Frame={Frame}
            classes={styles}
          />
        ),
      })),
    [Frame],
  );
  const picked = pickedOf(draft);
  const asking = askingOf(draft);
  const clear = () => setDraft({ design: CLEARED });
  const choose = (way: string) => {
    if (way === "quick" && picked !== undefined) return;
    if (way === "quick" || way === "guided" || way === "inspiration")
      setDraft(pathChange(way));
  };
  usePromptAsk({
    ...text.ask,
    options: asking.options,
    chosen: asking.chosen,
    disabled: submitting,
    onPick: choose,
  });
  const chips: PromptToken[] = [];
  if (asking.chip !== undefined)
    chips.push({ label: asking.chip, disabled: submitting, onRemove: clear });
  usePromptToken(chips);
  usePromptPlaceholder(asking.placeholder);
  usePromptSend(
    (words) => sendTo(part, answerOf(draft, words, part.inspiration)),
    asking.label,
  );

  return (
    <>
      <header className={styles.intro}>
        <h2 className={styles.heading}>{text.title}</h2>
        <p className={styles.note}>{text.intro}</p>
      </header>
      <QuickPick
        words={{ label: text.title }}
        designs={designs}
        selectedDesignId={picked?.id ?? null}
        onSelectDesign={(id) =>
          setDraft({ ...pathChange("quick"), design: id })
        }
      />
    </>
  );
}

export default DesignApplication;
