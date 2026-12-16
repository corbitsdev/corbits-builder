import type { ReactNode, RefObject } from "react";
import { MessageSquare, Sparkles, X } from "lucide-react";
import {
  Button as UiButton,
  PromptInputSubmit,
  PromptInputToolbar,
  type AttachmentItem,
} from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { navigate } from "../../../lib/routes.ts";
import { Fault } from "../../../components/primitives.tsx";
import { InBox, type BoxPorts } from "./box-ports.tsx";
import type { ScreenSend } from "../screens/question-outcome.tsx";
import { ScreenAsk } from "../screens/questions-card.tsx";
import type { StatusPillContent } from "./status-pill.tsx";
import styles from "./prompt-box.module.css";

/** The box the person writes to the coordinator in. */
export type RoomComposer = {
  text: string;
  onTextChange: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  disabled: boolean;
  needsProvider: boolean;
  onEnableAi: () => void;
  attachments: {
    files: readonly AttachmentItem[];
    accept: string | null;
    fault: string | null;
    onAdd: (files: ArrayLike<File>) => void;
    onRemove: (id: string) => void;
    onClear?: (() => void) | undefined;
  };
  sendFault: string | null;
  conversationFault?: string | null;
  onRetryConversation?: () => void;
  suggestedReplies: readonly string[];
  onReply: (reply: string) => void;
  sendLabel: string | null;
  status?: StatusPillContent | null;
  comments?: number;
  onSendComments?: (words?: string) => void;
  onShowComments?: () => void;
  onRemoveComments?: () => void;
  commentsBlocked?: string | null;
  commentsSending?: boolean;
  working?: boolean;
  onStop?: () => void;
};

const SETTINGS_MODELS_PATH = "/?view=settings&tab=providers";
const SETTINGS_FAULT_PATTERN =
  /\b(?:api[\s-]*key|unauthorized|expired|401|403|settings)\b/iu;

function needsSettingsLink(fault: string): boolean {
  return SETTINGS_FAULT_PATTERN.test(fault);
}

