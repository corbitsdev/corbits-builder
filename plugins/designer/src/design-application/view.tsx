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
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  Attachments,
} from "@corbits/react-ui";
import type {
  InspirationCard,
  InspirationInputCard,
} from "../aesthetic/schema.ts";
import { ChoiceCards } from "../choice-cards.tsx";
import { chosenOf, SHARED_FILES, text, type Prepared } from "./definition.ts";
import { pathChange, stepOf } from "./guided.ts";
import { answerOf, askingOf, pickedOf } from "./inspiration.ts";
import { LOOK_SAMPLE } from "./look-sample.ts";
import { Preview } from "./look-steps.tsx";
import { QuickDesignCard } from "./quick-design-card.tsx";
import { quickDesigns } from "./quick-designs.ts";
import { CLEARED, type Input, type Output } from "./schema.ts";
import { StepHeading } from "../step-heading.tsx";
import { DesignStep, DesignStepBack, sendTo, type Part } from "./steps.tsx";
import styles from "./view.module.css";

export type Host = {
  documents?: ProjectDocuments;
};

type Answer = typeof Output.infer;
type Props = ScreenViewProps<typeof Input.infer, Answer, Prepared, Host>;

/**
 * The look chosen, then what the person added, then the pictures they attached. Ideas that only
 * name those pictures are left to the pictures.
 */
function LookSettled({
  answer,
  documents,
}: {
  answer: Answer;
  documents: ProjectDocuments | undefined;
}) {
  const { materials, ideas } = answer;
  const pictures = useMaterialPictures(materials, documents);
  const notes = [
    materials !== undefined && ideas?.startsWith(SHARED_FILES)
      ? undefined
      : ideas,
    answer.sliders?.notes,
    answer.overrides?.notes,
    answer.details,
  ].filter((note) => note !== undefined && note.length > 0);
  return (
    <>
      <SettledAnswers
        answers={[
          { asked: text.asked, answer: chosenOf(answer) },
          ...(notes.length > 0
            ? [{ asked: text.added, answer: notes.join("\n") }]
            : []),
        ]}
      />
      {materials === undefined ? null : (
        <Attachments variant="tiles" className={styles.settledFiles}>
          {materials.map((name, index) => {
            const url = pictures[name];
            return (
              <Attachment
                key={`${String(index)}:${name}`}
                data={{
                  name,
                  mediaType: "",
                  ...(url === undefined ? {} : { url }),
                }}
              >
                <AttachmentPreview />
                <AttachmentInfo />
              </Attachment>
            );
          })}
        </Attachments>
      )}
    </>
  );
}

/**
 * Filed pictures read as data URLs, by file name, from the project's materials at their current
 * version. A file that is missing, unreadable or not a picture has none.
 */
function useMaterialPictures(
  names: readonly string[] | undefined,
  documents: ProjectDocuments | undefined,
): Readonly<Record<string, string>> {
  const [pictures, setPictures] = useState<Readonly<Record<string, string>>>(
    {},
  );
  useEffect(() => {
    if (names === undefined || names.length === 0 || documents === undefined)
      return;
    const controller = new AbortController();
    void (async () => {
      const next: Record<string, string> = {};
      for (const name of new Set(names)) {
        const filed = documents.list.find(
          (doc) =>
            doc.title === name &&
            (doc.kind === "material" || doc.kind.startsWith("material:")),
        );
        if (filed === undefined) continue;
        try {
          const content = await documents.read(
            filed.kind,
            filed.version,
            controller.signal,
          );
          if (content.startsWith("data:image/")) next[name] = content;
        } catch {
          // Unread, the file shows without its picture.
        }
      }
      if (!controller.signal.aborted) setPictures(next);
    })();
    return () => controller.abort();
  }, [names, documents]);
  return pictures;
}

/** The coordinator's inspiration cards with up to two of their named pictures each. */
function useResolvedInspiration(
  cards: readonly InspirationInputCard[] | undefined,
  documents: ProjectDocuments | undefined,
): readonly InspirationCard[] | undefined {
  const names = useMemo(
    () =>
      cards?.flatMap((card) =>
        card.source === "inspiration" ? (card.materialNames ?? []) : [],
      ),
    [cards],
  );
  const pictures = useMaterialPictures(names, documents);
  return useMemo(
    () =>
      cards?.map((card): InspirationCard => {
        if (card.source !== "inspiration") return card;
        const images = (card.materialNames ?? [])
          .flatMap((name) => pictures[name] ?? [])
          .slice(0, 2);
        return images.length === 0 ? card : { ...card, images };
      }),
    [cards, pictures],
  );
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
  if (answer !== undefined)
    return <LookSettled answer={answer} documents={resources.documents} />;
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

function QuickDesigns(part: Part) {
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
    send: (words) => sendTo(part, answerOf(draft, words, part.inspiration)),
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

export default DesignApplication;
