import type {
  ProjectDocuments,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { useEffect, useMemo, useState } from "react";
import { PageTop } from "@corbits-builder/plugin-ui/page";
import { SettledAnswers } from "@corbits-builder/plugin-ui/screen-card";
import type {
  InspirationCard,
  InspirationInputCard,
} from "../aesthetic/schema.ts";
import { chosenOf, type Prepared } from "./definition.ts";
import { text } from "./text.ts";
import { stepOf, type Part } from "./draft.ts";
import type { Input, Output } from "./schema.ts";
import { DesignStep, DesignStepBack } from "./steps/steps.tsx";
import styles from "./view.module.css";
import { FirstScreen } from "./first-screen/first-screen.tsx";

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
  let active = draft;
  let set: Part["setDraft"] = (change) => props.setDraft(change);
  if (draft.path === undefined && saved !== null) {
    active = saved;
    set = (change) => props.setDraft({ ...saved, ...change });
  }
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
      {step === undefined && <FirstScreen {...part} />}
      {step !== undefined && <DesignStep step={step} {...part} />}
    </section>
  );
}

export default DesignApplication;