function BoxToken({
  show,
  remove,
  children,
}: {
  show: {
    name: string;
    busy: boolean;
    onShow: (() => void) | undefined;
  } | null;
  remove: {
    name: string;
    disabled: boolean;
    onRemove: (() => void) | undefined;
  };
  children: ReactNode;
}) {
  const words =
    show === null ? (
      <span className={styles.tokenWords}>{children}</span>
    ) : (
      <button
        type="button"
        className={styles.tokenShow}
        aria-label={show.name}
        title={show.name}
        aria-busy={show.busy || undefined}
        onClick={show.onShow}
      >
        {children}
      </button>
    );
  return (
    <span className={styles.token} data-slot="box-token">
      {words}
      <button
        type="button"
        className={styles.tokenRemove}
        aria-label={remove.name}
        title={remove.name}
        disabled={remove.disabled}
        onClick={remove.onRemove}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

export function withScreenSend(
  roomBusy: boolean,
  send: ScreenSend | undefined,
): { busy: boolean; line: ReactNode } {
  if (send?.sending === true)
    return {
      busy: true,
      line: (
        <p className={styles.screenSend} role="status">
          {wording.questions.sending}
        </p>
      ),
    };
  if (send?.fault === undefined) return { busy: roomBusy, line: null };
  return {
    busy: roomBusy,
    line: (
      <p className={styles.screenSend} data-failed="" role="alert">
        {send.fault}
      </p>
    ),
  };
}

/**
 * Whether files can be attached now. The room asks too, since a file dropped
 * anywhere in it is the prompt box's to take.
 */
export function canAttach(
  composer: Pick<RoomComposer, "busy" | "needsProvider" | "attachments">,
  screenSend: ScreenSend | undefined,
): boolean {
  if (composer.needsProvider || composer.attachments.accept === null)
    return false;
  return screenSend?.sending !== true && !composer.busy;
}

export function ComposerTokens({
  comments,
  commentsSending,
  onShowComments,
  onRemoveComments,
  ports,
  busy,
}: {
  comments: number;
  commentsSending: boolean;
  onShowComments: (() => void) | undefined;
  onRemoveComments: (() => void) | undefined;
  ports: BoxPorts;
  busy: boolean;
}) {
  return (
    <>
      {comments > 0 ? (
        <BoxToken
          show={{
            name: wording.promptBox.showComments(comments),
            busy: commentsSending,
            onShow: onShowComments,
          }}
          remove={{
            name: wording.promptBox.removeComments(comments),
            disabled: commentsSending,
            onRemove: onRemoveComments,
          }}
        >
          <MessageSquare size={12} aria-hidden="true" />
          {wording.promptBox.comments(comments)}
        </BoxToken>
      ) : null}
      {ports.tokens?.map((token) => (
        <BoxToken
          key={token.label}
          show={null}
          remove={{
            name: wording.promptBox.removePick(token.label),
            disabled: busy || token.disabled,
            onRemove: token.onRemove,
          }}
        >
          {token.label}
        </BoxToken>
      ))}
    </>
  );
}

export function ComposerNotes({
  attachFault,
  sendFault,
  conversationFault,
  onRetryConversation,
  suggestedReplies,
  needsProvider,
  onReply,
}: {
  attachFault: string | null;
  sendFault: string | null;
  conversationFault?: string | null | undefined;
  onRetryConversation?: (() => void) | undefined;
  suggestedReplies: readonly string[];
  needsProvider: boolean;
  onReply: (reply: string) => void;
}) {
  return (
    <>
      {attachFault === null ? null : <Fault>{attachFault}</Fault>}
      {sendFault === null ? null : <Fault>{sendFault}</Fault>}
      {sendFault === null &&
      conversationFault !== undefined &&
      conversationFault !== null ? (
        <Fault onRetry={onRetryConversation}>
          {conversationFault}
          {needsSettingsLink(conversationFault) ? (
            <>
              {" "}
              <a
                href={SETTINGS_MODELS_PATH}
                className="underline underline-offset-2 text-muted-foreground hover:text-foreground"
                onClick={(event) => {
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0
                  )
                    return;
                  event.preventDefault();
                  navigate(SETTINGS_MODELS_PATH);
                }}
              >
                {wording.action.openSettings}
              </a>
            </>
          ) : null}
        </Fault>
      ) : null}
      {suggestedReplies.length > 0 && !needsProvider ? (
        <div
          className={styles.replies}
          role="group"
          aria-label={wording.promptBox.suggestedReplies}
        >
          {suggestedReplies.map((reply) => (
            <UiButton
              key={reply}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onReply(reply)}
            >
              {reply}
            </UiButton>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function ComposerPanelContent({
  screenState,
  ports,
  waiting,
  actionOnly,
  cardAsk,
  comments,
  commentsBlocked,
}: {
  screenState: ReactNode;
  ports: BoxPorts;
  waiting: ReactNode;
  actionOnly: boolean;
  cardAsk: string | null;
  comments: number;
  commentsBlocked: string | null;
}) {
  return (
    <>
      {screenState}
      {ports.ask !== undefined && <ScreenAsk ask={ports.ask} />}
      <InBox ports={ports} as={waiting === undefined ? null : "card"}>
        {waiting}
      </InBox>
      {actionOnly && cardAsk !== null ? (
        <p className={styles.cardAsk} data-slot="card-ask">
          {cardAsk}
        </p>
      ) : null}
      {comments === 0 || commentsBlocked === null ? null : (
        <p
          className={styles.restarts}
          data-slot="comments-blocked"
          role="status"
        >
          <MessageSquare size={14} aria-hidden="true" />
          {commentsBlocked}
        </p>
      )}
    </>
  );
}

export function ComposerToolbar({
  needsProvider,
  mic,
  onEnableAi,
  setActionsAt,
  typed,
  commentsReady,
  label,
  busy,
  stopping,
  onStop,
}: {
  needsProvider: boolean;
  mic: ReactNode;
  onEnableAi: () => void;
  setActionsAt: BoxPorts["setActionsAt"];
  typed: boolean;
  commentsReady: boolean;
  label: string | null;
  busy: boolean;
  stopping: boolean;
  onStop: (() => void) | undefined;
}) {
  return (
    <PromptInputToolbar>
      {needsProvider ? null : mic}
      {needsProvider ? (
        <UiButton
          type="button"
          size="sm"
          className="ms-auto"
          onClick={onEnableAi}
        >
          {wording.action.enableAi}
          <Sparkles size={14} aria-hidden="true" />
        </UiButton>
      ) : (
        <>
          <div
            ref={setActionsAt}
            data-slot="composer-actions"
            hidden={typed || (commentsReady && label !== null)}
          />
          <PromptInputSubmit
            {...(stopping && onStop !== undefined ? { onStop } : {})}
            aria-label={label ?? undefined}
            data-label={label ?? undefined}
            aria-busy={busy || undefined}
          />
        </>
      )}
    </PromptInputToolbar>
  );
}
