import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { Button } from "@corbits/react-ui";
import { ArrowLeft } from "lucide-react";
import {
  useComposerBridge,
  type ComposerBridgeConfig,
  type PromptToken,
} from "@corbits-builder/plugin-ui/composer-bridge";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import { SettledAnswers } from "@corbits-builder/plugin-ui/screen-card";
import {
  NO_COMMENTS,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import type { Recommendation } from "../choice-cards.tsx";
import type { Advice, Recommended } from "./advise.ts";
import {
  chosen,
  pickedOn,
  questionOf,
  recordsNavigation,
  REMOVED,
  sendOn,
  shownPick,
  text,
} from "./definition.ts";
import { LayoutQuestion, type LayoutOption } from "./layout-question.tsx";
import {
  LofiCardsScreen,
  LofiSidebarListScreen,
  LofiTableScreen,
  LofiTopBarListScreen,
  type LofiNavigation,
} from "./lofi-kit/index.tsx";
import type { Input, Output, RecordsLayout } from "./schema.ts";
import styles from "./view.module.css";

type Answer = typeof Output.infer;
type Props = ScreenViewProps<typeof Input.infer, Answer, Advice>;
type Question = keyof NonNullable<Answer["comments"]>;

type AskProps<Id extends string> = {
  ask: string;
  options: readonly LayoutOption<Id>[];
  recommended: Recommendation<Id>;
  picked: Id | null;
  actionLabel: string;
  submitting: boolean;
  onPick: (pick: Id) => void;
  onRemove: () => void;
  onSend: (pick: Id, words: string) => boolean | Promise<boolean>;
  comments: Comments;
  onComment: (comments: Comments) => void;
};

const NAVIGATION_OPTIONS: readonly LayoutOption<LofiNavigation>[] = [
  {
    id: "sidebar",
    ...text.navigation.options.sidebar,
    diagram: <LofiSidebarListScreen />,
  },
  {
    id: "top-bar",
    ...text.navigation.options["top-bar"],
    diagram: <LofiTopBarListScreen />,
  },
];

const wordsFor = (ask: string) => ({
  label: ask,
  recommended: text.recommended,
  enlarge: text.enlarge,
  back: text.back,
  commentOn: text.commentOn,
  pin: text.pin,
  comment: text.comment,
  cancel: text.cancel,
  remove: text.remove,
});

function recordsOptions(
  navigation: LofiNavigation,
): readonly LayoutOption<RecordsLayout>[] {
  return [
    {
      id: "table",
      ...text.records.options.table,
      diagram: <LofiTableScreen navigation={navigation} />,
    },
    {
      id: "cards",
      ...text.records.options.cards,
      diagram: <LofiCardsScreen navigation={navigation} />,
    },
  ];
}

function recommendation<Id extends string>({
  id,
  reason,
}: Recommended<Id, keyof typeof text.reasons>) {
  return { id, reason: text.reasons[reason] };
}

export function layoutComposerConfig<Id extends string>({
  options,
  picked,
  comments,
  submitting,
  onRemove,
  onComment,
}: {
  options: readonly LayoutOption<Id>[];
  picked: Id | null;
  comments: Comments;
  submitting: boolean;
  onRemove: () => void;
  onComment: (comments: Comments) => void;
}): ComposerBridgeConfig {
  const shown = options.find((option) => option.id === picked);
  const tokens: PromptToken[] = [];
  if (shown !== undefined)
    tokens.push({
      label: shown.title,
      disabled: submitting,
      onRemove,
    });
  if (comments.comments.length > 0)
    tokens.push({
      label: text.comments(comments.comments.length),
      disabled: submitting,
      onRemove: () => onComment(NO_COMMENTS),
    });
  return { tokens };
}

/** The picks, then the person's own words and comments, so the record shows nothing was lost. */
function Settled({ answer }: { answer: Answer }) {
  const answers = [{ asked: text.asked, answer: chosen(answer) }];
  if (answer.details !== undefined)
    answers.push({ asked: text.added, answer: answer.details });
  return <SettledAnswers answers={answers} />;
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={styles.back}
      aria-label={text.back}
      title={text.back}
      onClick={onClick}
    >
      <ArrowLeft size={18} aria-hidden="true" />
    </Button>
  );
}

