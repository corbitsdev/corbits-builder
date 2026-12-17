import {
  useId,
  useMemo,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { PanelBottomOpen, X } from "lucide-react";
import { wording } from "../../../config.ts";
import { StatusPill, type StatusPillContent } from "./status-pill.tsx";
import {
  useChatSheetMotion,
  type ChatSheetState,
} from "./chat-sheet-motion.ts";
import styles from "./chat-sheet.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

export type { ChatSheetState };

const copy = wording.promptBox;

export type PullHandleState = "rest" | "dragging";

export function PullHandle({
  state = "rest",
  expanded,
  controls,
  onPress,
  onPointerDown,
  onKeyDown,
}: {
  state?: PullHandleState;
  expanded: boolean;
  controls?: string;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className={styles.handle}
      data-slot="pull-handle"
      data-state={state}
      aria-label={copy.handle.label}
      title={expanded ? undefined : copy.handle.hint}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onPress}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    >
      <span className={styles.bar} />
    </button>
  );
}

export type ChatSheetProps = {
  status: StatusPillContent | null;
  saysWork?: boolean | undefined;
  children?: ReactNode;
  onFullScreen?: (() => void) | undefined;
  defaultState?: ChatSheetState | undefined;
  defaultPull?: number | undefined;
  sessionKey?: string | number | undefined;
  putBackTo?: RefObject<HTMLElement | null> | undefined;
  onUpChange?: ((up: boolean) => void) | undefined;
};

function ChatSheetHistory({
  historyRef,
  messagesRef,
  historyId,
  shown,
  onFullScreen,
  onPutBack,
  children,
}: {
  historyRef: RefObject<HTMLDivElement | null>;
  messagesRef: RefObject<HTMLDivElement | null>;
  historyId: string;
  shown: boolean;
  onFullScreen: (() => void) | undefined;
  onPutBack: (animate: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div
      ref={historyRef}
      id={historyId}
      className={styles.history}
      data-slot="chat-history"
      hidden={!shown}
    >
      <header className={styles.header}>
        {onFullScreen === undefined ? null : (
          <button
            type="button"
            className={styles.icon}
            aria-label={copy.chat.fullScreen}
            title={copy.chat.fullScreen}
            onClick={onFullScreen}
          >
            <PanelBottomOpen className={uiIconClass} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className={styles.icon}
          aria-label={copy.chat.putBack}
          title={copy.chat.putBack}
          onClick={(event) => onPutBack(event.detail !== 0)}
        >
          <X className={uiIconClass} aria-hidden="true" />
        </button>
      </header>
      <div
        ref={messagesRef}
        className={styles.messages}
        role="log"
        aria-label={copy.chat.title}
      >
        {children}
      </div>
    </div>
  );
}

function buildChatGrip(args: {
  hasChat: boolean;
  status: StatusPillContent | null;
  saysWork: boolean;
  pullProps: {
    expanded: boolean;
    controls: string;
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  };
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const { hasChat, status, saysWork, pullProps, onPress } = args;
  const handle = hasChat ? (
    <PullHandle {...pullProps} onPress={onPress} />
  ) : null;
  const pill =
    status === null || (status.onAction === undefined && !saysWork)
      ? null
      : status;
  if (pill === null) return { grip: handle, hasPill: false };
  if (pill.onAction !== undefined) {
    return {
      grip: (
        <>
          <StatusPill {...pill} onPress={pill.onAction} />
          {handle}
        </>
      ),
      hasPill: true,
    };
  }
  return {
    grip: (
      <StatusPill {...pill} {...(hasChat ? { ...pullProps, onPress } : {})} />
    ),
    hasPill: true,
  };
}

export function ChatSheet(props: ChatSheetProps & { box: ReactNode }) {
  const historyId = useId();
  const hasChat = props.children !== undefined && props.children !== null;
  const sheetRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const gripRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const refs = useMemo(
    () => ({ sheetRef, edgeRef, historyRef, messagesRef, gripRef, handleRef }),
    [],
  );
  const motion = useChatSheetMotion({
    refs,
    hasChat,
    sessionKey: props.sessionKey,
    defaultState: props.defaultState ?? "closed",
    defaultPull: props.defaultPull,
    putBackTo: props.putBackTo,
    onUpChange: props.onUpChange,
  });
  const pullProps = {
    expanded: motion.shown,
    controls: historyId,
    onPointerDown: motion.startPull,
    onKeyDown: motion.keyPull,
  };
  const { grip, hasPill } = buildChatGrip({
    hasChat,
    status: props.status,
    saysWork: props.saysWork ?? false,
    pullProps,
    onPress: motion.press,
  });
  const showGrip =
    grip !== null && !(motion.shown && !(motion.moving && hasPill));

  return (
    <div
      ref={sheetRef}
      className={styles.sheet}
      data-slot="chat-sheet"
      data-state={motion.sheetState}
      data-toward={motion.toward}
      data-held={motion.held ? "" : undefined}
    >
      <div
        ref={edgeRef}
        className={styles.edge}
        data-slot="chat-sheet-edge"
        aria-hidden="true"
      />
      {showGrip ? (
        <div ref={gripRef} className={styles.grip} data-slot="chat-grip">
          {grip}
        </div>
      ) : null}
      {motion.shown ? (
        <div ref={handleRef} className={styles.handleRow}>
          <PullHandle
            {...pullProps}
            state={motion.held ? "dragging" : "rest"}
            onPress={motion.press}
          />
        </div>
      ) : null}
      <ChatSheetHistory
        historyRef={historyRef}
        messagesRef={messagesRef}
        historyId={historyId}
        shown={motion.shown}
        onFullScreen={props.onFullScreen}
        onPutBack={motion.putBack}
      >
        {props.children}
      </ChatSheetHistory>
      <div className={styles.box} data-slot="chat-sheet-box">
        {props.box}
      </div>
    </div>
  );
}
