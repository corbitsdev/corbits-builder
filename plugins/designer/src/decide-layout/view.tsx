import { useContext, type ReactNode } from "react";
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { Button } from "@corbits/react-ui";
import {
  ComposerBridgeProvider,
  useComposerBridge,
  type ComposerBridgeConfig,
} from "@corbits-builder/plugin-ui/composer-bridge";
import {
  ComposerWords,
  ScreenActions,
} from "@corbits-builder/plugin-ui/screen-actions";
import { PageBack, PageTop } from "@corbits-builder/plugin-ui/page";
import { SettledAnswers } from "@corbits-builder/plugin-ui/screen-card";
import type { Recommendation } from "../choice-cards.tsx";
import { StepHeading } from "../step-heading.tsx";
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

type AskProps<Id extends string> = {
  /** The way back to the step before, when there is one. */
  back?: ReactNode;
  ask: string;
  options: readonly LayoutOption<Id>[];
  recommended: Recommendation<Id>;
  picked: Id | null;
  actionLabel: string;
  submitting: boolean;
  onPick: (pick: Id) => void;
  onRemove: () => void;
  onSend: (pick: Id, words: string) => boolean | Promise<boolean>;
  /** Whether an option's diagram has detail worth opening large. */
  enlargeable: boolean;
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
  submitting,
  attached,
  onRemove,
  onSend,
}: Pick<
  AskProps<Id>,
  "options" | "picked" | "submitting" | "onRemove" | "onSend"
> & { attached: boolean }): ComposerBridgeConfig {
  const shown = options.find((option) => option.id === picked);
  if (shown === undefined) return {};
  return {
    tokens: [{ label: shown.title, disabled: submitting, onRemove }],
    // Files go with the pick. Words alone may be a question, so they go to chat.
    send: attached ? (words) => onSend(shown.id, words) : undefined,
  };
}

/** The picks, then the person's own words, so the record shows nothing was lost. */
function Settled({ answer }: { answer: Answer }) {
  const answers = [{ asked: text.asked, answer: chosen(answer) }];
  if (answer.details !== undefined)
    answers.push({ asked: text.added, answer: answer.details });
  return <SettledAnswers answers={answers} />;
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
        // A sidebar or a top bar reads whole at the card's size.
        enlargeable={false}
      />
    );
  else if (asked.records !== null)
    question = (
      <Ask
        key="records"
        back={
          asked.navigation === null ? undefined : (
            <PageBack
              label={text.back}
              onClick={() => props.setDraft({ step: "navigation" })}
            />
          )
        }
        ask={text.records.ask}
        options={recordsOptions(recordsNavigation(asked, draft))}
        recommended={recommendation(asked.records)}
        picked={shownPick(draft.records, asked.records.id)}
        actionLabel={text.confirm}
        submitting={submitting}
        onPick={(records) => props.setDraft(pickedOn(draft, { records }))}
        onRemove={() => props.setDraft({ records: REMOVED })}
        onSend={(records, words) => send({ records }, words)}
        enlargeable
      />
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
  back,
  ask,
  options,
  recommended,
  picked,
  actionLabel,
  submitting,
  onPick,
  onRemove,
  onSend,
  enlargeable,
}: AskProps<Id>) {
  const composer = useContext(ComposerWords);
  const words = composer?.typed ?? "";
  const attached = composer?.attached ?? false;
  const bridge = useComposerBridge(
    layoutComposerConfig({
      options,
      picked,
      submitting,
      attached,
      onRemove,
      onSend,
    }),
  );
  const send = async (pick: Id) => {
    if (await onSend(pick, words)) composer?.clear(words);
  };
  const renderAction =
    bridge?.renderPrimaryAction ?? bridge?.renderActions ?? null;
  const action = (
    <Button
      type="button"
      size="sm"
      variant="primary"
      disabled={submitting}
      onClick={() => {
        if (picked !== null) void send(picked);
      }}
    >
      {actionLabel}
    </Button>
  );
  let footer = null;
  if (renderAction !== null && words.trim() === "" && !attached)
    footer = renderAction(picked === null ? null : action);
  else if (picked !== null)
    // The box hides its action row while it holds words or files, so the action stays in the page.
    footer = (
      <ComposerBridgeProvider value={null}>
        <ScreenActions>{action}</ScreenActions>
      </ComposerBridgeProvider>
    );
  return (
    <>
      <LayoutQuestion
        above={
          <>
            <PageTop start={back} />
            <StepHeading eyebrow={text.eyebrow} title={ask} intro={text.hint} />
          </>
        }
        words={wordsFor(ask)}
        options={options}
        selectedId={picked}
        recommended={recommended}
        onSelect={onPick}
        enlargeable={enlargeable}
      />
      {footer}
    </>
  );
}

export default DecideLayout;