function DecideLayout(props: Props) {
  const {
    prepared: { data: asked },
    draft,
    submitting,
    answer,
  } = props;
  if (answer !== undefined) return <Settled answer={answer} />;
  const send = (pick: Partial<Answer>, words: string) => {
    const sent = sendOn(asked, draft, pick, words);
    if ("answer" in sent) return props.submit(sent.answer);
    props.setDraft(sent.draft);
    return true;
  };
  const commenting = (question: Question, shown: Partial<Answer>) => ({
    comments: draft.comments?.[question] ?? NO_COMMENTS,
    onComment: (next: Comments) =>
      props.setDraft((current) => {
        // The host keeps no draft without a pick, so a comment made before any pick keeps the
        // recommended one the cards show.
        let pick: Partial<Answer> = {};
        if (current[question] === undefined) pick = shown;
        // The layer hands back read-only lists; the saved draft is plain arrays.
        const saved = { comments: [...next.comments], writing: next.writing };
        return {
          ...pick,
          comments: { ...current.comments, [question]: saved },
        };
      }),
  });
  let question = null;
  if (questionOf(asked, draft) === "navigation" && asked.navigation !== null)
    question = (
      <Ask
        key="navigation"
        ask={text.navigation.ask}
        options={NAVIGATION_OPTIONS}
        recommended={recommendation(asked.navigation)}
        picked={shownPick(draft.navigation, asked.navigation.id)}
        actionLabel={asked.records !== null ? text.next : text.confirm}
        submitting={submitting}
        onPick={(navigation) => props.setDraft(pickedOn(draft, { navigation }))}
        onRemove={() => props.setDraft({ navigation: REMOVED })}
        onSend={(navigation, words) => send({ navigation }, words)}
        {...commenting("navigation", { navigation: asked.navigation.id })}
      />
    );
  else if (asked.records !== null)
    question = (
      <>
        {asked.navigation !== null && (
          <BackButton onClick={() => props.setDraft({ step: "navigation" })} />
        )}
        <Ask
          key="records"
          ask={text.records.ask}
          options={recordsOptions(recordsNavigation(asked, draft))}
          recommended={recommendation(asked.records)}
          picked={shownPick(draft.records, asked.records.id)}
          actionLabel={text.confirm}
          submitting={submitting}
          onPick={(records) => props.setDraft(pickedOn(draft, { records }))}
          onRemove={() => props.setDraft({ records: REMOVED })}
          onSend={(records, words) => send({ records }, words)}
          {...commenting("records", { records: asked.records.id })}
        />
      </>
    );
  return (
    <section
      className={styles.page}
      data-slot="decide-layout"
      aria-label={text.title}
    >
      {question}
    </section>
  );
}

function Ask<Id extends string>({
  ask,
  options,
  recommended,
  picked,
  actionLabel,
  submitting,
  onPick,
  onRemove,
  onSend,
  comments,
  onComment,
}: AskProps<Id>) {
  const bridge = useComposerBridge(
    layoutComposerConfig({
      options,
      picked,
      comments,
      submitting,
      onRemove,
      onComment,
    }),
  );
  const renderAction =
    bridge?.renderPrimaryAction ?? bridge?.renderActions ?? null;
  const action = (
    <Button
      type="button"
      size="sm"
      variant="primary"
      disabled={submitting}
      onClick={() => {
        if (picked !== null) void onSend(picked, "");
      }}
    >
      {actionLabel}
    </Button>
  );
  let footer = null;
  if (renderAction !== null)
    footer = renderAction(picked === null ? null : action);
  else if (picked !== null) footer = <ScreenActions>{action}</ScreenActions>;
  return (
    <>
      <header className={styles.header}>
        <p className={styles.eyebrow}>{text.eyebrow}</p>
        <h2 className={styles.title}>{ask}</h2>
        <p className={styles.intro}>{text.hint}</p>
      </header>
      <LayoutQuestion
        words={wordsFor(ask)}
        options={options}
        selectedId={picked}
        recommended={recommended}
        onSelect={onPick}
        comments={comments}
        onComment={onComment}
      />
      {footer}
    </>
  );
}

export default DecideLayout;
