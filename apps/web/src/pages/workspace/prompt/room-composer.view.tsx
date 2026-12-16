import type { ReactNode } from "react";
import { AttachmentDropZone, PromptInput } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { Composer } from "../../../components/composer/composer.tsx";
import { ComposerEditor } from "../../../components/composer/composer-editor.tsx";
import { useWordsOwnRow } from "../../../components/composer/composer-rows.ts";
import {
  ComposerAttachButton,
  ComposerAttachmentStrip,
} from "../../../components/composer/composer-attachments.tsx";
import { SettledFolderRow } from "../../../components/composer/folder-row.tsx";
import { pastedFiles } from "../../../components/composer/pasted-files.ts";
import { Dictated } from "../../../components/dictation/dictation.jsx";
import { useBoxPorts, type BoxPorts } from "./box-ports.tsx";
import {
  composerAction,
  submit,
  submitScreen,
  type SendTo,
} from "./box-submit.ts";
import { ChatSheet, type ChatSheetProps } from "./chat-sheet.tsx";
import {
  ComposerNotes,
  ComposerPanelContent,
  ComposerToolbar,
  composerTokens,
  withScreenSend,
  type RoomComposer,
} from "./room-composer-parts.tsx";

export type { RoomComposer } from "./room-composer-parts.tsx";

export type ChatStart = Pick<
  ChatSheetProps,
  | "defaultState"
  | "defaultPull"
  | "onFullScreen"
  | "saysWork"
  | "onUpChange"
  | "sessionKey"
>;

export type RoomComposerViewProps = RoomComposer & {
  waiting: ReactNode;
  actionOnly: boolean;
  cardAsk: string | null;
  chat: ReactNode;
  chatStart?: ChatStart | undefined;
  ports?: BoxPorts | undefined;
  /** What stands above the box whatever is typed in it, such as the project's removal. */
  standing?: ReactNode;
};

async function clearAfterOffer(
  took: Promise<boolean>,
  clear: () => void,
): Promise<void> {
  if (await took) clear();
}

function isPlainEnter(event: KeyboardEvent): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.isComposing
  );
}

function resolveComposerPlaceholder(args: {
  needsProvider: boolean;
  comments: number;
  portPlaceholder: string | undefined;
  placeholder: string;
}): string {
  if (args.needsProvider) return wording.conversation.enableAiFirst;
  if (args.comments > 0) return wording.promptBox.commentsPlaceholder;
  return args.portPlaceholder ?? args.placeholder;
}

function useComposerSubmission(props: RoomComposerViewProps, ports: BoxPorts) {
  const { busy, line: screenState } = withScreenSend(
    props.busy,
    ports.screenSend,
  );
  const accept = props.needsProvider ? null : props.attachments.accept;
  const attaching = accept !== null && !busy;
  const attached = props.attachments.files.length > 0;
  const typed = props.text.trim() !== "" || attached;
  const comments = props.comments ?? 0;
  const commentsBlocked = props.commentsBlocked ?? null;
  const commentsSending = props.commentsSending ?? false;
  const commentsReady =
    comments > 0 &&
    props.onSendComments !== undefined &&
    commentsBlocked === null &&
    !commentsSending;
  const label = ports.offer?.label ?? props.sendLabel;
  const picked = ports.offer !== undefined && ports.tokens !== undefined;
  const toScreen = (words: string) => {
    const took = ports.offer?.take(words, attached) ?? false;
    if (took === true) props.onTextChange("");
    else if (took !== false)
      void clearAfterOffer(took, () => props.onTextChange(""));
    return took !== false;
  };
  const screen: SendTo["screen"] =
    ports.offer === undefined
      ? undefined
      : { take: toScreen, alone: ports.offer.label !== null || picked };
  const send = () => {
    submit(props.text, {
      files: attached,
      comments: commentsReady ? (props.onSendComments ?? null) : null,
      screen,
      message: props.onSend,
    });
  };
  const sendScreenAnswer = () => {
    if (busy) return;
    submitScreen(props.text, {
      files: props.attachments.files.length > 0,
      screen,
    });
  };
  const action = composerAction({
    needsProvider: props.needsProvider,
    typed,
    commentsReady,
    label,
    working: props.working === true,
    stoppable: props.onStop !== undefined,
    screenAlone: screen?.alone === true,
  });
  return {
    busy,
    screenState,
    accept,
    attaching,
    typed,
    comments,
    commentsBlocked,
    commentsSending,
    commentsReady,
    label,
    picked,
    action,
    toScreen,
    send,
    sendScreenAnswer,
  };
}

function useEditorHandlers(
  props: RoomComposerViewProps,
  sub: ReturnType<typeof useComposerSubmission>,
) {
  return {
    onEnter: (event: KeyboardEvent) =>
      isPlainEnter(event) && !sub.typed && !sub.busy && sub.toScreen(""),
    onPaste: (data: DataTransfer) => {
      if (!sub.attaching) return false;
      const pasted = pastedFiles(data);
      if (pasted.length === 0) return false;
      props.attachments.onAdd(pasted);
      return true;
    },
  };
}

