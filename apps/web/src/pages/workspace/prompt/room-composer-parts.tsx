import { useRef, type ReactNode, type RefObject } from "react";
import { MessageSquare, Plus, Sparkles, X } from "lucide-react";
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  Button as UiButton,
  PromptInputButton,
  PromptInputSubmit,
  PromptInputToolbar,
  type AttachmentItem,
} from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { Fault } from "../../../components/ui/components.jsx";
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

export function ComposerAttachmentStrip({
  files,
  inputRef,
  onRemove,
}: {
  files: RoomComposer["attachments"]["files"];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onRemove: (id: string) => void;
}) {
  if (files.length === 0) return null;
  return (
    <div className={styles.attachments} data-slot="composer-attachments">
      <Attachments
        variant="stack"
        expanded
        total={files.length}
        returnFocusTo={inputRef}
      >
        {files.map((item) => (
          <Attachment key={item.id} data={item}>
            <AttachmentPreview />
            <AttachmentInfo />
            <AttachmentRemove onClick={() => onRemove(item.id)} />
          </Attachment>
        ))}
      </Attachments>
    </div>
  );
}

export function ComposerAttachmentControls({
  accept,
  onAdd,
}: {
  accept: string | null;
  onAdd: (files: ArrayLike<File>) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  if (accept === null) return null;
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept={accept}
        onChange={(event) => {
          if (event.target.files !== null) onAdd(event.target.files);
          event.target.value = "";
        }}
      />
      <PromptInputButton
        data-attach=""
        aria-label={wording.attach.add}
        title={wording.attach.add}
        onClick={() => fileInputRef.current?.click()}
      >
        <Plus size={16} aria-hidden="true" />
      </PromptInputButton>
    </>
  );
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
  suggestedReplies,
  needsProvider,
  onReply,
}: {
  attachFault: string | null;
  sendFault: string | null;
  suggestedReplies: readonly string[];
  needsProvider: boolean;
  onReply: (reply: string) => void;
}) {
  return (
    <>
      {attachFault === null ? null : <Fault>{attachFault}</Fault>}
      {sendFault === null ? null : <Fault>{sendFault}</Fault>}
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
