import { QuestionEntry } from "../screens/question-outcome.tsx";
import { wording } from "../../../config.ts";
import { WorkingText } from "../../../components/ui/components.tsx";
import { useEffect, useRef, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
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
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { toast } from "sonner";
import styles from "./transcript.module.css";
import type { DocumentApproval, NamedDocument } from "../collaboration.ts";
import { DocumentDecision } from "../approvals/document-decision.tsx";
import {
  turnItemId,
  turnLabel,
  visibleTurnParts,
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
  personTurnKind,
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
  approvals?: readonly DocumentApproval[];
  questions?: readonly ConversationQuestion[];
  projectValues?: ProjectValuesStore;
  screenOf?: ScreenLookup;
  screenSupplies?: HostSupplies;
};

export type RoomThreadProps = RoomThreadContent & {
  children?: ReactNode;
};

function ThreadMessage({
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

function ThreadCardItem({
  card,
  position,
  projectValues,
  screenOf,
  screenSupplies,
}: {
  card: ThreadCard;
  position: string;
  projectValues: ProjectValuesStore | undefined;
  screenOf: ScreenLookup | undefined;
  screenSupplies: HostSupplies | undefined;
}) {
  if (card.kind === "approval") {
    return (
      <ConversationItem
        itemId={`document-decision:${card.approval.at === undefined ? position : String(card.approval.at)}`}
      >
        <Message from="agent" aria-label={wording.speaker.coordinator}>
          <DocumentDecision approval={card.approval} />
        </Message>
      </ConversationItem>
    );
  }
  const { question } = card;
  const { signalName } = question;
  const shown: ReactNode = !showsScreen(question) ? (
    <QuestionsCard question={question} disabled onAnswer={settled} />
  ) : question.status === "answered" ? (
    <ScreenQuestion
      signalName={signalName}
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
    <ConversationItem itemId={`questions:${signalName}`}>
      <Message from="agent" aria-label={wording.speaker.coordinator}>
        <QuestionEntry signalName={signalName}>{shown}</QuestionEntry>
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
  const entry = personTurnKind(turn.text);
  if (entry === "divider")
    return (
      <ConversationItem itemId={itemId}>
        <ConversationDivider>{wording.projectImported}</ConversationDivider>
      </ConversationItem>
    );
  if (entry === "notice")
    return (
      <ConversationItem itemId={itemId}>
        <ConversationNotice className={styles.notice}>
          {builderNoteLine(turn.text)}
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
  position: number;
  isLast: boolean;
  thinking: boolean;
  wordsLast: boolean;
  documents: readonly NamedDocument[];
  onOpenDocument: ((id: string) => void) | undefined;
  projectValues: RoomThreadProps["projectValues"];
  screenOf: RoomThreadProps["screenOf"];
  screenSupplies: RoomThreadProps["screenSupplies"];
};

function CoordinatorSection(props: CoordinatorSectionProps) {
  const { section, position, isLast, thinking, wordsLast } = props;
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
      {section.cards.map((card, at) => (
        <ThreadCardItem
          key={
            card.kind === "questions"
              ? card.question.signalName
              : card.approval.approvalId
          }
          card={card}
          position={`${String(position)}:${String(at)}`}
          projectValues={props.projectValues}
          screenOf={props.screenOf}
          screenSupplies={props.screenSupplies}
        />
      ))}
    </>
  );
}

export function RoomThread({
  turns,
  sentId,
  thinking = false,
  documents = [],
  onOpenDocument,
  approvals = [],
  questions = [],
  projectValues,
  screenOf,
  screenSupplies,
  children,
}: RoomThreadProps) {
  const sections = threadSections(threadItems(turns, approvals, questions));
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
        className={styles.log}
      >
        {sections.map((section, position) => {
          if (section.kind === "person") {
            return (
              <PersonSection
                key={turnItemId(section.turn, section.index)}
                turn={section.turn}
                index={section.index}
                documents={documents}
                onOpenDocument={onOpenDocument}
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
              position={position}
              isLast={section === last}
              thinking={thinking}
              wordsLast={wordsLast}
              documents={documents}
              onOpenDocument={onOpenDocument}
              projectValues={projectValues}
              screenOf={screenOf}
              screenSupplies={screenSupplies}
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
      <ScrollEnds />
      <ConversationScrollButton />
    </Conversation>
  );
}

function ScrollEnds() {
  const { atBottom, subscribeScroll } = useConversation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      subscribeScroll(({ scrollTop }) =>
        ref.current?.toggleAttribute("data-above", scrollTop > 1),
      ),
    [subscribeScroll],
  );
  return (
    <div
      ref={ref}
      className={styles.ends}
      data-below={atBottom ? undefined : ""}
      aria-hidden="true"
    />
  );
}
