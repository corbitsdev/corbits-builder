import { QuestionEntry } from "../screens/question-outcome.tsx";
import { wording } from "../../../config.ts";
import { WorkingText } from "../../../components/primitives.tsx";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { replaceEqualDeep } from "@tanstack/react-query";
import { ArrowDown, Check, Copy } from "lucide-react";
import {
  Conversation,
  ConversationContent,
  ConversationDivider,
  ConversationItem,
  ConversationNotice,
  ConversationScrollButton,
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageFold,
  MessageFooter,
  MessageParts,
  MessageSendStatus,
  type ConversationPart,
  type PartText,
  useConversation,
  useCopy,
} from "@corbits/react-ui";
import { dockFade } from "../dock-fade.ts";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import { toast } from "sonner";
import styles from "./transcript.module.css";
import type { NamedDocument } from "../collaboration.ts";
import {
  settledAnswerFiles,
  turnItemId,
  turnLabel,
  visibleTurnParts,
  type FileLookup,
  type TranscriptTurn,
} from "./visible-chat.ts";
import { ClosedQuestions, QuestionsCard } from "../screens/questions-card.tsx";
import {
  ScreenQuestion,
  type HostSupplies,
  type ProjectValuesStore,
} from "../screens/screen-question.tsx";
import type { ScreenLookup } from "../screens/screens.ts";
import {
  showsScreen,
  type ConversationQuestion,
} from "@corbits-builder/schemas/conversation";
import {
  askedLabel,
  builderNoteLine,
  ChatProse,
  projectOpening,
  shownParts,
  threadItems,
  threadSections,
  wordsOf,
  type ThreadCard,
} from "./transcript-layout.tsx";

function ThinkingLine() {
  return (
    <span className={styles.thinking}>
      <WorkingText role="status">{wording.activity.thinkingNow}</WorkingText>
    </span>
  );
}

function CopyAction({ text }: { text: string }) {
  const { copied, copy: write } = useCopy();
  const copy = async () => {
    if (!(await write(text))) toast.error(wording.message.copyFailed);
  };
  const label = copied ? wording.message.copied : wording.message.copy;
  return (
    <Tooltip label={label}>
      <MessageAction
        label={label}
        title={undefined}
        onClick={() => void copy()}
        data-copied={copied ? "" : undefined}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </MessageAction>
    </Tooltip>
  );
}

const settled = () => Promise.resolve(false);

export type RoomThreadContent = {
  turns: readonly TranscriptTurn[];
  sentId?: string;
  thinking?: boolean;
  documents?: readonly NamedDocument[];
  onOpenDocument?: (id: string) => void;
  questions?: readonly ConversationQuestion[];
  projectValues?: ProjectValuesStore;
  screenOf?: ScreenLookup;
  screenSupplies?: HostSupplies;
  /** Finds the files a settled answer names, for the tile strip above its card. */
  fileOf?: FileLookup;
};

export type RoomThreadProps = RoomThreadContent & {
  children?: ReactNode;
};

function ThreadMessageContent({
  itemId,
  turn,
  visible,
  streaming,
  thinkingHere,
  documents,
  onOpenDocument,
}: {
  itemId: string;
  turn: TranscriptTurn;
  visible: readonly ConversationPart[];
  streaming: boolean;
  thinkingHere: boolean;
  documents: readonly NamedDocument[];
  onOpenDocument?: ((id: string) => void) | undefined;
}) {
  const renderTurnText = (part: PartText) => (
    <MessageFold length={part.text.length}>
      <MessageContent
        text={part.text}
        render={(text) => (
          <ChatProse
            text={text}
            documents={documents}
            onOpenDocument={onOpenDocument}
            isAnimating={streaming}
          />
        )}
      />
    </MessageFold>
  );
  const words = wordsOf(visible);
  return (
    <ConversationItem itemId={itemId}>
      <Message
        from={turn.role === "person" ? "own" : "agent"}
        status={
          streaming ? "streaming" : turn.sending === true ? "sending" : "sent"
        }
        aria-label={turnLabel(turn)}
      >
        <MessageParts
          parts={visible}
          streaming={streaming}
          renderText={renderTurnText}
        />
        <MessageSendStatus />
        {thinkingHere ? (
          <MessageFooter className={styles.footer}>
            <ThinkingLine />
          </MessageFooter>
        ) : null}
        {!thinkingHere &&
        turn.role === "assistant" &&
        !streaming &&
        words !== "" ? (
          <MessageFooter className={styles.footer}>
            <MessageActions aria-label={wording.message.actions}>
              <CopyAction text={words} />
            </MessageActions>
          </MessageFooter>
        ) : null}
      </Message>
    </ConversationItem>
  );
}

