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
import { Button, Fault, uiIconClass } from "../../../components/primitives.tsx";
import type { SettledFolder } from "../../../components/composer/project-folder.ts";
import type { ComposerEditorToken } from "../../../components/composer/composer-editor.tsx";
import { InBox, type BoxPorts } from "./box-ports.tsx";
import type { ComposerAction } from "./box-submit.ts";
import type { ScreenSend } from "../screens/question-outcome.tsx";
import { ScreenAsk } from "../screens/questions-card.tsx";
import type { StatusPillContent } from "./status-pill.tsx";
import titles from "../card-title.module.css";
import type { NotificationOffer } from "./notification-offer.model.ts";
import styles from "./prompt-box.module.css";

/** The box the person writes to the coordinator in. */
export type RoomComposer = {
  text: string;
  onTextChange: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  inputRef: RefObject<HTMLElement | null>;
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
  conversationFaultCode?: string | undefined;
  onRetryConversation?: () => void;
  suggestedReplies: readonly string[];
  onReply: (reply: string) => void;
  sendLabel: string | null;
  status?: StatusPillContent | null;
  /** The folder a folder project works in, under the box. */
  folder?: SettledFolder | null;
  /** The offer to notify the person, above the box until they answer it, unless something waits on them. */
  notificationOffer?: NotificationOffer | null;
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
const SETTINGS_FAULT_CODES = new Set([
  "unauthorized",
  "invalid-request",
  "context-overflow",
  "not-found",
]);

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
        <X className={uiIconClass} aria-hidden="true" />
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
 * The comments the chip stands for: a document's drafts, else a screen's. They do not meet in
 * practice, since a screen covers the page; if they did, the drafts win, as Send sends them first.
 */
function chippedComments({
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
}): {
  count: number;
  busy: boolean;
  disabled: boolean;
  onShow: (() => void) | undefined;
  onRemove: (() => void) | undefined;
} | null {
  if (comments > 0)
    return {
      count: comments,
      busy: commentsSending,
      disabled: commentsSending,
      onShow: onShowComments,
      onRemove: onRemoveComments,
    };
  const screen = ports.comments;
  if (screen === undefined || screen.count === 0) return null;
  return {
    count: screen.count,
    busy: false,
    disabled: busy || screen.disabled,
    onShow: screen.onShow,
    onRemove: screen.onRemove,
  };
}

/** The chips a message carries, inline in its words: the comments, then a screen's picks. */
export function composerTokens(sources: {
  comments: number;
  commentsSending: boolean;
  onShowComments: (() => void) | undefined;
  onRemoveComments: (() => void) | undefined;
  ports: BoxPorts;
  busy: boolean;
}): ComposerEditorToken[] {
  const { ports, busy } = sources;
  const tokens: ComposerEditorToken[] = [];
  const comments = chippedComments(sources);
  if (comments !== null)
    tokens.push({
      id: "comments",
      onRemove: comments.disabled ? undefined : comments.onRemove,
      view: (
        <BoxToken
          show={{
            name: wording.promptBox.showComments(comments.count),
            busy: comments.busy,
            onShow: comments.onShow,
          }}
          remove={{
            name: wording.promptBox.removeComments(comments.count),
            disabled: comments.disabled,
            onRemove: comments.onRemove,
          }}
        >
          <MessageSquare className={uiIconClass} aria-hidden="true" />
          {wording.promptBox.comments(comments.count)}
        </BoxToken>
      ),
    });
  for (const token of ports.tokens ?? []) {
    const disabled = busy || token.disabled;
    tokens.push({
      id: `pick:${token.label}`,
      onRemove: disabled ? undefined : token.onRemove,
      view: (
        <BoxToken
          show={null}
          remove={{
            name: wording.promptBox.removePick(token.label),
            disabled,
            onRemove: token.onRemove,
          }}
        >
          {token.label}
        </BoxToken>
      ),
    });
  }
  return tokens;
}

/** A fault that Settings resolves: its words, then the way to Settings beside the retry, drawn as
    the fault's own retry is. */
function SettingsFault({
  onRetry,
  children,
}: {
  onRetry: (() => void) | undefined;
  children: string;
}) {
  return (
    <div className={styles.settingsFault}>
      <Fault>{children}</Fault>
      <div className={styles.faultActions}>
        <UiButton asChild size="sm" variant="outline">
          <a
            href={SETTINGS_MODELS_PATH}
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
        </UiButton>
        {onRetry === undefined ? null : (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {wording.action.retry}
          </Button>
        )}
      </div>
    </div>
  );
}

export function ComposerNotes({
  attachFault,
  sendFault,
  conversationFault,
  conversationFaultCode,
  onRetryConversation,
  suggestedReplies,
  needsProvider,
  onReply,
  notificationOffer,
}: {
  attachFault: string | null;
  sendFault: string | null;
  conversationFault?: string | null | undefined;
  conversationFaultCode?: string | undefined;
  onRetryConversation?: (() => void) | undefined;
  suggestedReplies: readonly string[];
  needsProvider: boolean;
  onReply: (reply: string) => void;
  notificationOffer: NotificationOffer | null;
}) {
  return (
    <>
      {notificationOffer === null ? null : (
        <div className={styles.caution} data-slot="notification-offer">
          <p role="status">
            {wording.promptBox.notificationOffer[notificationOffer.place].words(
              notificationOffer.whenDone,
            )}
          </p>
          <div className={styles.cautionActions}>
            <Button
              size="sm"
              variant="secondary"
              onClick={notificationOffer.onAccept}
            >
              {
                wording.promptBox.notificationOffer[notificationOffer.place]
                  .accept
              }
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={notificationOffer.onDecline}
            >
              {wording.promptBox.notificationOffer.decline}
            </Button>
          </div>
        </div>
      )}
      {attachFault === null ? null : <Fault>{attachFault}</Fault>}
      {sendFault === null ? null : <Fault>{sendFault}</Fault>}
      {sendFault === null &&
      conversationFault !== undefined &&
      conversationFault !== null ? (
        conversationFaultCode !== undefined &&
        SETTINGS_FAULT_CODES.has(conversationFaultCode) ? (
          <SettingsFault onRetry={onRetryConversation}>
            {conversationFault}
          </SettingsFault>
        ) : (
          <Fault onRetry={onRetryConversation}>{conversationFault}</Fault>
        )
      ) : null}
      {suggestedReplies.length > 0 && !needsProvider ? (
        <div
          className={styles.replies}
          role="group"
          aria-label={wording.promptBox.suggestedReplies}
        >
          {suggestedReplies.map((reply) => (
            <Button
              key={reply}
              variant="outline"
              size="sm"
              onClick={() => onReply(reply)}
            >
              {reply}
            </Button>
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
  onSend,
}: {
  screenState: ReactNode;
  ports: BoxPorts;
  onSend: () => void;
  waiting: ReactNode;
  actionOnly: boolean;
  cardAsk: string | null;
  comments: number;
  commentsBlocked: string | null;
}) {
  return (
    <>
      {screenState}
      {ports.ask !== undefined && <ScreenAsk ask={ports.ask} onSend={onSend} />}
      <InBox ports={ports} as={waiting === undefined ? null : "card"}>
        {waiting}
      </InBox>
      {actionOnly && cardAsk !== null ? (
        <p
          className={`${titles.cardTitle} ${styles.cardAsk}`}
          data-slot="card-ask"
        >
          {cardAsk}
        </p>
      ) : null}
      {comments === 0 || commentsBlocked === null ? null : (
        <p
          className={styles.restarts}
          data-slot="comments-blocked"
          role="status"
        >
          <MessageSquare className={uiIconClass} aria-hidden="true" />
          {commentsBlocked}
        </p>
      )}
    </>
  );
}

export function ComposerToolbar({
  needsProvider,
  action,
  mic,
  onEnableAi,
  setActionsAt,
  label,
  busy,
  onStop,
}: {
  needsProvider: boolean;
  action: ComposerAction;
  mic: ReactNode;
  onEnableAi: () => void;
  setActionsAt: BoxPorts["setActionsAt"];
  label: string | null;
  busy: boolean;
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
          <Sparkles className={uiIconClass} aria-hidden="true" />
        </UiButton>
      ) : (
        <>
          <div
            ref={setActionsAt}
            data-slot="composer-actions"
            hidden={!action.showCardActions}
          />
          <PromptInputSubmit
            {...(action.stops && onStop !== undefined ? { onStop } : {})}
            aria-label={label ?? undefined}
            data-label={label ?? undefined}
            aria-busy={busy || undefined}
          />
        </>
      )}
    </PromptInputToolbar>
  );
}