function ComposerInputArea({
  props,
  ports,
  sub,
}: {
  props: RoomComposerViewProps;
  ports: BoxPorts;
  sub: ReturnType<typeof useComposerSubmission>;
}) {
  const readyToSend =
    !sub.busy &&
    (sub.typed || sub.label !== null || sub.commentsReady || sub.picked);
  const placeholder = resolveComposerPlaceholder({
    needsProvider: props.needsProvider,
    comments: sub.comments,
    portPlaceholder: ports.placeholder,
    placeholder: props.placeholder,
  });
  const editorHandlers = useEditorHandlers(props, sub);
  const wordsOwnRow = useWordsOwnRow(props.inputRef, props.text);
  return (
    <AttachmentDropZone
      onFiles={props.attachments.onAdd}
      disabled={!sub.attaching}
      label={wording.conversation.dropFiles}
    >
      <ComposerAttachmentStrip
        files={props.attachments.files}
        inputRef={props.inputRef}
        onRemove={props.attachments.onRemove}
      />
      <Dictated
        onValueChange={props.onTextChange}
        onSubmit={() => {
          if (readyToSend) sub.send();
        }}
        disabled={props.disabled || props.needsProvider || sub.busy}
      >
        {({ mic, stop, submit, active, submitting }) => (
          <PromptInput
            value={props.text}
            onValueChange={(next) => {
              stop();
              props.onTextChange(next);
            }}
            onSubmit={submit}
            canSubmit={readyToSend || active}
            status={sub.action.stops && !active ? "streaming" : "ready"}
            disabled={props.disabled || props.needsProvider}
            data-words={wordsOwnRow ? "own-row" : undefined}
          >
            <ComposerAttachButton
              accept={sub.accept}
              onAdd={props.attachments.onAdd}
            />
            <ComposerEditor
              value={props.text}
              onValueChange={(next) => {
                stop();
                props.onTextChange(next);
              }}
              placeholder={placeholder}
              label={wording.promptBox.message}
              tokens={composerTokens({
                comments: sub.comments,
                commentsSending: sub.commentsSending,
                onShowComments: props.onShowComments,
                onRemoveComments: props.onRemoveComments,
                ports,
                busy: sub.busy,
              })}
              disabled={props.disabled || props.needsProvider}
              inputRef={props.inputRef}
              onEnter={(event) => !active && editorHandlers.onEnter(event)}
              onPaste={editorHandlers.onPaste}
            />
            <ComposerToolbar
              needsProvider={props.needsProvider}
              action={sub.action}
              mic={mic}
              onEnableAi={props.onEnableAi}
              setActionsAt={ports.setActionsAt}
              label={sub.label}
              busy={sub.busy || submitting}
              onStop={props.onStop}
            />
          </PromptInput>
        )}
      </Dictated>
    </AttachmentDropZone>
  );
}

export function RoomComposerView(props: RoomComposerViewProps) {
  const own = useBoxPorts();
  const ports = props.ports ?? own;
  const sub = useComposerSubmission(props, ports);
  const hasBlockedComments = sub.comments > 0 && sub.commentsBlocked !== null;
  const hasPanel =
    props.waiting !== undefined ||
    ports.ask !== undefined ||
    sub.screenState !== null ||
    hasBlockedComments;
  const bare =
    props.actionOnly &&
    props.cardAsk === null &&
    ports.ask === undefined &&
    sub.screenState === null &&
    !hasBlockedComments;

  return (
    <Composer
      bare={bare}
      panel={
        hasPanel ? (
          <ComposerPanelContent
            screenState={sub.screenState}
            ports={ports}
            waiting={props.waiting}
            actionOnly={props.actionOnly}
            cardAsk={props.cardAsk}
            comments={sub.comments}
            commentsBlocked={sub.commentsBlocked}
            onSend={sub.sendScreenAnswer}
          />
        ) : undefined
      }
      around={(inner) => (
        <ChatSheet
          {...props.chatStart}
          status={props.status ?? null}
          box={inner}
          putBackTo={props.inputRef}
        >
          {props.chat}
        </ChatSheet>
      )}
      notes={
        <>
          {props.standing}
          <ComposerNotes
            attachFault={props.attachments.fault}
            sendFault={props.sendFault}
            conversationFault={props.conversationFault}
            conversationFaultCode={props.conversationFaultCode}
            onRetryConversation={props.onRetryConversation}
            suggestedReplies={props.suggestedReplies}
            needsProvider={props.needsProvider}
            onReply={props.onReply}
          />
        </>
      }
      foot={
        props.folder === undefined || props.folder === null ? null : (
          <SettledFolderRow {...props.folder} />
        )
      }
    >
      <ComposerInputArea props={props} ports={ports} sub={sub} />
    </Composer>
  );
}