/**
 * The room builds its turns and documents anew on every render, each letter typed included, so a
 * message compares what they say: one that says the same is not drawn again.
 */
const ThreadMessage = memo(
  ThreadMessageContent,
  (before, after) => replaceEqualDeep(before, after) === before,
);

function ThreadCardItem({
  card,
  projectValues,
  screenOf,
  screenSupplies,
  fileOf,
}: {
  card: ThreadCard;
  projectValues: ProjectValuesStore | undefined;
  screenOf: ScreenLookup | undefined;
  screenSupplies: HostSupplies | undefined;
  fileOf: FileLookup | undefined;
}) {
  const { question } = card;
  const { questionId } = question;
  const answeredAt =
    question.status === "answered" && question.answeredAt !== undefined
      ? Date.parse(question.answeredAt)
      : undefined;
  const at =
    answeredAt !== undefined && !Number.isNaN(answeredAt)
      ? answeredAt
      : undefined;
  const answered =
    question.status === "answered"
      ? settledAnswerFiles(question.answer, fileOf, at)
      : undefined;
  const fileParts: ConversationPart[] =
    answered === undefined
      ? []
      : answered.files.map((file) => ({ kind: "file", ...file }));
  const shown: ReactNode =
    answered?.reply === "" ? null : !showsScreen(question) ? (
      <QuestionsCard question={question} disabled onAnswer={settled} />
    ) : question.status === "answered" ? (
      <ScreenQuestion
        questionId={questionId}
        host={screenOf?.(question.asked)?.host}
        input={question.asked.input}
        projectValues={projectValues}
        answer={question.answer}
        disabled
        onAnswer={settled}
        supplies={screenSupplies}
      />
    ) : (
      <ClosedQuestions asks={[askedLabel(question.asked)]} />
    );
  return (
    <ConversationItem itemId={`questions:${questionId}`}>
      <Message from="agent" aria-label={wording.speaker.coordinator}>
        {fileParts.length === 0 ? null : (
          <MessageParts className={styles.cardFiles} parts={fileParts} />
        )}
        <QuestionEntry questionId={questionId}>{shown}</QuestionEntry>
      </Message>
    </ConversationItem>
  );
}

function PersonSection({
  turn,
  index,
  documents,
  onOpenDocument,
}: {
  turn: TranscriptTurn;
  index: number;
  documents: readonly NamedDocument[];
  onOpenDocument?: ((id: string) => void) | undefined;
}) {
  const itemId = turnItemId(turn, index);
  const opening = projectOpening(turn.text);
  if (opening !== undefined) {
    const visible = [
      ...visibleTurnParts(turn).filter((part) => part.kind === "file"),
      ...(opening.prompt === ""
        ? []
        : [{ kind: "text" as const, text: opening.prompt }]),
    ];
    return (
      <>
        <ConversationItem itemId={`${itemId}:imported`}>
          <ConversationDivider>{opening.divider}</ConversationDivider>
        </ConversationItem>
        {visible.length === 0 ? null : (
          <ThreadMessage
            itemId={itemId}
            turn={turn}
            visible={visible}
            streaming={false}
            thinkingHere={false}
            documents={documents}
            onOpenDocument={onOpenDocument}
          />
        )}
      </>
    );
  }
  const note = builderNoteLine(turn.text);
  if (note !== undefined)
    return (
      <ConversationItem itemId={itemId}>
        <ConversationNotice className={styles.notice}>
          {note}
        </ConversationNotice>
      </ConversationItem>
    );
  const visible = visibleTurnParts(turn);
  if (visible.length === 0) return null;
  return (
    <ThreadMessage
      itemId={itemId}
      turn={turn}
      visible={visible}
      streaming={turn.streaming === true}
      thinkingHere={false}
      documents={documents}
      onOpenDocument={onOpenDocument}
    />
  );
}

type CoordinatorSectionProps = {
  section: Extract<
    ReturnType<typeof threadSections>[number],
    { kind: "coordinator" }
  >;
  isLast: boolean;
  thinking: boolean;
  wordsLast: boolean;
  documents: readonly NamedDocument[];
  onOpenDocument: ((id: string) => void) | undefined;
  projectValues: RoomThreadProps["projectValues"];
  screenOf: RoomThreadProps["screenOf"];
  screenSupplies: RoomThreadProps["screenSupplies"];
  fileOf: RoomThreadProps["fileOf"];
};

function CoordinatorSection(props: CoordinatorSectionProps) {
  const { section, isLast, thinking, wordsLast } = props;
  const first = section.turns[0];
  const visible = section.turns.flatMap(({ turn }) => shownParts(turn));
  const streaming = section.turns.some(({ turn }) => turn.streaming === true);
  return (
    <>
      {first !== undefined && visible.length > 0 ? (
        <ThreadMessage
          itemId={turnItemId(first.turn, first.index)}
          turn={first.turn}
          visible={visible}
          streaming={streaming}
          thinkingHere={thinking && isLast && wordsLast}
          documents={props.documents}
          onOpenDocument={props.onOpenDocument}
        />
      ) : null}
      {section.cards.map((card) => (
        <ThreadCardItem
          key={card.question.questionId}
          card={card}
          projectValues={props.projectValues}
          screenOf={props.screenOf}
          screenSupplies={props.screenSupplies}
          fileOf={props.fileOf}
        />
      ))}
    </>
  );
}

/**
 * The room makes a new callback on every render, and a message given a new one parses its Markdown
 * again: the messages keep one callback that calls the latest.
 */
function useSteadyOpen(open: RoomThreadProps["onOpenDocument"]) {
  const latest = useRef(open);
  useLayoutEffect(() => {
    latest.current = open;
  });
  const steady = useCallback((id: string) => latest.current?.(id), []);
  return open === undefined ? undefined : steady;
}

export function RoomThread({
  turns,
  sentId,
  thinking = false,
  documents = [],
  onOpenDocument,
  questions = [],
  projectValues,
  screenOf,
  screenSupplies,
  fileOf,
  children,
}: RoomThreadProps) {
  const openDocument = useSteadyOpen(onOpenDocument);
  const sections = threadSections(threadItems(turns, questions));
  const last = sections.at(-1);
  const wordsLast =
    last?.kind === "coordinator" &&
    last.cards.length === 0 &&
    last.turns.some(({ turn }) => shownParts(turn).length > 0);
  return (
    <Conversation
      scrollPolicy="stick"
      sentId={sentId}
      className={styles.thread}
    >
      <ConversationContent
        aria-label={wording.conversation.label}
        // The thread always meets the prompt box, on the page or in the chat sheet.
        className={`${styles.log} ${dockFade}`}
      >
        {sections.map((section, position) => {
          if (section.kind === "person") {
            return (
              <PersonSection
                key={turnItemId(section.turn, section.index)}
                turn={section.turn}
                index={section.index}
                documents={documents}
                onOpenDocument={openDocument}
              />
            );
          }
          const first = section.turns[0];
          const key =
            first === undefined
              ? `cards:${String(position)}`
              : turnItemId(first.turn, first.index);
          return (
            <CoordinatorSection
              key={key}
              section={section}
              isLast={section === last}
              thinking={thinking}
              wordsLast={wordsLast}
              documents={documents}
              onOpenDocument={openDocument}
              projectValues={projectValues}
              screenOf={screenOf}
              screenSupplies={screenSupplies}
              fileOf={fileOf}
            />
          );
        })}
        {thinking && !wordsLast ? (
          <ConversationItem itemId="colleague-thinking">
            <Message
              from="agent"
              status="streaming"
              aria-label={wording.speaker.coordinator}
            >
              <ThinkingLine />
            </Message>
          </ConversationItem>
        ) : null}
        {children}
      </ConversationContent>
      <LinesAbove />
      <ConversationScrollButton
        className={styles.toLatest}
        aria-label={wording.conversation.scrollToLatest}
      >
        <ArrowDown aria-hidden="true" />
        <span>{wording.conversation.scrollToLatest}</span>
      </ConversationScrollButton>
    </Conversation>
  );
}

/** Marks, with data-above, when lines have scrolled up out of sight, for the chat sheet's header
 *  to fade them under it. */
function LinesAbove() {
  const { subscribeScroll } = useConversation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      subscribeScroll(({ scrollTop }) =>
        ref.current?.toggleAttribute("data-above", scrollTop > 1),
      ),
    [subscribeScroll],
  );
  return <div ref={ref} hidden />;
}
